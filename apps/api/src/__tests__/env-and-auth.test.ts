import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInstance } from '../app.js';
import { parseEnv } from '../config/env.js';
import { createTestApp, loginUser, TEST_ADMIN_PASSWORD } from './helpers.js';

describe('Env Config, Health & Auth Lifecycle', () => {
  let instance: AppInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('throws in production when JWT secrets or ADMIN_PASSWORD are missing or too short', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'short',
        JWT_REFRESH_SECRET: 'also-short',
        ADMIN_PASSWORD: '',
      })
    ).toThrow(/Invalid production environment configuration/);

    const valid = parseEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'prod-access-secret-at-least-16-chars',
      JWT_REFRESH_SECRET: 'prod-refresh-secret-at-least-16-chars',
      ADMIN_PASSWORD: 'StrongProdPassword!1',
      CORS_ORIGINS: 'https://markme.example.com, https://admin.example.com',
    });

    expect(valid.nodeEnv).toBe('production');
    expect(valid.corsOrigins).toEqual([
      'https://markme.example.com',
      'https://admin.example.com',
    ]);
  });

  it('returns healthy status from GET /api/health', async () => {
    instance = await createTestApp();
    const res = await request(instance.app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.status).toBe('healthy');
    expect(typeof res.body.uptimeSeconds).toBe('number');
    expect(typeof res.body.connectedClients).toBe('number');
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('bootstraps admin, logs in, verifies /me, rotates refresh token, rejects reuse, and logs out', async () => {
    instance = await createTestApp();

    // Unauthenticated /me fails
    const unauthRes = await request(instance.app).get('/api/auth/me');
    expect(unauthRes.status).toBe(401);

    // Invalid password fails
    const badLogin = await request(instance.app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'wrong-password' });
    expect(badLogin.status).toBe(401);

    // Valid login succeeds and sets httpOnly markme_refresh cookie
    const login = await loginUser(instance.app, 'admin', TEST_ADMIN_PASSWORD);
    expect(login.accessToken).toBeTruthy();
    expect(login.user.username).toBe('admin');
    expect(login.user.role).toBe('admin');
    expect(login.cookies.some((c) => c.startsWith('markme_refresh='))).toBe(true);
    expect(login.cookies.some((c) => c.toLowerCase().includes('httponly'))).toBe(true);

    // /me succeeds with access token
    const meRes = await request(instance.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.username).toBe('admin');

    // Refresh rotates cookie and issues new accessToken
    const refreshRes = await request(instance.app)
      .post('/api/auth/refresh')
      .set('Cookie', login.cookies);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.accessToken).toBeTruthy();
    const rotatedCookies = Array.isArray(refreshRes.headers['set-cookie'])
      ? refreshRes.headers['set-cookie']
      : [refreshRes.headers['set-cookie']];
    expect(rotatedCookies[0]).toContain('markme_refresh=');
    expect(rotatedCookies[0]).not.toEqual(login.cookies[0]);

    // Reuse of old refresh token is rejected AND revokes rotated token chain
    const reuseRes = await request(instance.app)
      .post('/api/auth/refresh')
      .set('Cookie', login.cookies);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.code).toBe('REFRESH_REUSED');

    const postReuseRotatedRes = await request(instance.app)
      .post('/api/auth/refresh')
      .set('Cookie', rotatedCookies);
    expect(postReuseRotatedRes.status).toBe(401);

    // Fresh login + logout revokes cookie
    const login2 = await loginUser(instance.app);
    const logoutRes = await request(instance.app)
      .post('/api/auth/logout')
      .set('Cookie', login2.cookies);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.ok).toBe(true);

    const afterLogoutRefresh = await request(instance.app)
      .post('/api/auth/refresh')
      .set('Cookie', login2.cookies);
    expect(afterLogoutRefresh.status).toBe(401);
  });
});
