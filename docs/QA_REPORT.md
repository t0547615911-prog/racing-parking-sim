# QA Report — Racing & Parking Simulator

Owner: Agent 7 (QA). Status: **suite prepared, app specs not yet run** (app not integrated at time of writing).

## How to run

```bash
cd /workspace/racing-parking-sim
# harness only (no app needed)
E2E_NO_SERVER=1 npx playwright test tests/e2e/webgl-sanity.spec.ts
# full suite — Playwright starts `npm run dev` (API :3001 + Vite :5173) or reuses a running one
npx playwright test
# a single area
npx playwright test tests/e2e/controls.spec.ts      # or: npx playwright test -g @parking
# prod-bundle check (dev tools stripped)
npm run build && E2E_NO_SERVER=1 npx playwright test tests/e2e/prod-build.spec.ts
```

Env: `E2E_BASE_URL` (default `http://127.0.0.1:5173`), `E2E_NO_SERVER=1` (don't start the dev server), `E2E_SLOW=1` (opt-in long race time-out test).
Outputs: `artifacts/test-results.json`, `artifacts/playwright-report/` (HTML), `artifacts/test-results/` (failure screenshots), `artifacts/screenshots/` (named screenshots).

## Test matrix

| Feature | Spec | Tests | Status |
|---|---|---|---|
| Harness: WebGL2 in headless Chromium (SwiftShader) | webgl-sanity.spec.ts | 1 | **PASS** |
| Main menu, title, no uncaught errors | startup.spec.ts | 1 | not yet run |
| Canvas only created when a level starts; 10 level cards w/ data-type | startup.spec.ts | 1 | not yet run |
| Backend `GET /api/health`, `GET /api/levels` | startup.spec.ts | 1 | not yet run |
| W accelerates (hud-speed + snapshot > 10 km/h) | controls.spec.ts | 1 | not yet run |
| S brakes, then reverses from standstill | controls.spec.ts | 1 | not yet run |
| A/D steering sign + opposite yaw change | controls.spec.ts | 1 | not yet run |
| Space handbrake | controls.spec.ts | 1 | not yet run |
| R reset near start | controls.spec.ts | 1 | not yet run |
| Esc pause / resume, timer frozen while paused | controls.spec.ts | 1 | not yet run |
| Cockpit-only camera | controls.spec.ts | 1 | not yet run |
| Race checkpoint HUD 0/n + real gate detection | race.spec.ts | 1 | not yet run |
| Race win → completion-screen completed | race.spec.ts | 1 | not yet run |
| Race time-out → failed | race.spec.ts | 1 | not yet run (skips unless limit ≤ 100 s or E2E_SLOW=1) |
| Parking L6: no false completion; auto-park → real hold detection | parking.spec.ts | 1 | not yet run |
| Parking L9 (precision) same smoke | parking.spec.ts | 1 | not yet run |
| Progress saved to API + shown after reload | persistence.spec.ts | 1 | not yet run |
| Settings persisted (UI after reload + `GET /api/settings`) | persistence.spec.ts | 1 | not yet run |
| Dev panel absent without `?dev=1` (and no `__RPS__`) | devtools.spec.ts | 1 | not yet run |
| Dev panel coords/speed/fps populated | devtools.spec.ts | 1 | not yet run |
| Physics-debug toggle | devtools.spec.ts | 1 | not yet run |
| Next / prev level | devtools.spec.ts | 1 | not yet run |
| Reset vehicle / reset level | devtools.spec.ts | 1 | not yet run |
| Complete level (dev) | devtools.spec.ts | 1 | not yet run |
| All 10 levels load + render, screenshot, FPS sample | levels.spec.ts | 10 | not yet run |
| Prod bundle has no dev-tool strings | prod-build.spec.ts | 1 | skipped (no dist/) |

Total: 35 tests in 9 files (`npx playwright test --list`).

### Cockpit-only check (how it is verified)
1. Exactly one `<canvas>` on the page, inside `game-root` (no picture-in-picture / chase view).
2. No element with a `data-testid` containing "camera" and no button named camera / third person / chase / change view.
3. Pressing C and V (common camera keys) adds no canvas and throws no errors.
4. Screenshots `controls-cockpit-view-before-c.png` / `-after-c.png` for manual visual confirmation of the interior view.

### Real-detection proofs
- Race: `dev-teleport-cp-0` only places the car *before* gate 0; the test holds W until `objective.checkpointIndex ≥ 1` is reported by the runtime.
- Parking: the car sits at the start for 3 s (must stay `running`, `inSpot=false`); after `dev-auto-park` the test requires `parking.inSpot && aligned` and completion only after the hold timer (wall-clock ≥ ~0.8 s; soft assertion).

## Results
_(to be filled after the run)_

## Environment
- Headless Chromium: chrome-headless-shell 161.0.8219.4 (Playwright 1.66.1), `PLAYWRIGHT_BROWSERS_PATH=/opt/islo/ms-playwright`.
- WebGL: software rendering via SwiftShader — flags `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --enable-webgl`.
  Sanity result: WebGL 2.0 (OpenGL ES 3.0 Chromium), renderer `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`, MAX_TEXTURE_SIZE 8192, clear+readPixels correct.
- Sandbox: 2 vCPU, ~1.9 GB RAM, no GPU. Tests run with 1 worker, 0 retries, 120 s per-test timeout, 15 s expect timeout, 1280×720.
- **FPS numbers recorded by levels.spec.ts are software-rendered and NOT representative of GPU hardware.**

## Browser compatibility plan
- Chromium: tested (the only browser installed).
- Firefox / WebKit: not installed in the sandbox (installing is out of scope — no `npm install` / browser downloads). Limitation: not tested. To add later: `npx playwright install firefox webkit` and add projects to `playwright.config.ts`; WebKit WebGL2 + Rapier WASM is the main risk area.
- Engine requirements to check manually on real hardware: WebGL2, WASM, Pointer/keyboard events, Web Audio (sound toggle).

## Known ambiguities / assumptions
- No test id exposes the current level id/name in game; dev next/prev tests compare a signature (`[data-level-id]` if present, else hud-objective text + checkpoint count + laps + race/parking).
- `hud-parking` content format is unspecified; tests assert via `snapshot.objective.parking` and only soft-check that the HUD text changes.
- Assumes `?dev=1` unlocks all levels in Level Select (levels.spec, parking L9, devtools).
- `select-quality` assumed to be a native `<select>` with values `low|medium|high`; `toggle-sound` checked only if it is a checkbox.
- `holdSeconds` isn't in the snapshot; taken from catalog text ("hold for N seconds"), default 3.
- Keyboard input sent as `KeyW`/`KeyA`/`KeyS`/`KeyD`/`Space`/`KeyR`/`Escape` (event.key = lowercase letter, event.code = KeyX), after blurring the focused element.
