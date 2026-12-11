export type UserRole = 'admin' | 'kiosk';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  /** Region names this user may access. Always empty for admins (admins implicitly access every region). */
  assignedRegions: string[];
}

export interface UserRecord extends AuthUser {
  assignedRegionIds: number[];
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
  /** True when attendance was recorded at a region other than the employee's home region. */
  regionChange: boolean;
  /** Region of the kiosk where a region-change check-in happened. */
  checkedInRegion: string | null;
}

/**
 * How the requesting user relates to an employee:
 * - home: employee belongs to one of the user's regions (or user is admin)
 * - region_change: employee belongs to another region; attendance may be recorded as REGION_CHANGE
 * - locked: employee belongs to another region and already has attendance recorded elsewhere
 */
export type EmployeeAccess = 'home' | 'region_change' | 'locked';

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

export interface EmployeeRemovedEvent {
  empId: string;
}

export interface RosterReloadedEvent {
  reason: 'import' | 'reset';
  syncedAt: string;
}

export interface RegionsUpdatedEvent {
  regions: RegionRecord[];
}
