import path from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import readXlsxFile, { type CellValue as ReadCellValue } from 'read-excel-file/node';
import writeXlsxFile, { type Row as WriteRow, type Sheet as WriteSheet } from 'write-excel-file/node';
import {
  calculateClusterStats,
  calculateDetailedStats,
  countPresentMembers,
  hasAnyAttendance,
  type EligibilityStatus,
  type EmployeeWithAttendance,
  type ImportRowPreview,
  type KidInfo,
} from '@markme/shared';
import { BadRequestError } from '../utils/errors.js';

export const CANONICAL_TEMPLATE_HEADERS = [
  'Emp ID',
  'Employee Name',
  'Cluster',
  'Eligibility (Yes/No)',
  'Expected Count',
  'Kid 1 Name',
  'Kid 1 Age bracket',
  'Kid 2 Name',
  'Kid 2 Age bracket',
  'Kid 3 Name',
  'Kid 3 Age bracket',
  'Final Eligible kids',
  '0-3 Years',
  '4-7 Years',
  '8-14 Years',
  'Above 14 Years',
] as const;

type CanonicalField =
  | 'empId'
  | 'name'
  | 'cluster'
  | 'eligibility'
  | 'expectedCount'
  | 'kid1Name'
  | 'kid1Age'
  | 'kid2Name'
  | 'kid2Age'
  | 'kid3Name'
  | 'kid3Age'
  | 'eligibleChildrenCount'
  | 'age0to3'
  | 'age4to7'
  | 'age8to14'
  | 'ageAbove14';

const HEADER_ALIAS_MAP: Record<string, CanonicalField> = {
  empid: 'empId',
  employeeid: 'empId',
  empcode: 'empId',
  id: 'empId',

  employeename: 'name',
  name: 'name',
  empname: 'name',
  fullname: 'name',

  clusterlocation: 'cluster',
  cluster: 'cluster',
  region: 'cluster',
  location: 'cluster',

  eligibilityyesno: 'eligibility',
  eligibility: 'eligibility',
  eligible: 'eligibility',

  expectedcount: 'expectedCount',
  expected: 'expectedCount',

  kid1name: 'kid1Name',
  child1name: 'kid1Name',
  kid1agebracket: 'kid1Age',
  kid1age: 'kid1Age',
  child1agebracket: 'kid1Age',
  child1age: 'kid1Age',

  kid2name: 'kid2Name',
  child2name: 'kid2Name',
  kid2agebracket: 'kid2Age',
  kid2age: 'kid2Age',
  child2agebracket: 'kid2Age',
  child2age: 'kid2Age',

  kid3name: 'kid3Name',
  child3name: 'kid3Name',
  kid3agebracket: 'kid3Age',
  kid3age: 'kid3Age',
  child3agebracket: 'kid3Age',
  child3age: 'kid3Age',

  finaleligiblekids: 'eligibleChildrenCount',
  eligiblechildrencount: 'eligibleChildrenCount',
  eligiblechildren: 'eligibleChildrenCount',
  childrencount: 'eligibleChildrenCount',
  kidscount: 'eligibleChildrenCount',

  '03years': 'age0to3',
  '47years': 'age4to7',
  '814years': 'age8to14',
  above14years: 'ageAbove14',
};

const REQUIRED_IMPORT_FIELDS: Array<{ field: CanonicalField; label: string }> = [
  { field: 'empId', label: 'Emp ID' },
  { field: 'name', label: 'Employee Name' },
  { field: 'cluster', label: 'Cluster' },
  { field: 'eligibility', label: 'Eligibility (Yes/No)' },
  { field: 'expectedCount', label: 'Expected Count' },
  { field: 'eligibleChildrenCount', label: 'Final Eligible kids' },
];

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function mapHeaderToField(header: string): CanonicalField | undefined {
  return HEADER_ALIAS_MAP[normalizeHeaderKey(header)];
}

function extractExcelCellText(value: ReadCellValue | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (value instanceof Date) return value.toISOString();
  return String(value).trim();
}

function parseStrictEligibilityValue(raw: string): EligibilityStatus | null {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (['eligible', 'yes', 'y', 'true', '1'].includes(normalized)) {
    return 'Eligible';
  }
  if (['not eligible', 'ineligible', 'no', 'n', 'false', '0'].includes(normalized)) {
    return 'Not Eligible';
  }
  return null;
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) return null;
  return num;
}

interface HeaderAnalysis {
  matchedFields: Set<CanonicalField>;
  missingRequired: string[];
  hasRequiredHeaders: boolean;
}

function analyzeHeaders(headers: string[]): HeaderAnalysis {
  const matchedFields = new Set<CanonicalField>();
  for (const h of headers) {
    const field = mapHeaderToField(h);
    if (field) matchedFields.add(field);
  }
  const missingRequired = REQUIRED_IMPORT_FIELDS.filter(
    (req) => !matchedFields.has(req.field)
  ).map((req) => req.label);

  return {
    matchedFields,
    missingRequired,
    hasRequiredHeaders: missingRequired.length === 0,
  };
}

function findHeaderRowIndex(
  rows: ReadonlyArray<ReadonlyArray<ReadCellValue | null | undefined>>
): number {
  let fallbackIndex = -1;
  let bestIndex = -1;
  let bestMatched = 0;

  const limit = Math.min(rows.length, 15);
  for (let r = 0; r < limit; r++) {
    const row = rows[r] ?? [];
    const texts = row.map((c) => extractExcelCellText(c)).filter(Boolean);
    if (texts.length === 0) continue;
    if (fallbackIndex === -1) fallbackIndex = r;

    const analysis = analyzeHeaders(texts);
    if (analysis.hasRequiredHeaders) {
      return r;
    }
    if (analysis.matchedFields.size > bestMatched) {
      bestMatched = analysis.matchedFields.size;
      bestIndex = r;
    }
  }

  return bestMatched >= 2 ? bestIndex : fallbackIndex;
}

export interface ParsedSpreadsheetResult {
  totalRows: number;
  rows: ImportRowPreview[];
  eligibleCount: number;
  ineligibleCount: number;
  detectedRegions: string[];
  warnings: string[];
  errors: string[];
}

export async function parseEmployeeSpreadsheet(
  buffer: Buffer,
  filename: string
): Promise<ParsedSpreadsheetResult> {
  const ext = path.extname(filename).toLowerCase();
  const rawRows: Array<Record<string, string>> = [];
  let headerOffset = 2;

  if (ext === '.csv') {
    const text = buffer.toString('utf8');
    const headerMatrix = parseCsv(text, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      to_line: 1,
      relax_column_count: true,
    }) as string[][];

    const csvHeaders = (headerMatrix[0] ?? []).map((h) => String(h ?? '').trim()).filter(Boolean);
    if (csvHeaders.length === 0) {
      throw new BadRequestError('Uploaded CSV file is empty or missing header row', 'EMPTY_IMPORT_FILE');
    }

    const analysis = analyzeHeaders(csvHeaders);
    if (!analysis.hasRequiredHeaders) {
      throw new BadRequestError(
        `Missing required column(s): ${analysis.missingRequired.join(', ')}. Expected Welcome List - 2026 format headers.`,
        'MISSING_REQUIRED_HEADERS'
      );
    }

    const parsed = parseCsv(text, {
      columns: true,
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }) as Array<Record<string, unknown>>;

    for (const record of parsed) {
      const normalized: Record<string, string> = {};
      let hasAnyValue = false;
      for (const [key, val] of Object.entries(record)) {
        const str = val === null || val === undefined ? '' : String(val).trim();
        if (str) hasAnyValue = true;
        normalized[key] = str;
      }
      if (hasAnyValue) {
        rawRows.push(normalized);
      }
    }

    if (rawRows.length === 0) {
      throw new BadRequestError('Uploaded CSV contains headers but no employee data rows', 'EMPTY_IMPORT_FILE');
    }
  } else if (ext === '.xlsx') {
    const sheets = await readXlsxFile(buffer);
    if (sheets.length === 0) {
      throw new BadRequestError('Uploaded workbook has no sheets', 'EMPTY_WORKBOOK');
    }

    interface SheetCandidate {
      sheetName: string;
      headerRowIndex: number;
      analysis: HeaderAnalysis;
      rows: Array<Record<string, string>>;
    }

    const candidates: SheetCandidate[] = [];

    for (const sheetEntry of sheets) {
      const rows = sheetEntry.data ?? [];
      if (rows.length === 0) continue;

      const headerRowIndex = findHeaderRowIndex(rows);
      if (headerRowIndex === -1) continue;

      const headerRow = rows[headerRowIndex] ?? [];
      const headersByCol = new Map<number, string>();
      for (let c = 0; c < headerRow.length; c++) {
        const text = extractExcelCellText(headerRow[c]);
        if (text) {
          headersByCol.set(c, text);
        }
      }
      if (headersByCol.size === 0) continue;

      const analysis = analyzeHeaders(Array.from(headersByCol.values()));
      const sheetRows: Array<Record<string, string>> = [];

      for (let r = headerRowIndex + 1; r < rows.length; r++) {
        const row = rows[r] ?? [];
        const rowObj: Record<string, string> = {};
        let hasAnyValue = false;
        for (const [colIndex, headerName] of headersByCol.entries()) {
          const text = extractExcelCellText(row[colIndex]);
          if (text) hasAnyValue = true;
          rowObj[headerName] = text;
        }
        if (hasAnyValue) {
          sheetRows.push(rowObj);
        }
      }

      candidates.push({
        sheetName: sheetEntry.sheet,
        headerRowIndex,
        analysis,
        rows: sheetRows,
      });
    }

    if (candidates.length === 0) {
      throw new BadRequestError('Uploaded workbook has no readable header or data rows', 'EMPTY_WORKBOOK');
    }

    const matchingCandidates = candidates.filter((c) => c.analysis.hasRequiredHeaders);
    if (matchingCandidates.length === 0) {
      const closest = [...candidates].sort(
        (a, b) => b.analysis.matchedFields.size - a.analysis.matchedFields.size
      )[0];
      throw new BadRequestError(
        `No worksheet contains all required columns (${REQUIRED_IMPORT_FIELDS.map((r) => r.label).join(', ')}). Closest sheet "${closest.sheetName}" is missing: ${closest.analysis.missingRequired.join(', ')}.`,
        'MISSING_REQUIRED_HEADERS'
      );
    }

    matchingCandidates.sort((a, b) => {
      const aHasRows = a.rows.length > 0 ? 1 : 0;
      const bHasRows = b.rows.length > 0 ? 1 : 0;
      if (bHasRows !== aHasRows) return bHasRows - aHasRows;
      return b.analysis.matchedFields.size - a.analysis.matchedFields.size;
    });

    const chosen = matchingCandidates[0];
    if (chosen.rows.length === 0) {
      throw new BadRequestError(
        `Matching worksheet "${chosen.sheetName}" contains headers but no employee data rows`,
        'EMPTY_IMPORT_FILE'
      );
    }

    rawRows.push(...chosen.rows);
    headerOffset = chosen.headerRowIndex + 2;
  } else {
    throw new BadRequestError(
      'Unsupported file format. Please upload a .csv or .xlsx file',
      'UNSUPPORTED_FILE_FORMAT'
    );
  }

  const warnings: string[] = [];
  const errors: string[] = [];
  const rowsByEmpId = new Map<string, ImportRowPreview>();
  const regionSet = new Set<string>();

  for (let i = 0; i < rawRows.length; i++) {
    const rowNum = i + headerOffset;
    const raw = rawRows[i];

    const mapped: Partial<Record<CanonicalField, string>> = {};

    for (const [header, val] of Object.entries(raw)) {
      const canonical = mapHeaderToField(header);
      if (canonical && mapped[canonical] === undefined) {
        mapped[canonical] = val;
      }
    }

    const empId = (mapped.empId ?? '').trim();
    const name = (mapped.name ?? '').trim();
    const cluster = (mapped.cluster ?? '').trim();
    const rawEligibility = (mapped.eligibility ?? '').trim();
    const rawExpectedCount = (mapped.expectedCount ?? '').trim();
    const rawEligibleKids = (mapped.eligibleChildrenCount ?? '').trim();

    const eligibility = parseStrictEligibilityValue(rawEligibility);
    const parsedExpected = parseNonNegativeInt(rawExpectedCount);
    const parsedChildren = parseNonNegativeInt(rawEligibleKids);

    const rowIssues: string[] = [];
    if (!empId) rowIssues.push('Emp ID is required');
    if (!name) rowIssues.push('Employee Name is required');
    if (!cluster) rowIssues.push('Cluster is required');
    if (!rawEligibility) {
      rowIssues.push('Eligibility (Yes/No) is required');
    } else if (!eligibility) {
      rowIssues.push(`Eligibility "${rawEligibility}" is invalid (expected Eligible or Not Eligible)`);
    }
    if (!rawExpectedCount) {
      rowIssues.push('Expected Count is required');
    } else if (parsedExpected === null) {
      rowIssues.push(`Expected Count "${rawExpectedCount}" must be a non-negative whole number`);
    }
    if (!rawEligibleKids) {
      rowIssues.push('Final Eligible kids is required');
    } else if (parsedChildren === null) {
      rowIssues.push(`Final Eligible kids "${rawEligibleKids}" must be a non-negative whole number`);
    }

    if (rowIssues.length > 0 || !eligibility || parsedExpected === null || parsedChildren === null) {
      errors.push(`Row ${rowNum}${empId ? ` (Emp ID ${empId})` : ''}: ${rowIssues.join('; ')}`);
      continue;
    }

    if (parsedChildren > 3) {
      warnings.push(
        `Row ${rowNum} (Emp ID ${empId}): Final Eligible kids (${parsedChildren}) exceeds max 3 slots; capped at 3`
      );
    }

    let eligibleChildrenCount = Math.min(3, parsedChildren);
    if (eligibility === 'Not Eligible' && eligibleChildrenCount > 0) {
      warnings.push(
        `Row ${rowNum} (Emp ID ${empId}): Not Eligible employee had Final Eligible kids=${eligibleChildrenCount}; forced to 0`
      );
      eligibleChildrenCount = 0;
    }

    const expectedCount = parsedExpected;

    const kids: KidInfo[] = [];
    const kidPairs: Array<[string, string, number]> = [
      [mapped.kid1Name ?? '', mapped.kid1Age ?? '', 1],
      [mapped.kid2Name ?? '', mapped.kid2Age ?? '', 2],
      [mapped.kid3Name ?? '', mapped.kid3Age ?? '', 3],
    ];

    for (const [kidName, kidAge, slotNum] of kidPairs) {
      const cleanName = /^(na|n\/a|-)$/i.test(kidName.trim()) ? '' : kidName.trim();
      const cleanAge = /^(na|n\/a|-)$/i.test(kidAge.trim()) ? '' : kidAge.trim();
      if (cleanName && !cleanAge) {
        warnings.push(`Row ${rowNum} (Emp ID ${empId}): Kid ${slotNum} Name "${cleanName}" is missing Kid ${slotNum} Age bracket`);
      } else if (!cleanName && cleanAge) {
        warnings.push(`Row ${rowNum} (Emp ID ${empId}): Kid ${slotNum} Age bracket "${cleanAge}" is missing Kid ${slotNum} Name`);
      }
      if (cleanName || cleanAge) {
        kids.push({ name: cleanName, ageBracket: cleanAge });
      }
    }

    const b0 = parseNonNegativeInt(mapped.age0to3 ?? '');
    const b4 = parseNonNegativeInt(mapped.age4to7 ?? '');
    const b8 = parseNonNegativeInt(mapped.age8to14 ?? '');
    if (b0 !== null && b4 !== null && b8 !== null && eligibility === 'Eligible') {
      const bracketSum = b0 + b4 + b8;
      if (bracketSum !== parsedChildren) {
        warnings.push(
          `Row ${rowNum} (Emp ID ${empId}): Final Eligible kids (${parsedChildren}) differs from 0-3/4-7/8-14 total (${bracketSum})`
        );
      }
    }

    if (rowsByEmpId.has(empId)) {
      warnings.push(`Row ${rowNum}: Duplicate Emp ID "${empId}" in file; keeping latest entry`);
    }

    regionSet.add(cluster);
    rowsByEmpId.set(empId, {
      empId,
      name,
      cluster,
      eligibility,
      eligibleChildrenCount,
      expectedCount,
      kids,
    });
  }

  const rows = Array.from(rowsByEmpId.values());
  let eligibleCount = 0;
  let ineligibleCount = 0;
  for (const row of rows) {
    if (row.eligibility === 'Eligible') {
      eligibleCount++;
    } else {
      ineligibleCount++;
    }
  }

  return {
    totalRows: rawRows.length,
    rows,
    eligibleCount,
    ineligibleCount,
    detectedRegions: Array.from(regionSet).sort((a, b) => a.localeCompare(b)),
    warnings,
    errors,
  };
}

export function sanitizeSpreadsheetText(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  if (/^[\t\r ]*[=+\-@]|^[\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

function escapeCsvCell(value: unknown, isNumeric = false): string {
  const str = isNumeric ? String(value ?? 0) : sanitizeSpreadsheetText(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTemplateCsv(): string {
  const sampleRows = [
    [
      '15146',
      'Chanti Babu',
      'Visakhapatnam',
      'Eligible',
      '3',
      'Anoop Prakash',
      '8-14 Years',
      '',
      '',
      '',
      '',
      '1',
      '0',
      '0',
      '1',
      '0',
    ],
    [
      '15229',
      'GVS Ramakrishna',
      'Vijayawada',
      'Not Eligible',
      '0',
      'G Bhanu Teja',
      'Above 14 Years',
      'G Praneeth Sai Kumar',
      'Above 14 Years',
      '',
      '',
      '0',
      '0',
      '0',
      '0',
      '2',
    ],
  ];

  const lines = [
    CANONICAL_TEMPLATE_HEADERS.map((h) => escapeCsvCell(h)).join(','),
    ...sampleRows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return lines.join('\r\n') + '\r\n';
}

export async function buildTemplateWorkbook(): Promise<Buffer> {
  const data: WriteRow[] = [
    CANONICAL_TEMPLATE_HEADERS.map((h) => ({ value: h, fontWeight: 'bold' as const })),
    [
      '15146',
      'Chanti Babu',
      'Visakhapatnam',
      'Eligible',
      3,
      'Anoop Prakash',
      '8-14 Years',
      '',
      '',
      '',
      '',
      1,
      0,
      0,
      1,
      0,
    ],
    [
      '15229',
      'GVS Ramakrishna',
      'Vijayawada',
      'Not Eligible',
      0,
      'G Bhanu Teja',
      'Above 14 Years',
      'G Praneeth Sai Kumar',
      'Above 14 Years',
      '',
      '',
      0,
      0,
      0,
      0,
      2,
    ],
  ];

  return writeXlsxFile(data, {
    sheet: 'Welcome List',
    columns: CANONICAL_TEMPLATE_HEADERS.map((h) => ({
      width: Math.max(15, h.length + 4),
    })),
  }).toBuffer();
}

const ATTENDANCE_EXPORT_HEADERS = [
  'Emp-ID',
  'Employee-Name',
  'Cluster',
  'Eligibility',
  'Expected Count',
  'Status',
  'Employee',
  'Spouse',
  'Kid 1',
  'Kid 1 Name',
  'Kid 2',
  'Kid 2 Name',
  'Kid 3',
  'Kid 3 Name',
  'Others',
  'Total Present',
  'Walk-In',
  'Region Change',
  'Checked-In Region',
  'Marked By',
  'Marked At',
];

function employeeToExportRow(emp: EmployeeWithAttendance): Array<string | number> {
  const att = emp.attendanceRecord;
  const marked = hasAnyAttendance(att);
  const othersText = (att?.others ?? [])
    .filter((o) => o.name.trim().length > 0)
    .map((o) => {
      const name = o.name.trim();
      const relation = o.relation.trim();
      const hasAge = typeof o.age === 'number' && Number.isFinite(o.age);
      if (relation && hasAge) return `${name} (${relation}, Age ${o.age})`;
      if (relation) return `${name} (${relation})`;
      if (hasAge) return `${name} (Age ${o.age})`;
      return name;
    })
    .join('; ');

  return [
    sanitizeSpreadsheetText(emp.empId),
    sanitizeSpreadsheetText(emp.name),
    sanitizeSpreadsheetText(emp.cluster),
    sanitizeSpreadsheetText(emp.eligibility),
    emp.expectedCount,
    marked ? 'Marked' : 'Pending',
    att?.employee ? 'Yes' : 'No',
    att?.spouse ? 'Yes' : 'No',
    att?.kid1 ? 'Yes' : 'No',
    sanitizeSpreadsheetText(att?.kidNames?.kid1 ?? emp.kids[0]?.name ?? ''),
    att?.kid2 ? 'Yes' : 'No',
    sanitizeSpreadsheetText(att?.kidNames?.kid2 ?? emp.kids[1]?.name ?? ''),
    att?.kid3 ? 'Yes' : 'No',
    sanitizeSpreadsheetText(att?.kidNames?.kid3 ?? emp.kids[2]?.name ?? ''),
    sanitizeSpreadsheetText(othersText),
    countPresentMembers(att),
    emp.isWalkIn ? 'Yes' : 'No',
    att?.regionChange ? 'Yes' : 'No',
    sanitizeSpreadsheetText(att?.regionChange ? (att.checkedInRegion ?? '') : ''),
    sanitizeSpreadsheetText(att?.markedByName || att?.markedBy || ''),
    sanitizeSpreadsheetText(att?.markedAt || ''),
  ];
}

export function buildAttendanceCsv(
  employees: EmployeeWithAttendance[],
  filters?: { cluster?: string; status?: string }
): string {
  const clusterFilter = filters?.cluster?.trim();
  const statusFilter = filters?.status?.trim().toLowerCase();

  const filtered = employees.filter((emp) => {
    if (clusterFilter && clusterFilter.toLowerCase() !== 'all' && emp.cluster !== clusterFilter) {
      return false;
    }
    const marked = hasAnyAttendance(emp.attendanceRecord);
    if ((statusFilter === 'marked' || statusFilter === 'present') && !marked) return false;
    if (statusFilter === 'pending' && marked) return false;
    return true;
  });

  const lines: string[] = [
    ATTENDANCE_EXPORT_HEADERS.map((h) => escapeCsvCell(h)).join(','),
  ];

  for (const emp of filtered) {
    const row = employeeToExportRow(emp);
    lines.push(
      row
        .map((cell) => escapeCsvCell(cell, typeof cell === 'number'))
        .join(',')
    );
  }

  return lines.join('\r\n') + '\r\n';
}

function makeUniqueSheetName(rawName: string, usedLower: Set<string>): string {
  let cleaned = rawName
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim();
  if (!cleaned) {
    cleaned = 'Region';
  }

  let candidate = cleaned.slice(0, 31).trim() || 'Region';
  let counter = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    const maxBase = Math.max(1, 31 - suffix.length);
    candidate = `${cleaned.slice(0, maxBase).trim()}${suffix}`;
    counter++;
  }

  usedLower.add(candidate.toLowerCase());
  return candidate;
}

function buildHeaderRow(headers: string[], backgroundColor = '#1E293B'): WriteRow {
  return headers.map((h) => ({
    value: h,
    fontWeight: 'bold' as const,
    color: '#FFFFFF',
    backgroundColor,
    alignVertical: 'center' as const,
  }));
}

function buildAttendanceSheet(
  sheetName: string,
  rows: EmployeeWithAttendance[]
): WriteSheet<Buffer> {
  const walkInCol = ATTENDANCE_EXPORT_HEADERS.indexOf('Walk-In');
  const regionChangeCol = ATTENDANCE_EXPORT_HEADERS.indexOf('Region Change');
  const checkedInCol = ATTENDANCE_EXPORT_HEADERS.indexOf('Checked-In Region');

  // Highlight Walk-In and Region Change flags so they stand out when scanning the sheet.
  const styleRow = (cells: Array<string | number>): WriteRow =>
    cells.map((cell, index) => {
      if (index === walkInCol && cell === 'Yes') {
        return { value: cell, fontWeight: 'bold' as const, color: '#92400E', backgroundColor: '#FEF3C7' };
      }
      if ((index === regionChangeCol || index === checkedInCol) && (cell === 'Yes' || (index === checkedInCol && cell !== ''))) {
        return { value: cell, fontWeight: 'bold' as const, color: '#1E40AF', backgroundColor: '#DBEAFE' };
      }
      return cell;
    }) as WriteRow;

  const data: WriteRow[] = [
    buildHeaderRow(ATTENDANCE_EXPORT_HEADERS),
    ...rows.map((emp) => styleRow(employeeToExportRow(emp))),
  ];

  const wideColumns = new Set([
    'Employee-Name',
    'Kid 1 Name',
    'Kid 2 Name',
    'Kid 3 Name',
    'Others',
    'Checked-In Region',
    'Marked By',
    'Marked At',
  ]);
  const columns = ATTENDANCE_EXPORT_HEADERS.map((header) => ({
    width: wideColumns.has(header) ? 24 : 16,
  }));

  return {
    sheet: sheetName,
    data,
    columns,
    stickyRowsCount: 1,
  };
}

export async function buildAttendanceExcel(
  employees: EmployeeWithAttendance[],
  regionNames: string[]
): Promise<Buffer> {
  const usedSheetNames = new Set<string>();
  const summaryName = makeUniqueSheetName('Summary', usedSheetNames);
  const allSheetName = makeUniqueSheetName('All Attendance', usedSheetNames);
  const regionChangeSheetName = makeUniqueSheetName('Region Changes', usedSheetNames);

  const overall = calculateDetailedStats(employees);
  const clusterStats = calculateClusterStats(employees, regionNames);
  const walkInCount = employees.filter((e) => e.isWalkIn).length;
  const regionChangeEmployees = employees.filter((e) => e.attendanceRecord?.regionChange);
  const regionChangeCount = regionChangeEmployees.length;

  const summaryData: WriteRow[] = [
    [
      { value: 'MarkMe Attendance Summary', fontWeight: 'bold', fontSize: 14 },
      new Date().toISOString(),
    ],
    [],
    buildHeaderRow(['Metric', 'Value']),
    ['Total Employees', overall.totalEmployees],
    ['Marked Employees', overall.markedEmployees],
    ['Pending Employees', overall.pendingEmployees],
    ['Total Expected Count', overall.totalExpectedCount],
    ['Total Present Headcount', overall.totalPresentHeadCount],
    ['Total Ineligible Headcount', overall.totalIneligibleHeadCount],
    ['Walk-In Employees', walkInCount],
    ['Region Change Check-ins', regionChangeCount],
    [],
    buildHeaderRow(
      [
        'Region / Cluster',
        'Total Employees',
        'Marked Employees',
        'Pending Employees',
        'Expected Count',
        'Present Headcount',
        'Ineligible Headcount',
      ],
      '#0F766E'
    ),
    ...clusterStats.map((c) => [
      sanitizeSpreadsheetText(c.cluster),
      c.totalEmployees,
      c.markedEmployees,
      c.pendingEmployees,
      c.totalExpectedCount,
      c.presentHeadCount,
      c.ineligibleHeadCount,
    ]),
  ];

  const sheets: WriteSheet<Buffer>[] = [
    {
      sheet: summaryName,
      data: summaryData,
      columns: Array.from({ length: 7 }, () => ({ width: 24 })),
    },
    buildAttendanceSheet(allSheetName, employees),
    buildAttendanceSheet(regionChangeSheetName, regionChangeEmployees),
  ];

  const employeesByCluster = new Map<string, EmployeeWithAttendance[]>();
  for (const region of regionNames) {
    const trimmed = region.trim();
    if (trimmed && !employeesByCluster.has(trimmed)) {
      employeesByCluster.set(trimmed, []);
    }
  }
  for (const emp of employees) {
    const cluster = emp.cluster.trim() || 'Unassigned';
    const list = employeesByCluster.get(cluster);
    if (list) {
      list.push(emp);
    } else {
      employeesByCluster.set(cluster, [emp]);
    }
  }

  const orderedClusters = Array.from(employeesByCluster.keys()).sort((a, b) => a.localeCompare(b));
  for (const cluster of orderedClusters) {
    const sheetName = makeUniqueSheetName(cluster, usedSheetNames);
    sheets.push(buildAttendanceSheet(sheetName, employeesByCluster.get(cluster) ?? []));
  }

  return writeXlsxFile(sheets).toBuffer();
}
