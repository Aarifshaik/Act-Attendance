import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const rawEnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_PATH: z.string().trim().min(1).default('./data/markme.db'),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  ADMIN_USERNAME: z.string().trim().min(1).default('admin'),
  ADMIN_PASSWORD: z.string().optional(),
  ADMIN_DISPLAY_NAME: z.string().trim().min(1).default('Administrator'),
});

export interface AppEnv {
  port: number;
  nodeEnv: 'development' | 'production' | 'test';
  databasePath: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  corsOrigins: string[];
  adminUsername: string;
  adminPassword: string;
  adminDisplayName: string;
}

let cachedDevAccessSecret: string | null = null;
let cachedDevRefreshSecret: string | null = null;
let cachedDevAdminPassword: string | null = null;

function getDevAccessSecret(): string {
  if (!cachedDevAccessSecret) {
    cachedDevAccessSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevAccessSecret;
}

function getDevRefreshSecret(): string {
  if (!cachedDevRefreshSecret) {
    cachedDevRefreshSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevRefreshSecret;
}

function getDevAdminPassword(): string {
  if (!cachedDevAdminPassword) {
    cachedDevAdminPassword = crypto.randomBytes(12).toString('base64url');
  }
  return cachedDevAdminPassword;
}

export function parseEnv(raw: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = rawEnvSchema.parse({
    PORT: raw.PORT || undefined,
    NODE_ENV: raw.NODE_ENV || undefined,
    DATABASE_PATH: raw.DATABASE_PATH || undefined,
    JWT_ACCESS_SECRET: raw.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: raw.JWT_REFRESH_SECRET,
    CORS_ORIGINS: raw.CORS_ORIGINS || undefined,
    ADMIN_USERNAME: raw.ADMIN_USERNAME || undefined,
    ADMIN_PASSWORD: raw.ADMIN_PASSWORD,
    ADMIN_DISPLAY_NAME: raw.ADMIN_DISPLAY_NAME || undefined,
  });

  const isProd = parsed.NODE_ENV === 'production';

  let jwtAccessSecret = parsed.JWT_ACCESS_SECRET?.trim() ?? '';
  let jwtRefreshSecret = parsed.JWT_REFRESH_SECRET?.trim() ?? '';
  let adminPassword = parsed.ADMIN_PASSWORD?.trim() ?? '';

  if (isProd) {
    const prodErrors: string[] = [];
    if (jwtAccessSecret.length < 16) {
      prodErrors.push('JWT_ACCESS_SECRET must be set and at least 16 characters in production');
    }
    if (jwtRefreshSecret.length < 16) {
      prodErrors.push('JWT_REFRESH_SECRET must be set and at least 16 characters in production');
    }
    if (jwtAccessSecret && jwtRefreshSecret && jwtAccessSecret === jwtRefreshSecret) {
      prodErrors.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production');
    }
    if (adminPassword.length < 6) {
      prodErrors.push('ADMIN_PASSWORD must be set and at least 6 characters in production');
    }
    if (prodErrors.length > 0) {
      throw new Error(`Invalid production environment configuration:\n- ${prodErrors.join('\n- ')}`);
    }
  } else {
    if (!jwtAccessSecret) {
      jwtAccessSecret = getDevAccessSecret();
      console.warn('[env] JWT_ACCESS_SECRET is unset; using generated ephemeral secret for non-production mode.');
    } else if (jwtAccessSecret.length < 16) {
      console.warn('[env] JWT_ACCESS_SECRET is shorter than 16 characters; use at least 16 characters in production.');
    }

    if (!jwtRefreshSecret) {
      jwtRefreshSecret = getDevRefreshSecret();
      console.warn('[env] JWT_REFRESH_SECRET is unset; using generated ephemeral secret for non-production mode.');
    } else if (jwtRefreshSecret.length < 16) {
      console.warn('[env] JWT_REFRESH_SECRET is shorter than 16 characters; use at least 16 characters in production.');
    }

    if (!adminPassword) {
      adminPassword = getDevAdminPassword();
      if (parsed.NODE_ENV === 'development') {
        console.warn(
          `[env] ADMIN_PASSWORD is unset; generated ephemeral development admin password for "${parsed.ADMIN_USERNAME}": ${adminPassword}`
        );
      } else {
        console.warn('[env] ADMIN_PASSWORD is unset; using generated ephemeral password for test mode.');
      }
    }
  }

  const corsOrigins = parsed.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return {
    port: parsed.PORT,
    nodeEnv: parsed.NODE_ENV,
    databasePath: parsed.DATABASE_PATH,
    jwtAccessSecret,
    jwtRefreshSecret,
    corsOrigins: corsOrigins.length > 0 ? corsOrigins : ['http://localhost:5173'],
    adminUsername: parsed.ADMIN_USERNAME,
    adminPassword,
    adminDisplayName: parsed.ADMIN_DISPLAY_NAME,
  };
}

export const env: AppEnv = parseEnv();
