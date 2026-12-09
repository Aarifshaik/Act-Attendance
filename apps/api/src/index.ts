import { createApp } from './app.js';
import { env } from './config/env.js';

async function main(): Promise<void> {
  const instance = await createApp({ env });

  await new Promise<void>((resolve) => {
    instance.server.listen(instance.config.port, () => {
      console.log(
        `[markme-api] Listening on http://0.0.0.0:${instance.config.port} (${instance.config.nodeEnv})`
      );
      resolve();
    });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[markme-api] Received ${signal}; shutting down gracefully...`);
    try {
      await instance.close();
      process.exit(0);
    } catch (err) {
      console.error('[markme-api] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((err) => {
  console.error('[markme-api] Failed to start server:', err);
  process.exit(1);
});
