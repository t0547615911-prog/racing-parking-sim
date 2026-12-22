import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const PORT = 39000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rps-api-'));
const DB_PATH = path.join(TMP, 'test.sqlite');
const PID = 'test-player-0001';

const children = new Set<ChildProcess>();
let server: ChildProcess | null = null;
let logs = '';

function startServer(): ChildProcess {
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(PORT), DB_PATH, RPS_ENV_FILE: path.join(TMP, 'none.env') };
  for (const k of Object.keys(env)) if (/SUPABASE/.test(k)) delete env[k];
  delete env.NODE_ENV;
  const child = spawn(process.execPath, ['server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout?.on('data', (d) => (logs = (logs + d).slice(-4000)));
  child.stderr?.on('data', (d) => (logs = (logs + d).slice(-4000)));
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

async function waitForHealth(timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not become healthy:\n${logs}`);
}

async function stopServer(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 4000).unref();
  });
}

function api(method: string, p: string, body?: unknown, playerId: string | null = PID) {
  const headers: Record<string, string> = {};
  if (playerId) headers['X-Player-Id'] = playerId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${BASE}${p}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** Raw request (no client-side URL normalisation, unlike fetch). */
function rawGet(p: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      })
      .on('error', reject);
  });
}

const result = (o: Partial<Record<string, unknown>> = {}) => ({
  levelId: 2,
  completed: true,
  score: 1000,
  timeSeconds: 60,
  collisions: 1,
  stars: 2,
  ...o,
});

beforeAll(async () => {
  server = startServer();
  await waitForHealth();
}, 20_000);

afterAll(async () => {
  for (const c of children) await stopServer(c);
  fs.rmSync(TMP, { recursive: true, force: true });
}, 20_000);

describe('persistence API', () => {
  it('health reports sqlite and disabled cloud sync without env', async () => {
    const r = await api('GET', '/api/health', undefined, null);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.ok).toBe(true);
    expect(j.db).toBe('sqlite');
    expect(typeof j.time).toBe('string');
    expect(j.cloudSync).toEqual({ enabled: false, keyType: null, lastSyncAt: null, lastError: null, pending: 0 });
  });

  it('lists the 10 catalog levels', async () => {
    const levels = await (await api('GET', '/api/levels', undefined, null)).json();
    expect(levels).toHaveLength(10);
    expect(levels[0]).toMatchObject({ id: 1, slug: 'beginner-city-race', type: 'race' });
    expect(levels.filter((l: { type: string }) => l.type === 'parking')).toHaveLength(5);
  });

  it('auto-creates a player with default settings', async () => {
    const r = await api('GET', '/api/player');
    expect(r.status).toBe(200);
    const p = await r.json();
    expect(p.id).toBe(PID);
    expect(typeof p.createdAt).toBe('string');
    expect(p.settings).toEqual({
      graphicsQuality: 'high',
      soundEnabled: true,
      soundVolume: 0.6,
      controls: { steeringSensitivity: 1, invertSteering: false, speedUnit: 'kmh' },
    });
    expect(await (await api('GET', '/api/progress')).json()).toEqual([]);
  });

  it('requires a valid X-Player-Id', async () => {
    expect((await api('GET', '/api/progress', undefined, null)).status).toBe(400);
    expect((await api('GET', '/api/settings', undefined, 'bad id!')).status).toBe(400);
    expect((await api('GET', '/api/player', undefined, 'short')).status).toBe(400);
    const j = await (await api('GET', '/api/player', undefined, null)).json();
    expect(typeof j.error).toBe('string');
  });

  it('round-trips settings with clamping and rejects invalid ones', async () => {
    const s = {
      graphicsQuality: 'low',
      soundEnabled: false,
      soundVolume: 7,
      controls: { steeringSensitivity: 0.1, invertSteering: true, speedUnit: 'mph' },
    };
    const put = await api('PUT', '/api/settings', s);
    expect(put.status).toBe(200);
    const expected = { ...s, soundVolume: 1, controls: { ...s.controls, steeringSensitivity: 0.5 } };
    expect(await put.json()).toEqual(expected);
    expect(await (await api('GET', '/api/settings')).json()).toEqual(expected);

    expect((await api('PUT', '/api/settings', { ...s, graphicsQuality: 'ultra' })).status).toBe(400);
    expect((await api('PUT', '/api/settings', { ...s, soundEnabled: 'yes' })).status).toBe(400);
    expect((await api('PUT', '/api/settings', { ...s, controls: { ...s.controls, speedUnit: 'kph' } })).status).toBe(400);
    expect((await api('PUT', '/api/settings', '{not json')).status).toBe(400);
    expect((await api('PUT', '/api/settings', 'x'.repeat(70 * 1024))).status).toBe(413);
    // unchanged after rejected writes
    expect(await (await api('GET', '/api/settings')).json()).toEqual(expected);
  });

  it('keeps best score/time/stars and always increments attempts', async () => {
    let rec = await (await api('POST', '/api/progress', result())).json();
    expect(rec).toMatchObject({ levelId: 2, completed: true, bestScore: 1000, bestTime: 60, stars: 2, attempts: 1 });

    rec = await (await api('POST', '/api/progress', result({ score: 500, timeSeconds: 80, stars: 1 }))).json();
    expect(rec).toMatchObject({ bestScore: 1000, bestTime: 60, stars: 2, attempts: 2 });

    rec = await (await api('POST', '/api/progress', result({ score: 1500, timeSeconds: 50, stars: 3 }))).json();
    expect(rec).toMatchObject({ bestScore: 1500, bestTime: 50, stars: 3, attempts: 3 });

    rec = await (await api('POST', '/api/progress', result({ completed: false, score: 9999, timeSeconds: 1, failReason: 'Time up' }))).json();
    expect(rec).toMatchObject({ completed: true, bestScore: 1500, bestTime: 50, stars: 3, attempts: 4 });

    const list = await (await api('GET', '/api/progress')).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ levelId: 2, bestScore: 1500, attempts: 4 });
  });

  it('devAssisted completes a level without touching best score', async () => {
    let rec = await (await api('POST', '/api/progress', result({ levelId: 7, completed: false, score: 0 }))).json();
    expect(rec).toMatchObject({ levelId: 7, completed: false, bestScore: 0, bestTime: null, attempts: 1 });
    rec = await (await api('POST', '/api/progress', result({ levelId: 7, score: 99999, timeSeconds: 1, stars: 3, devAssisted: true }))).json();
    expect(rec).toMatchObject({ levelId: 7, completed: true, bestScore: 0, bestTime: null, stars: 0, attempts: 2 });
  });

  it('rejects invalid results', async () => {
    for (const bad of [
      result({ levelId: 11 }),
      result({ levelId: 0 }),
      result({ levelId: 2.5 }),
      result({ levelId: '2' }),
      result({ score: -1 }),
      result({ timeSeconds: 'fast' }),
      result({ completed: 'yes' }),
      result({ stars: 4 }),
      result({ devAssisted: 1 }),
      [],
    ]) {
      const r = await api('POST', '/api/progress', bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await api('POST', '/api/progress', result(), null)).status).toBe(400);
  });

  it('returns JSON 404/405 for unknown routes and methods', async () => {
    const r = await api('GET', '/api/nope');
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBeTruthy();
    expect((await api('DELETE', '/api/progress')).status).toBe(405);
    expect((await api('OPTIONS', '/api/progress')).status).toBe(204);
  });

  it('serves dev status and blocks path traversal', async () => {
    const st = await api('GET', '/api/dev/status', undefined, null);
    expect(st.status).toBe(200);
    expect(st.headers.get('content-type')).toContain('application/json');
    for (const p of ['/artifacts/../package.json', '/artifacts/%2e%2e/package.json', '/artifacts/..%2fpackage.json', '/dashboard/../package.json']) {
      const r = await rawGet(p);
      expect([400, 403, 404], p).toContain(r.status);
      expect(r.body, p).not.toContain('racing-parking-simulator');
    }
  });

  it('creates the expected tables and indexes', () => {
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    try {
      const names = (db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index')").all() as { name: string }[]).map((r) => r.name);
      for (const n of ['players', 'settings', 'levels', 'progress', 'level_runs', 'idx_progress_level', 'idx_progress_player_completed', 'idx_levels_type', 'idx_runs_player_level']) {
        expect(names).toContain(n);
      }
      expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBeGreaterThanOrEqual(1);
      const runs = db.prepare('SELECT COUNT(*) AS n, SUM(dev_assisted) AS dev FROM level_runs').get() as { n: number; dev: number };
      expect(runs.n).toBe(6);
      expect(runs.dev).toBe(1);
    } finally {
      db.close();
    }
  });

  it('persists data across a server restart', async () => {
    await stopServer(server);
    server = startServer();
    await waitForHealth();
    const list = await (await api('GET', '/api/progress')).json();
    expect(list.map((r: { levelId: number }) => r.levelId)).toEqual([2, 7]);
    expect(list[0]).toMatchObject({ bestScore: 1500, bestTime: 50, stars: 3, attempts: 4 });
    expect((await (await api('GET', '/api/settings')).json()).graphicsQuality).toBe('low');
    expect((await (await api('GET', '/api/levels', undefined, null)).json())).toHaveLength(10);
  }, 20_000);
});
