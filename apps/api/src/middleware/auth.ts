import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import type { AuthUser } from '@markme/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDatabase } from '../db/index.js';
import { users } from '../db/schema.js';
import { buildAuthUser } from '../services/userRegions.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export interface AccessTokenPayload {
  sub: string;
  username: string;
  role: 'admin' | 'kiosk';
  displayName: string;
}

export function signAccessToken(user: AuthUser, secret: string): string {
  // Region assignments are intentionally NOT embedded: they are resolved from the DB per request
  // so admin changes apply immediately instead of after the token expires.
  return jwt.sign(
    {
      username: user.username,
      role: user.role,
      displayName: user.displayName,
    },
    secret,
    {
      subject: String(user.id),
      expiresIn: '15m',
    }
  );
}

export function verifyAccessToken(token: string, secret: string): AccessTokenPayload {
  const decoded = jwt.verify(token, secret);
  if (!decoded || typeof decoded === 'string' || !decoded.sub) {
    throw new UnauthorizedError('Invalid access token', 'INVALID_TOKEN');
  }
  return decoded as unknown as AccessTokenPayload;
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createRequireAuth(db: AppDatabase, config: Pick<AppEnv, 'jwtAccessSecret'>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing authorization token', 'MISSING_TOKEN');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new UnauthorizedError('Missing authorization token', 'MISSING_TOKEN');
    }

    let payload: AccessTokenPayload;
    try {
      payload = verifyAccessToken(token, config.jwtAccessSecret);
    } catch {
      throw new UnauthorizedError('Invalid or expired access token', 'INVALID_TOKEN');
    }

    const userId = Number(payload.sub);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new UnauthorizedError('Invalid token subject', 'INVALID_TOKEN');
    }

    const userRow = db.select().from(users).where(eq(users.id, userId)).limit(1).all()[0];
    if (!userRow || userRow.isActive !== 1) {
      throw new UnauthorizedError('User account is inactive or no longer exists', 'ACCOUNT_INACTIVE');
    }

    req.user = buildAuthUser(db, userRow);
    next();
  };
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw new UnauthorizedError('Authentication required', 'UNAUTHORIZED');
  }
  if (req.user.role !== 'admin') {
    throw new ForbiddenError('Administrator privileges required', 'FORBIDDEN');
  }
  next();
}
