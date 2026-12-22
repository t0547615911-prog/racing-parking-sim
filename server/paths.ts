import path from 'node:path';

/** Repository root (server/ lives one level below it). */
export const ROOT_DIR = path.resolve(import.meta.dirname, '..');

export const CATALOG_PATH = path.join(ROOT_DIR, 'shared', 'levelCatalog.json');
export const DASHBOARD_DIR = path.join(ROOT_DIR, 'dashboard');
export const ARTIFACTS_DIR = path.join(ROOT_DIR, 'artifacts');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');

export function defaultDbPath(): string {
  return process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'rps.sqlite');
}
