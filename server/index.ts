import http from 'node:http';
import { createCloudSync, loadEnvLocal } from './cloudSync.ts';
import { openDatabase } from './db.ts';
import { createRequestHandler } from './app.ts';
import { defaultDbPath } from './paths.ts';
import { createSqliteStore } from './store.ts';

loadEnvLocal();

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';
const dbPath = defaultDbPath();

const store = createSqliteStore(openDatabase(dbPath));
const cloud = createCloudSync();
const handler = createRequestHandler({ store, cloud });

const server = http.createServer((req, res) => {
  void handler(req, res);
});
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(`[server] ${err.code === 'EADDRINUSE' ? `port ${PORT} already in use` : err.message}`);
  store.close();
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[server] listening on http://${HOST}:${PORT} (db: ${dbPath})`);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down`);
  const finish = async () => {
    await cloud.flush(2000);
    store.close();
    process.exit(0);
  };
  const force = setTimeout(() => {
    server.closeAllConnections();
    store.close();
    process.exit(0);
  }, 3000);
  force.unref();
  server.close(() => void finish());
  server.closeIdleConnections();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
