import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

export function mimeFor(file: string): string {
  return MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Resolve `rel` (already URL-decoded) inside `baseDir`. Returns null if the
 * result would escape `baseDir` (via `..`, absolute paths, NUL bytes or symlinks).
 */
export function safeResolve(baseDir: string, rel: string): string | null {
  if (rel.includes('\0')) return null;
  const base = path.resolve(baseDir);
  const target = path.resolve(base, '.' + path.sep + rel.replace(/\\/g, '/'));
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  // Symlink guard: the real path must also be inside the real base.
  try {
    const realBase = fs.realpathSync(base);
    const realTarget = fs.realpathSync(target);
    if (realTarget !== realBase && !realTarget.startsWith(realBase + path.sep)) return null;
  } catch {
    // Target doesn't exist yet: lexical check above is sufficient; caller will 404.
  }
  return target;
}

/** Returns the file's stats if `file` is a regular, readable file. */
export function statFile(file: string): fs.Stats | null {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

export function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: string,
  st: fs.Stats,
  cacheControl = 'no-cache',
): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', mimeFor(file));
  res.setHeader('Content-Length', st.size);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Last-Modified', st.mtime.toUTCString());
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500;
    res.destroy();
  });
  stream.pipe(res);
}
