// server.js — the entry point: bring the database schema up to date, then start serving.
import { app } from './app.js';
import { config } from './config.js';
import { migrate } from './db/migrate.js';
import { closePool } from './db/index.js';
import { startCleanupJob } from './jobs/cleanup.js';

async function start() {
  // Migrating on startup keeps deploys one step: push code -> it boots -> schema matches.
  // The advisory lock in migrate() makes this safe even if two instances boot together.
  await migrate();

  const server = app.listen(config.port, () => {
    console.log(`File Share running at http://localhost:${config.port}`);
  });
  const cleanupTimer = startCleanupJob();

  // Hosts (Render, Docker) send SIGTERM before stopping the app. Finish in-flight requests,
  // close DB connections cleanly, then exit, instead of cutting uploads off mid-way.
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down…`);
    clearInterval(cleanupTimer);
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref(); // don't hang forever on a stuck request
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  console.error('Failed to start:', err.message);
  if (err.code === 'ECONNREFUSED') {
    console.error('Is Postgres running? Locally: docker compose up -d');
  }
  process.exit(1);
});
