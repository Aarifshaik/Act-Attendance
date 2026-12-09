import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { AppEnv } from '../config/env.js';
import type { AppDatabase } from './index.js';
import { users } from './schema.js';

export async function bootstrapAdmin(
  db: AppDatabase,
  config: Pick<AppEnv, 'adminUsername' | 'adminPassword' | 'adminDisplayName'>
): Promise<boolean> {
  const existingAdmins = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'))
    .limit(1)
    .all();

  if (existingAdmins.length > 0) {
    return false;
  }

  const passwordHash = await bcrypt.hash(config.adminPassword, 12);
  const now = new Date().toISOString();

  db.insert(users)
    .values({
      username: config.adminUsername,
      passwordHash,
      displayName: config.adminDisplayName,
      role: 'admin',
      assignedCluster: null,
      isActive: 1,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return true;
}
