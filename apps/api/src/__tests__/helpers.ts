import request from 'supertest';
import { createApp, type AppInstance } from '../app.js';

export const TEST_ADMIN_PASSWORD = 'TestAdminPassword!2026';

export async function createTestApp(dbPath = ':memory:'): Promise<AppInstance> {
  return createApp({
    dbPath,
    enableRateLimit: false,
    env: {
      nodeEnv: 'test',
      jwtAccessSecret: 'test-jwt-access-secret-1234567890',
      jwtRefreshSecret: 'test-jwt-refresh-secret-1234567890',
      corsOrigins: ['http://localhost:5173'],
      adminUsername: 'admin',
      adminPassword: TEST_ADMIN_PASSWORD,
      adminDisplayName: 'Test Administrator',
    },
  });
}

export async function loginUser(
  app: AppInstance['app'],
  username = 'admin',
  password = TEST_ADMIN_PASSWORD
): Promise<{ accessToken: string; cookies: string[]; user: Record<string, unknown> }> {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const setCookie = res.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return {
    accessToken: res.body.accessToken as string,
    cookies,
    user: res.body.user as Record<string, unknown>,
  };
}
