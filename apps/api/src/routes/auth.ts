import bcrypt from 'bcryptjs';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { loginSchema } from '@markme/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDatabase } from '../db/index.js';
import { refreshTokens, users } from '../db/schema.js';
import { buildAuthUser } from '../services/userRegions.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from '../middleware/auth.js';
import { UnauthorizedError } from '../utils/errors.js';

const REFRESH_COOKIE_NAME = 'markme_refresh';
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getRefreshCookieOptions(isProd: boolean) {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: (isProd ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api/auth',
    maxAge: REFRESH_TTL_MS,
  };
}

function getClearCookieOptions(isProd: boolean) {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: (isProd ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api/auth',
  };
}

export function createAuthRouter(
  db: AppDatabase,
  config: Pick<AppEnv, 'nodeEnv' | 'jwtAccessSecret' | 'corsOrigins'>,
  requireAuth: RequestHandler,
  enableRateLimit: boolean
): Router {
  const router = Router();
  const isProd = config.nodeEnv === 'production';

  const assertSameOriginOrCustomHeader: RequestHandler = (req, _res, next) => {
    const origin = req.get('origin');
    const customHeader = req.get('x-requested-with');
    if (origin && !config.corsOrigins.includes(origin)) {
      throw new UnauthorizedError('Invalid request origin', 'CSRF_ORIGIN_MISMATCH');
    }
    if (isProd && !customHeader && !origin) {
      throw new UnauthorizedError('Missing required security header', 'CSRF_HEADER_REQUIRED');
    }
    next();
  };

  const loginLimiter: RequestHandler = enableRateLimit
    ? rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 20,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          error: 'Too many login attempts; please try again later',
          code: 'RATE_LIMITED',
        },
      })
    : (_req, _res, next) => next();

  router.post('/login', loginLimiter, async (req, res) => {
    const input = loginSchema.parse(req.body);

    const userRow = db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = lower(${input.username})`)
      .limit(1)
      .all()[0];

    if (!userRow) {
      throw new UnauthorizedError('Invalid username or password', 'INVALID_CREDENTIALS');
    }

    const passwordMatches = await bcrypt.compare(input.password, userRow.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedError('Invalid username or password', 'INVALID_CREDENTIALS');
    }

    if (userRow.isActive !== 1) {
      throw new UnauthorizedError('User account is inactive', 'ACCOUNT_INACTIVE');
    }

    const authUser = buildAuthUser(db, userRow);
    const accessToken = signAccessToken(authUser, config.jwtAccessSecret);
    const rawRefreshToken = generateRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + REFRESH_TTL_MS).toISOString();

    const pruneBefore = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    db.delete(refreshTokens)
      .where(
        or(
          lt(refreshTokens.expiresAt, now),
          and(lt(refreshTokens.revokedAt, pruneBefore))
        )
      )
      .run();

    db.insert(refreshTokens)
      .values({
        userId: userRow.id,
        tokenHash,
        expiresAt,
        revokedAt: null,
        createdAt: now,
      })
      .run();

    res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getRefreshCookieOptions(isProd));
    res.json({ accessToken, user: authUser });
  });

  router.post('/refresh', assertSameOriginOrCustomHeader, (req, res) => {
    const rawToken =
      typeof req.cookies?.[REFRESH_COOKIE_NAME] === 'string'
        ? req.cookies[REFRESH_COOKIE_NAME]
        : undefined;

    if (!rawToken) {
      throw new UnauthorizedError('Refresh token missing', 'REFRESH_MISSING');
    }

    const tokenHash = hashRefreshToken(rawToken);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const outcome = db.transaction((tx) => {
      const existing = tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .limit(1)
        .all()[0];

      if (!existing) {
        return { status: 'invalid' as const };
      }

      if (existing.revokedAt !== null) {
        // Reuse detected: revoke every active refresh token for this user
        tx.update(refreshTokens)
          .set({ revokedAt: nowIso })
          .where(and(eq(refreshTokens.userId, existing.userId), isNull(refreshTokens.revokedAt)))
          .run();
        return { status: 'reused' as const };
      }

      if (Date.parse(existing.expiresAt) <= nowMs) {
        tx.update(refreshTokens)
          .set({ revokedAt: nowIso })
          .where(eq(refreshTokens.id, existing.id))
          .run();
        return { status: 'expired' as const };
      }

      const userRow = tx
        .select()
        .from(users)
        .where(eq(users.id, existing.userId))
        .limit(1)
        .all()[0];

      if (!userRow || userRow.isActive !== 1) {
        tx.update(refreshTokens)
          .set({ revokedAt: nowIso })
          .where(eq(refreshTokens.id, existing.id))
          .run();
        return { status: 'inactive' as const };
      }

      tx.update(refreshTokens)
        .set({ revokedAt: nowIso })
        .where(eq(refreshTokens.id, existing.id))
        .run();

      const nextRawToken = generateRefreshToken();
      const nextHash = hashRefreshToken(nextRawToken);
      const nextExpiresAt = new Date(nowMs + REFRESH_TTL_MS).toISOString();

      tx.insert(refreshTokens)
        .values({
          userId: userRow.id,
          tokenHash: nextHash,
          expiresAt: nextExpiresAt,
          revokedAt: null,
          createdAt: nowIso,
        })
        .run();

      return {
        status: 'ok' as const,
        user: buildAuthUser(tx, userRow),
        nextRawToken,
      };
    });

    if (outcome.status !== 'ok') {
      res.clearCookie(REFRESH_COOKIE_NAME, getClearCookieOptions(isProd));
      if (outcome.status === 'reused') {
        throw new UnauthorizedError('Refresh token reuse detected', 'REFRESH_REUSED');
      }
      if (outcome.status === 'expired') {
        throw new UnauthorizedError('Refresh token expired', 'REFRESH_EXPIRED');
      }
      if (outcome.status === 'inactive') {
        throw new UnauthorizedError('User account is inactive', 'ACCOUNT_INACTIVE');
      }
      throw new UnauthorizedError('Invalid refresh token', 'REFRESH_INVALID');
    }

    const accessToken = signAccessToken(outcome.user, config.jwtAccessSecret);
    res.cookie(REFRESH_COOKIE_NAME, outcome.nextRawToken, getRefreshCookieOptions(isProd));
    res.json({ accessToken, user: outcome.user });
  });

  router.post('/logout', assertSameOriginOrCustomHeader, (req, res) => {
    const rawToken =
      typeof req.cookies?.[REFRESH_COOKIE_NAME] === 'string'
        ? req.cookies[REFRESH_COOKIE_NAME]
        : undefined;

    if (rawToken) {
      const tokenHash = hashRefreshToken(rawToken);
      const nowIso = new Date().toISOString();
      db.update(refreshTokens)
        .set({ revokedAt: nowIso })
        .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.revokedAt)))
        .run();
    }

    res.clearCookie(REFRESH_COOKIE_NAME, getClearCookieOptions(isProd));
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
