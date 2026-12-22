#!/usr/bin/env node
// Production deployment to Vercel. This is the standing order in AGENTS.md §1.
//
//   npm run deploy:vercel [-- --skip-checks] [-- --no-temporary]
//
// Env: VERCEL_TOKEN (production deploys), VERCEL_SCOPE (team), VERCEL_PROJECT (default racing-parking-simulator)
//
// Steps: checks, then prod-bundle guard, then deploy dist/ (static), then live check, then record in
// dashboard/status.json + docs/DEPLOYMENTS.md. Exits non-zero on failure, and records the failure as well.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const statusFile = path.join(root, 'dashboard/status.json');
const historyFile = path.join(root, 'docs/DEPLOYMENTS.md');
const args = new Set(process.argv.slice(2));
const project = process.env.VERCEL_PROJECT || 'racing-parking-simulator';
const token = process.env.VERCEL_TOKEN || '';
const checks = [];

const log = (m) => console.log(`\x1b[36m[deploy:vercel]\x1b[0m ${m}`);
const sh = (cmd, cmdArgs, opts = {}) =>
  spawnSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8', env, stdio: opts.capture ? 'pipe' : 'inherit', ...opts });

// The Vercel CLI needs a writable data/config dir. Some sandboxes ship a root-owned ~/.local/share.
const env = { ...process.env };
const writable = (p) => { try { fs.mkdirSync(p, { recursive: true }); fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } };
if (!env.XDG_DATA_HOME && !writable(path.join(os.homedir(), '.local/share/com.vercel.cli'))) {
  env.XDG_DATA_HOME = path.join(os.tmpdir(), 'vercel-data');
  env.XDG_CONFIG_HOME ??= path.join(os.tmpdir(), 'vercel-config');
}

function commit() {
  const r = sh('git', ['rev-parse', '--short', 'HEAD'], { capture: true });
  const dirty = sh('git', ['status', '--porcelain'], { capture: true }).stdout?.trim();
  return r.status === 0 ? r.stdout.trim() + (dirty ? '+dirty' : '') : 'unknown';
}

function record(deployment, reportSummary) {
  const s = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  const now = new Date().toISOString();
  s.deployment = { ...deployment, at: now };
  s.tasks ??= [];
  let t = s.tasks.find((x) => x.id === 'vercel-deploy');
  if (!t) { t = { id: 'vercel-deploy', title: 'Production deployment on Vercel (AGENTS.md §1)', owner: 'pm', priority: 'P0' }; s.tasks.push(t); }
  t.status = deployment.status === 'live' ? 'done' : 'failed';
  t.evidence = deployment.status === 'live' ? `${deployment.url} (${deployment.mode}, ${deployment.commit})` : deployment.error;
  t.updatedAt = now;
  s.reports ??= [];
  s.reports.unshift({ at: now, milestone: s.currentMilestone, summary: reportSummary,
    next: deployment.status === 'live'
      ? (deployment.claimUrl ? 'Owner: claim the temporary deployment (link in .vercel/claim-url.txt, printed by the script)' : 'Redeploy after the next merged change.')
      : 'Fix the failure above and rerun npm run deploy:vercel.' });
  s.updatedAt = now;
  fs.writeFileSync(statusFile, JSON.stringify(s, null, 2));

  if (!fs.existsSync(historyFile)) fs.writeFileSync(historyFile, '# Deployment history\n\nWritten by `npm run deploy:vercel`. Newest last.\n\n| When (UTC) | Status | Mode | URL | Commit | Checks |\n|---|---|---|---|---|---|\n');
  fs.appendFileSync(historyFile, `| ${now} | ${deployment.status} | ${deployment.mode ?? '-'} | ${deployment.url ?? '-'} | ${deployment.commit} | ${deployment.checks.join(', ') || '-'} |\n`);
}

function fail(msg, extra = {}) {
  console.error(`\x1b[31m[deploy:vercel] FAILED: ${msg}\x1b[0m`);
  record({ provider: 'vercel', status: 'failed', error: msg, commit: commit(), checks, ...extra }, `Vercel deployment FAILED: ${msg}`);
  process.exit(1);
}

// 1. Checks
if (args.has('--skip-checks')) {
  log('WARNING: --skip-checks; only building');
  if (sh('npx', ['vite', 'build']).status !== 0) fail('vite build failed');
  checks.push('build(skip-checks)');
} else {
  for (const [name, script] of [['typecheck', 'typecheck'], ['unit', 'test:unit'], ['build', 'build']]) {
    log(`check: npm run ${script}`);
    if (sh('npm', ['run', script]).status !== 0) fail(`npm run ${script} failed`);
    checks.push(`${name}:ok`);
  }
}

// 2. Prod-bundle guard
if (!fs.existsSync(path.join(dist, 'index.html'))) fail('dist/index.html missing after build');
if (!fs.existsSync(path.join(dist, 'vercel.json'))) fail('dist/vercel.json missing (it should come from client/public/vercel.json)');
const assetsDir = path.join(dist, 'assets');
const leaked = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js') && fs.readFileSync(path.join(assetsDir, f), 'utf8').includes('__RPS__'));
if (leaked.length) fail(`developer hooks (__RPS__) found in production bundle: ${leaked.join(', ')}`);
checks.push('prod-guard:ok');

// 3. Deploy
const vercelBin = sh('vercel', ['--version'], { capture: true }).status === 0 ? ['vercel'] : ['npx', '--yes', 'vercel@latest'];
const vc = (a, capture = true) => sh(vercelBin[0], [...vercelBin.slice(1), ...a, ...(token ? ['--token', token] : [])], { capture });
const authed = Boolean(token) || vc(['whoami']).status === 0;
let mode;
let deployArgs;
if (authed) {
  mode = 'production';
  deployArgs = ['deploy', dist, '--prod', '--yes', '--project', project, '--create-if-missing', '--json'];
  if (process.env.VERCEL_SCOPE) deployArgs.push('--scope', process.env.VERCEL_SCOPE);
} else if (args.has('--no-temporary')) {
  fail('not authenticated with Vercel (set VERCEL_TOKEN) and --no-temporary was given');
} else {
  mode = 'temporary';
  log('No VERCEL_TOKEN / login, so creating a TEMPORARY deployment with a claim link (see AGENTS.md §1).');
  deployArgs = ['deploy', dist, '--temporary', '--json'];
}
log(`deploying dist/ (${mode})…`);
const out = vc(deployArgs);
const text = `${out.stdout ?? ''}\n${out.stderr ?? ''}`;
if (out.status !== 0) fail(`vercel deploy exited ${out.status}: ${text.trim().split('\n').slice(-5).join(' | ').replaceAll(token || '\0', '***')}`, { mode });

let url;
let claimUrl;
try {
  const j = JSON.parse(out.stdout.slice(out.stdout.indexOf('{')));
  const find = (o, re) => { for (const v of Object.values(o ?? {})) { if (typeof v === 'string' && re.test(v)) return v; if (v && typeof v === 'object') { const r = find(v, re); if (r) return r; } } };
  url = j.deployment?.url ?? j.url ?? find(j, /\.vercel\.app/);
  claimUrl = j.claimUrl ?? j.claim?.url ?? find(j, /claim/i);
} catch { /* fall back to regex */ }
url ??= text.match(/https:\/\/[a-z0-9.-]+\.vercel\.app/i)?.[0];
claimUrl ??= text.match(/https:\/\/vercel\.com\/\S*claim\S*/i)?.[0];
if (url && !url.startsWith('http')) url = `https://${url}`;
if (!url) fail(`could not find a deployment URL in the Vercel output: ${text.slice(0, 400)}`, { mode });

// 4. Live check
log(`verifying ${url} …`);
let ok = false;
let lastErr = '';
for (let i = 0; i < 12 && !ok; i++) {
  try {
    const res = await fetch(url, { redirect: 'follow' });
    const html = await res.text();
    const js = html.match(/\/assets\/[^"']+\.js/)?.[0];
    if (res.status === 200 && html.includes('id="root"') && js) {
      const jsRes = await fetch(new URL(js, url));
      ok = jsRes.status === 200;
      lastErr = ok ? '' : `bundle ${js} -> ${jsRes.status}`;
    } else lastErr = `GET / -> ${res.status}`;
  } catch (e) { lastErr = String(e?.message ?? e); }
  if (!ok) await new Promise((r) => setTimeout(r, 5000));
}
if (!ok) fail(`deployment is not serving the app: ${lastErr}`, { mode, url, claimUrl });
checks.push('live:200');

// 5. Record and notify
// The claim URL is a capability link: never write it to tracked files (the repo is public).
if (claimUrl) { fs.mkdirSync(path.join(root, '.vercel'), { recursive: true }); fs.writeFileSync(path.join(root, '.vercel/claim-url.txt'), claimUrl + '\n'); }
const deployment = { provider: 'vercel', status: 'live', mode, url, claimUrl: claimUrl ? 'see .vercel/claim-url.txt (untracked)' : null, project: mode === 'production' ? project : null, commit: commit(), checks,
  notes: 'Static game on Vercel; /api not deployed, so the client runs in offline mode (localStorage).' };
record(deployment, `LIVE ON VERCEL (${mode}): ${url}. Commit ${deployment.commit}. Checks: ${checks.join(', ')}.`);
log(`\x1b[32mLIVE\x1b[0m ${url}`);
if (claimUrl) log(`claim into your Vercel account: ${claimUrl}`);
log('status.json + docs/DEPLOYMENTS.md updated. Orchestrators: notify active agents (AGENTS.md §1).');
console.log(JSON.stringify(deployment));
process.exit(0); // undici keep-alive sockets would otherwise hold the process open
