import path from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { readSheet, type CellValue as ReadCellValue } from 'read-excel-file/node';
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
  'Emp-ID',
  'Employee-Name',
  'Cluster(Location)',
  'Eligibility (Yes/No)',
  'Eligible-Children-Count',
  'Expected-Count',
  'Kid-1-Name',
  'Kid-1-Age-bracket',
  'Kid-2-Name',
  'Kid-2-Age-bracket',
  'Kid-3-Name',
  'Kid-3-Age-bracket',
] as const;

type CanonicalField =
  | 'empId'
  | 'name'
  | 'cluster'
  | 'eligibility'
  | 'eligibleChildrenCount'
  | 'expectedCount'
  | 'kid1Name'
  | 'kid1Age'
  | 'kid2Name'
  | 'kid2Age'
  | 'kid3Name'
  | 'kid3Age';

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

  eligiblechildrencount: 'eligibleChildrenCount',
  eligiblechildren: 'eligibleChildrenCount',
  childrencount: 'eligibleChildrenCount',
  kidscount: 'eligibleChildrenCount',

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
};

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

function parseEligibilityValue(raw: string, rowNum: number, warnings: string[]): EligibilityStatus {
  const normalized = raw.trim().toLowerCase();
  if (['eligible', 'yes', 'y', 'true', '1'].includes(normalized)) {
    return 'Eligible';
  }
  if (['not eligible', 'ineligible', 'no', 'n', 'false', '0', ''].includes(normalized)) {
    return 'Not Eligible';
  }
  warnings.push(`Row ${rowNum}: Unrecognized eligibility "${raw}", defaulting to Not Eligible`);
  return 'Not Eligible';
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.round(num));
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

  if (ext === '.csv') {
    const text = buffer.toString('utf8');
    const parsed = parseCsv(text, {
      columns: true,
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }) as Array<Record<string, unknown>>;

    for (const record of parsed) {
      const normalized: Record<string, string> = {};
      for (const [key, val] of Object.entries(record)) {
        normalized[key] = val === null || val === undefined ? '' : String(val).trim();
      }
      rawRows.push(normalized);
    }
  } else if (ext === '.xlsx') {
    const rows = await readSheet(buffer);
    if (rows.length === 0) {
      throw new BadRequestError('Uploaded workbook has no data rows', 'EMPTY_WORKBOOK');
    }

    let headerRowIndex = -1;
    const headersByCol = new Map<number, string>();

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] ?? [];
      if (headerRowIndex === -1) {
        for (let c = 0; c < row.length; c++) {
          const text = extractExcelCellText(row[c]);
          if (text) {
            headersByCol.set(c, text);
          }
        }
        if (headersByCol.size > 0) {
          headerRowIndex = r;
        }
        continue;
      }

      const rowObj: Record<string, string> = {};
      let hasAnyValue = false;
      for (const [colIndex, headerName] of headersByCol.entries()) {
        const text = extractExcelCellText(row[colIndex]);
        if (text) hasAnyValue = true;
        rowObj[headerName] = text;
      }
      if (hasAnyValue) {
        rawRows.push(rowObj);
      }
    }
  } else {
    throw new BadRequestError(
      'Unsupported file format. Please upload a .csv or .xlsx file',
      'UNSUPPORTED_FILE_FORMAT'
    );
  }

  if (rawRows.length === 0) {
    throw new BadRequestError('Uploaded file contains no data rows', 'EMPTY_IMPORT_FILE');
  }

  const warnings: string[] = [];
  const errors: string[] = [];
  const rowsByEmpId = new Map<string, ImportRowPreview>();
  const regionSet = new Set<string>();

  for (let i = 0; i < rawRows.length; i++) {
    const rowNum = i + 2;
    const raw = rawRows[i];

    const mapped: Partial<Record<CanonicalField, string>> = {};
    let hasExpectedCountColumn = false;

    for (const [header, val] of Object.entries(raw)) {
      const canonical = mapHeaderToField(header);
      if (canonical) {
        mapped[canonical] = val;
        if (canonical === 'expectedCount') {
          hasExpectedCountColumn = true;
        }
      }
    }

    const empId = (mapped.empId ?? '').trim();
    const name = (mapped.name ?? '').trim();
    const cluster = (mapped.cluster ?? '').trim();

    if (!empId || !name || !cluster) {
      const missingFields = [
        !empId ? 'Emp-ID' : null,
        !name ? 'Employee-Name' : null,
        !cluster ? 'Cluster(Location)' : null,
      ].filter(Boolean);
      errors.push(`Row ${rowNum}: Missing required field(s): ${missingFields.join(', ')}`);
      continue;
    }

    const eligibility = parseEligibilityValue(mapped.eligibility ?? '', rowNum, warnings);
    const parsedChildren = parseNonNegativeInt(mapped.eligibleChildrenCount ?? '');
    const eligibleChildrenCount =
      eligibility === 'Eligible' ? Math.min(3, parsedChildren ?? 0) : 0;

    const parsedExpected = hasExpectedCountColumn
      ? parseNonNegativeInt(mapped.expectedCount ?? '')
      : null;

    const expectedCount =
      parsedExpected !== null
        ? parsedExpected
        : eligibility === 'Eligible'
          ? 2 + eligibleChildrenCount
          : 0;

    const kids: KidInfo[] = [];
    const kidPairs: Array<[string, string]> = [
      [mapped.kid1Name ?? '', mapped.kid1Age ?? ''],
      [mapped.kid2Name ?? '', mapped.kid2Age ?? ''],
      [mapped.kid3Name ?? '', mapped.kid3Age ?? ''],
    ];

    for (const [kidName, kidAge] of kidPairs) {
      const cleanName = /^(na|n\/a|-)$/i.test(kidName.trim()) ? '' : kidName.trim();
      const cleanAge = /^(na|n\/a|-)$/i.test(kidAge.trim()) ? '' : kidAge.trim();
      if (cleanName || cleanAge) {
        kids.push({ name: cleanName, ageBracket: cleanAge });
      }
    }

    if (rowsByEmpId.has(empId)) {
      warnings.push(`Row ${rowNum}: Duplicate Emp-ID "${empId}" in file; keeping latest entry`);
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
      '10001',
      'Aarav Sharma',
      'Vijayawada',
      'Eligible',
      '2',
      '4',
      'Ananya Sharma',
      '4-7 Years',
      'Kabir Sharma',
      '8-14 Years',
      '',
      '',
    ],
    [
      '10002',
      'Meera Nair',
      'Nellore',
      'Not Eligible',
      '0',
      '0',
      '',
      '',
      '',
      '',
      '',
      '',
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
      '10001',
      'Aarav Sharma',
      'Vijayawada',
      'Eligible',
      2,
      4,
      'Ananya Sharma',
      '4-7 Years',
      'Kabir Sharma',
      '8-14 Years',
      '',
      '',
    ],
    [
      '10002',
      'Meera Nair',
      'Nellore',
      'Not Eligible',
      0,
      0,
      '',
      '',
      '',
      '',
      '',
      '',
    ],
  ];

  return writeXlsxFile(data, {
    sheet: 'Roster Template',
    columns: CANONICAL_TEMPLATE_HEADERS.map(() => ({ width: 22 })),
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
  const data: WriteRow[] = [
    buildHeaderRow(ATTENDANCE_EXPORT_HEADERS),
    ...rows.map((emp) => employeeToExportRow(emp)),
  ];

  const columns = ATTENDANCE_EXPORT_HEADERS.map((_header, index) => ({
    width: index === 1 || index === 9 || index === 11 || index === 13 || index === 14 || index === 18 ? 24 : 16,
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

  const overall = calculateDetailedStats(employees);
  const clusterStats = calculateClusterStats(employees, regionNames);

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
