import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface DatabaseConnection {
  db: AppDatabase;
  sqlite: Database.Database;
  dbPath: string;
}

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','kiosk')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS regions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_regions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  region_id INTEGER NOT NULL REFERENCES regions(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, region_id)
);
CREATE INDEX IF NOT EXISTS idx_user_regions_region_id ON user_regions(region_id);

CREATE TABLE IF NOT EXISTS employees (
  emp_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cluster TEXT NOT NULL,
  eligibility TEXT NOT NULL,
  eligible_children_count INTEGER NOT NULL DEFAULT 0,
  expected_count INTEGER NOT NULL DEFAULT 0,
  kids_json TEXT NOT NULL DEFAULT '[]',
  is_walk_in INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employees_cluster ON employees(cluster);
CREATE INDEX IF NOT EXISTS idx_employees_updated_at ON employees(updated_at);

CREATE TABLE IF NOT EXISTS attendance (
  emp_id TEXT PRIMARY KEY REFERENCES employees(emp_id) ON DELETE CASCADE,
  employee INTEGER NOT NULL DEFAULT 0,
  spouse INTEGER NOT NULL DEFAULT 0,
  kid1 INTEGER NOT NULL DEFAULT 0,
  kid2 INTEGER NOT NULL DEFAULT 0,
  kid3 INTEGER NOT NULL DEFAULT 0,
  kid_names_json TEXT NOT NULL DEFAULT '{}',
  others_json TEXT NOT NULL DEFAULT '[]',
  marked_by TEXT NOT NULL,
  marked_by_name TEXT NOT NULL,
  marked_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  region_change INTEGER NOT NULL DEFAULT 0,
  checked_in_region TEXT
);
CREATE INDEX IF NOT EXISTS idx_attendance_marked_at ON attendance(marked_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  emp_id TEXT,
  actor_user_id INTEGER,
  actor_username TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

function ensureColumn(
  sqlite: Database.Database,
  table: string,
  column: string,
  definition: string
): void {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function createDatabase(dbPath: string): DatabaseConnection {
  const isMemory = dbPath === ':memory:' || dbPath.startsWith('file::memory:');
  if (!isMemory) {
    const resolvedDir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(resolvedDir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.exec(INIT_SQL);
  // Forward-only column additions for databases created before region-change tracking.
  ensureColumn(sqlite, 'attendance', 'region_change', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(sqlite, 'attendance', 'checked_in_region', 'TEXT');
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_attendance_checked_in_region ON attendance(checked_in_region)'
  );

  const db = drizzle(sqlite, { schema });
  return { db, sqlite, dbPath };
}
