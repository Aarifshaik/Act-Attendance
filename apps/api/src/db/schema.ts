import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role', { enum: ['admin', 'kiosk'] }).notNull(),
  isActive: integer('is_active').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const refreshTokens = sqliteTable(
  'refresh_tokens',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_refresh_tokens_user_id').on(table.userId)]
);

export const regions = sqliteTable('regions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  isActive: integer('is_active').notNull().default(1),
  createdAt: text('created_at').notNull(),
});

export const userRegions = sqliteTable(
  'user_regions',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    regionId: integer('region_id')
      .notNull()
      .references(() => regions.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.regionId] }),
    index('idx_user_regions_region_id').on(table.regionId),
  ]
);

export const employees = sqliteTable(
  'employees',
  {
    empId: text('emp_id').primaryKey(),
    name: text('name').notNull(),
    cluster: text('cluster').notNull(),
    eligibility: text('eligibility').notNull(),
    eligibleChildrenCount: integer('eligible_children_count').notNull().default(0),
    expectedCount: integer('expected_count').notNull().default(0),
    kidsJson: text('kids_json').notNull().default('[]'),
    isWalkIn: integer('is_walk_in').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_employees_cluster').on(table.cluster),
    index('idx_employees_updated_at').on(table.updatedAt),
  ]
);

export const attendance = sqliteTable(
  'attendance',
  {
    empId: text('emp_id')
      .primaryKey()
      .references(() => employees.empId, { onDelete: 'cascade' }),
    employee: integer('employee').notNull().default(0),
    spouse: integer('spouse').notNull().default(0),
    kid1: integer('kid1').notNull().default(0),
    kid2: integer('kid2').notNull().default(0),
    kid3: integer('kid3').notNull().default(0),
    kidNamesJson: text('kid_names_json').notNull().default('{}'),
    othersJson: text('others_json').notNull().default('[]'),
    markedBy: text('marked_by').notNull(),
    markedByName: text('marked_by_name').notNull(),
    markedAt: text('marked_at').notNull(),
    version: integer('version').notNull().default(1),
    regionChange: integer('region_change').notNull().default(0),
    checkedInRegion: text('checked_in_region'),
  },
  (table) => [
    index('idx_attendance_marked_at').on(table.markedAt),
    index('idx_attendance_checked_in_region').on(table.checkedInRegion),
  ]
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    action: text('action').notNull(),
    empId: text('emp_id'),
    actorUserId: integer('actor_user_id'),
    actorUsername: text('actor_username').notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_audit_logs_created_at').on(table.createdAt)]
);

export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type RegionRow = typeof regions.$inferSelect;
export type UserRegionRow = typeof userRegions.$inferSelect;
export type EmployeeRow = typeof employees.$inferSelect;
export type AttendanceRow = typeof attendance.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type AppMetaRow = typeof appMeta.$inferSelect;
