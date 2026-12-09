import { Router } from 'express';
import type { Server as SocketIOServer } from 'socket.io';

export function createHealthRouter(io: SocketIOServer): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      ok: true,
      status: 'healthy',
      uptimeSeconds: Math.floor(process.uptime()),
      connectedClients: io.engine.clientsCount,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
