// Starts the API server (:3001) and Vite (:5173) together. Ctrl+C stops both.
import { spawn } from 'node:child_process';
const procs = [
  ['api ', 'node', ['server/index.ts']],
  ['vite', 'npx', ['vite', '--strictPort']],
].map(([tag, cmd, args]) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const out = (d) => String(d).split('\n').filter(Boolean).forEach((l) => console.log(`[${tag}] ${l}`));
  p.stdout.on('data', out);
  p.stderr.on('data', out);
  p.on('exit', (code) => { console.log(`[${tag}] exited ${code}`); shutdown(code ?? 1); });
  return p;
});
let down = false;
function shutdown(code = 0) {
  if (down) return; down = true;
  for (const p of procs) { try { p.kill('SIGTERM'); } catch {} }
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
