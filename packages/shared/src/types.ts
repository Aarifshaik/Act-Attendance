export type UserRole = 'admin' | 'kiosk';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  assignedCluster: string | null;
}

export interface UserRecord extends AuthUser {
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RegionRecord {
  id: number;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export interface KidInfo {
  name: string;
  ageBracket: string;
}

export interface OtherPerson {
  name: string;
  relation: string;
  age?: number;
}

export type EligibilityStatus = 'Eligible' | 'Not Eligible';

export interface KidNames {
  kid1?: string;
  kid2?: string;
  kid3?: string;
}

export interface AttendanceRecord {
  employee: boolean;
  spouse: boolean;
  kid1: boolean;
  kid2: boolean;
  kid3: boolean;
  kidNames: KidNames;
  others: OtherPerson[];
  markedBy: string;
  markedByName: string;
  markedAt: string;
  version: number;
}

export interface EmployeeWithAttendance {
  empId: string;
  name: string;
  cluster: string;
  eligibility: EligibilityStatus;
  eligibleChildrenCount: number;
  expectedCount: number;
  kids: KidInfo[];
  isWalkIn: boolean;
  createdAt: string;
  updatedAt: string;
  attendanceRecord: AttendanceRecord | null;
}

export interface CategoryBreakdown {
  employee: number;
  spouse: number;
  kids: number;
  others: number;
}

export interface DetailedAttendanceStats {
  totalEmployees: number;
  markedEmployees: number;
  pendingEmployees: number;
  totalExpectedCount: number;
  totalPresentHeadCount: number;
  totalIneligibleHeadCount: number;
  eligibleBreakdown: CategoryBreakdown;
  ineligibleBreakdown: CategoryBreakdown;
}

export interface ClusterStats {
  cluster: string;
  totalEmployees: number;
  markedEmployees: number;
  pendingEmployees: number;
  totalExpectedCount: number;
  presentHeadCount: number;
  ineligibleHeadCount: number;
  eligibleBreakdown: CategoryBreakdown;
  ineligibleBreakdown: CategoryBreakdown;
}

export type DeltaAction = 'issue' | 'collect' | 'nochange';

export interface DeltaItem {
  type: DeltaAction;
  count: number;
}

export interface TokenBadgeDelta {
  /** Lunch Tokens delta across all attendees */
  tokens: DeltaItem;
  /** Kids Tokens delta (1 Snacks Token + 1 Wrist Band per eligible child) */
  badges: DeltaItem;
}

export interface ImportRowPreview {
  empId: string;
  name: string;
  cluster: string;
  eligibility: EligibilityStatus;
  eligibleChildrenCount: number;
  expectedCount: number;
  kids: KidInfo[];
}

export interface ImportPreviewResponse {
  previewId: string;
  filename: string;
  totalRows: number;
  validRows: number;
  eligibleCount: number;
  ineligibleCount: number;
  detectedRegions: string[];
  sampleRows: ImportRowPreview[];
  warnings: string[];
  errors: string[];
}

export interface AuditLogRecord {
  id: number;
  action: string;
  empId: string | null;
  actorUserId: number | null;
  actorUsername: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AttendanceUpdatedEvent {
  empId: string;
  cluster: string;
  employee: EmployeeWithAttendance;
}

export interface EmployeeCreatedEvent {
  cluster: string;
  employee: EmployeeWithAttendance;
}

export interface EmployeeDeletedEvent {
  empId: string;
  cluster: string;
}

export interface RosterReloadedEvent {
  reason: 'import' | 'reset';
  syncedAt: string;
}

export interface RegionsUpdatedEvent {
  regions: RegionRecord[];
}
