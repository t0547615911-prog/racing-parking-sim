// PM tool: maintains dashboard/status.json with REAL task/test/build state.
// Usage:
//   node scripts/status.mjs task <id> <todo|in_progress|done|failed> [evidence]
//   node scripts/status.mjs agent <id> <idle|running|done|failed> [current task]
//   node scripts/status.mjs milestone <n>
//   node scripts/status.mjs build <passing|failing|unknown> [detail]
//   node scripts/status.mjs tests          (reads artifacts/unit-results.json + artifacts/test-results.json)
//   node scripts/status.mjs screens        (indexes artifacts/screenshots/*.png)
//   node scripts/status.mjs report "<summary>" "<next priorities>"
//   node scripts/status.mjs demo "<url>" "<instructions>"
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const file = path.join(root, 'dashboard/status.json');
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const now = new Date().toISOString();
const [cmd, a, b, c] = process.argv.slice(2);
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); } catch { return null; } };
switch (cmd) {
  case 'task': { const t = s.tasks.find((t) => t.id === a); if (!t) throw new Error('no task ' + a); t.status = b; if (c) t.evidence = c; t.updatedAt = now; break; }
  case 'agent': { const g = s.agents.find((g) => g.id === a); if (!g) throw new Error('no agent ' + a); g.status = b; if (c !== undefined) g.currentTask = c; g.updatedAt = now; break; }
  case 'milestone': { s.currentMilestone = Number(a); s.milestones.forEach((m) => { m.status = m.id < s.currentMilestone ? 'done' : m.id === s.currentMilestone ? 'in_progress' : 'todo'; }); break; }
  case 'build': s.build = { status: a, detail: b || '', at: now }; break;
  case 'tests': {
    const u = readJson('artifacts/unit-results.json');
    if (u) s.tests.unit = { passed: u.numPassedTests, failed: u.numFailedTests, total: u.numTotalTests,
      suites: (u.testResults || []).map((r) => ({ name: path.relative(root, r.name), status: r.status, tests: (r.assertionResults || []).length })), at: now };
    const e = readJson('artifacts/test-results.json');
    if (e) {
      const specs = [];
      const walk = (suite, file) => { for (const sp of suite.specs || []) for (const t of sp.tests || []) { const r = t.results?.[t.results.length - 1]; specs.push({ file: suite.file || file, title: sp.title, status: t.status === 'expected' ? 'passed' : t.status === 'skipped' ? 'skipped' : 'failed', ms: r?.duration ?? 0, error: r?.error?.message?.slice(0, 300) }); } for (const ch of suite.suites || []) walk(ch, suite.file || file); };
      for (const su of e.suites || []) walk(su, su.file);
      s.tests.e2e = { passed: specs.filter((x) => x.status === 'passed').length, failed: specs.filter((x) => x.status === 'failed').length, skipped: specs.filter((x) => x.status === 'skipped').length, total: specs.length, specs, at: now };
    }
    break;
  }
  case 'screens': {
    const dir = path.join(root, 'artifacts/screenshots');
    s.screenshots = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort().map((f) => ({ file: 'artifacts/screenshots/' + f, caption: f.replace(/\.png$/i, '').replace(/[-_]/g, ' '), mtime: fs.statSync(path.join(dir, f)).mtime.toISOString() })) : [];
    break;
  }
  case 'report': s.reports.unshift({ at: now, milestone: s.currentMilestone, summary: a, next: b || '' }); break;
  case 'demo': s.demo = { url: a, instructions: b || '' }; break;
  default: throw new Error('unknown command ' + cmd);
}
s.updatedAt = now;
fs.writeFileSync(file, JSON.stringify(s, null, 2));
const done = s.tasks.filter((t) => t.status === 'done').length;
console.log(`status.json updated (${cmd}); tasks done ${done}/${s.tasks.length}`);
