import http from 'node:http';
import type Database from 'better-sqlite3';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Server as SocketIOServer } from 'socket.io';
import { env as defaultEnv, type AppEnv } from './config/env.js';
import { bootstrapAdmin } from './db/bootstrap.js';
import { createDatabase, type AppDatabase } from './db/index.js';
import { createRequireAuth, requireAdmin } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createSocketServer } from './realtime/socket.js';
import { createAttendanceRouter } from './routes/attendance.js';
import { createAuditRouter } from './routes/audit.js';
import { createAuthRouter } from './routes/auth.js';
import { createDataRouter } from './routes/data.js';
import { createEmployeesRouter } from './routes/employees.js';
import { createHealthRouter } from './routes/health.js';
import { createRegionsRouter } from './routes/regions.js';
import { createSyncRouter } from './routes/sync.js';
import { createUsersRouter } from './routes/users.js';
import { NotFoundError } from './utils/errors.js';

export interface CreateAppOptions {
  dbPath?: string;
  env?: Partial<AppEnv>;
  enableRateLimit?: boolean;
}

export interface AppInstance {
  app: Express;
  server: http.Server;
  io: SocketIOServer;
  db: AppDatabase;
  sqlite: Database.Database;
  config: AppEnv;
  close: () => Promise<void>;
}

export async function createApp(options: CreateAppOptions = {}): Promise<AppInstance> {
  const config: AppEnv = {
    ...defaultEnv,
    ...options.env,
    databasePath: options.dbPath ?? options.env?.databasePath ?? defaultEnv.databasePath,
  };

  const { db, sqlite, dbPath } = createDatabase(config.databasePath);
  await bootstrapAdmin(db, config);

  const app = express();
  const server = http.createServer(app);
  const { io, emitters } = createSocketServer(server, db, config);

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  const requireAuth = createRequireAuth(db, config);
  const enableRateLimit = options.enableRateLimit ?? config.nodeEnv !== 'test';

  app.use('/api/health', createHealthRouter(io));
  app.use('/api/auth', createAuthRouter(db, config, requireAuth, enableRateLimit));
  app.use('/api/users', createUsersRouter(db, requireAuth, requireAdmin, emitters));
  app.use('/api/regions', createRegionsRouter(db, requireAuth, requireAdmin, emitters));
  app.use('/api/employees', createEmployeesRouter(db, requireAuth, requireAdmin, emitters));
  app.use('/api/attendance', createAttendanceRouter(db, requireAuth, emitters));
  app.use('/api/sync', createSyncRouter(db, requireAuth));
  app.use('/api/data', createDataRouter(db, sqlite, dbPath, config, requireAuth, requireAdmin, emitters));
  app.use('/api/audit', createAuditRouter(db, requireAuth, requireAdmin));

  app.use('/api', (_req, _res, next) => {
    next(new NotFoundError('API endpoint not found', 'ENDPOINT_NOT_FOUND'));
  });

  app.use(errorHandler);

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;

    await new Promise<void>((resolve) => {
      io.close(() => {
        if (server.listening) {
          server.close(() => resolve());
        } else {
          resolve();
        }
      });
    });

    if (sqlite.open) {
      sqlite.close();
    }
  };

  return { app, server, io, db, sqlite, config, close };
}
