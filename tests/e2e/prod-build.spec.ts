/** @prod-build — dev tools must be dead-code-eliminated from the production bundle (run `npm run build` first). */
import { test, expect, ROOT } from './helpers';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.join(ROOT, 'dist');
const FORBIDDEN = ['dev-complete-level', 'DEVELOPER MODE', 'dev-auto-park', 'dev-win-race', 'dev-teleport-cp'];

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(m?js|html)$/.test(e.name) ? [p] : [];
  });
}

test('@prod-build production bundle contains no developer tools', async () => {
  test.skip(!fs.existsSync(DIST), 'dist/ not found — run `npm run build` first (without VITE_DEV_TOOLS=true)');
  const files = walk(DIST);
  expect(files.length, 'dist/ should contain built JS/HTML').toBeGreaterThan(0);
  const hits: string[] = [];
  for (const f of files) {
    const txt = fs.readFileSync(f, 'utf8');
    for (const needle of FORBIDDEN) if (txt.includes(needle)) hits.push(`${path.relative(ROOT, f)}: "${needle}"`);
  }
  // informational only: the test hook global
  const rpsFiles = files.filter((f) => fs.readFileSync(f, 'utf8').includes('__RPS__'));
  test.info().annotations.push({ type: '__RPS__ in dist', description: rpsFiles.length ? rpsFiles.map((f) => path.relative(ROOT, f)).join(', ') : 'absent' });
  expect(hits, `dev-tool strings found in production bundle:\n${hits.join('\n')}`).toEqual([]);
});
