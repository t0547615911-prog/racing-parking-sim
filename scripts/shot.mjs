// PM milestone screenshot tool: node scripts/shot.mjs <url> <out.png> [waitMs] [w] [h]
import { chromium } from '@playwright/test';
const [url, out, waitMs = '1500', w = '1280', h = '720'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(+waitMs);
await page.screenshot({ path: out, fullPage: false });
console.log(JSON.stringify({ out, errors: errors.slice(0, 10) }));
await browser.close();
