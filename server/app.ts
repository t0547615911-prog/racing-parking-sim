import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CloudSync } from './cloudSync.ts';
import { ARTIFACTS_DIR, DASHBOARD_DIR, DIST_DIR } from './paths.ts';
import { safeResolve, sendFile, statFile } from './static.ts';
import type { Store } from './store.ts';
import { PLAYER_ID_RE, validateLevelResult, validateSettings } from './validate.ts';

const MAX_BODY_BYTES = 64 * 1024;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Player-Id');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  res.setHeader('Cache-Control', 'no-store');
  res.end(payload);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > MAX_BODY_BYTES) {
      reject(new HttpError(413, 'request body too large'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        done = true;
        reject(new HttpError(413, 'request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return reject(new HttpError(400, 'request body is required'));
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, 'invalid JSON body'));
      }
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function requirePlayerId(req: IncomingMessage): string {
  const raw = req.headers['x-player-id'];
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id || !PLAYER_ID_RE.test(id)) {
    throw new HttpError(400, 'missing or invalid X-Player-Id header (expected 8-64 chars [A-Za-z0-9-])');
  }
  return id;
}

function readStatusJson(): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(DASHBOARD_DIR, 'status.json'), 'utf8'));
  } catch {
    return {};
  }
}

function serveFromDir(req: IncomingMessage, res: ServerResponse, baseDir: string, rel: string): boolean {
  const file = safeResolve(baseDir, rel);
  if (file === null) throw new HttpError(403, 'forbidden');
  const st = statFile(file);
  if (!st) return false;
  sendFile(req, res, file, st);
  return true;
}

export interface AppDeps {
  store: Store;
  cloud: CloudSync;
}

export function createRequestHandler({ store, cloud }: AppDeps) {
  /** Players already mirrored to the cloud during this process lifetime. */
  const mirroredPlayers = new Set<string>();

  /** Auto-create the player (+ default settings) on first use. */
  const ensurePlayer = (playerId: string) => {
    const info = store.ensurePlayer(playerId);
    if (!mirroredPlayers.has(playerId)) {
      mirroredPlayers.add(playerId);
      const now = new Date().toISOString();
      cloud.mirrorPlayer({ id: info.id, createdAt: info.createdAt, lastSeenAt: now });
      cloud.mirrorSettings(playerId, info.settings, now);
    }
    return info;
  };

  async function handleApi(req: IncomingMessage, res: ServerResponse, route: string): Promise<void> {
    const method = req.method ?? 'GET';
    const isGet = method === 'GET' || method === 'HEAD';
    const methodNotAllowed = (allow: string): never => {
      res.setHeader('Allow', allow);
      throw new HttpError(405, `method ${method} not allowed`);
    };

    switch (route) {
      case '/api/health':
        if (!isGet) methodNotAllowed('GET');
        return sendJson(res, 200, { ok: true, db: 'sqlite', time: new Date().toISOString(), cloudSync: cloud.status() });

      case '/api/levels':
        if (!isGet) methodNotAllowed('GET');
        return sendJson(res, 200, store.listLevels());

      case '/api/dev/status':
        if (!isGet) methodNotAllowed('GET');
        return sendJson(res, 200, readStatusJson());

      case '/api/player': {
        if (!isGet) methodNotAllowed('GET');
        return sendJson(res, 200, ensurePlayer(requirePlayerId(req)));
      }

      case '/api/progress': {
        if (isGet) {
          const playerId = requirePlayerId(req);
          ensurePlayer(playerId);
          return sendJson(res, 200, store.getProgress(playerId));
        }
        if (method !== 'POST') methodNotAllowed('GET, POST');
        const playerId = requirePlayerId(req);
        const body = await readJsonBody(req);
        const v = validateLevelResult(body, (id) => store.levelExists(id));
        if (!v.ok) throw new HttpError(400, v.error);
        ensurePlayer(playerId);
        const rec = store.recordResult(playerId, v.value);
        cloud.mirrorProgress(playerId, rec);
        return sendJson(res, 200, rec);
      }

      case '/api/settings': {
        if (isGet) {
          const playerId = requirePlayerId(req);
          ensurePlayer(playerId);
          return sendJson(res, 200, store.getSettings(playerId));
        }
        if (method !== 'PUT') methodNotAllowed('GET, PUT');
        const playerId = requirePlayerId(req);
        const body = await readJsonBody(req);
        const v = validateSettings(body);
        if (!v.ok) throw new HttpError(400, v.error);
        ensurePlayer(playerId);
        const saved = store.saveSettings(playerId, v.value);
        cloud.mirrorSettings(playerId, saved, new Date().toISOString());
        return sendJson(res, 200, saved);
      }

      default:
        throw new HttpError(404, `no such endpoint: ${method} ${route}`);
    }
  }

  function handleStatic(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') throw new HttpError(404, 'not found');

    if (pathname === '/dashboard' || pathname === '/dashboard/') {
      if (serveFromDir(req, res, DASHBOARD_DIR, 'index.html')) return;
      throw new HttpError(404, 'dashboard/index.html not found');
    }
    if (pathname.startsWith('/dashboard/')) {
      if (serveFromDir(req, res, DASHBOARD_DIR, pathname.slice('/dashboard/'.length))) return;
      throw new HttpError(404, 'not found');
    }
    if (pathname === '/artifacts' || pathname.startsWith('/artifacts/')) {
      if (serveFromDir(req, res, ARTIFACTS_DIR, pathname.slice('/artifacts'.length))) return;
      throw new HttpError(404, 'not found');
    }

    const serveDist = process.env.NODE_ENV === 'production' || fs.existsSync(DIST_DIR);
    if (serveDist) {
      const rel = pathname === '/' ? 'index.html' : pathname;
      const file = safeResolve(DIST_DIR, rel);
      if (file === null) throw new HttpError(403, 'forbidden');
      const st = statFile(file);
      if (st) {
        const immutable = pathname.startsWith('/assets/');
        return sendFile(req, res, file, st, immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      }
      // SPA fallback for extension-less routes only; missing assets stay 404.
      if (!path.extname(pathname)) {
        const index = path.join(DIST_DIR, 'index.html');
        const ist = statFile(index);
        if (ist) return sendFile(req, res, index, ist);
      }
    }
    throw new HttpError(404, 'not found');
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = process.hrtime.bigint();
    const rawUrl = req.url ?? '/';
    const qIdx = rawUrl.indexOf('?');
    const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const safePath = rawPath.replace(/[^\x20-\x7e]/g, '?').slice(0, 200);
      console.log(`${req.method} ${safePath} ${res.statusCode} ${ms.toFixed(1)}ms`);
    });

    setCors(res);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    try {
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      let pathname: string;
      try {
        pathname = decodeURIComponent(rawPath);
      } catch {
        throw new HttpError(400, 'malformed URL');
      }
      if (!pathname.startsWith('/')) throw new HttpError(400, 'malformed URL');

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        const route = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
        await handleApi(req, res, route);
      } else {
        handleStatic(req, res, pathname);
      }
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        if (err.status === 413) res.setHeader('Connection', 'close');
        sendJson(res, err.status, { error: err.message });
      } else {
        console.error('[server] unhandled error:', err);
        sendJson(res, 500, { error: 'internal server error' });
      }
    }
  };
}
