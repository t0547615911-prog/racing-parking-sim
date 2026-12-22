# QA Report — Racing & Parking Simulator

Owner: Agent 7 (QA), results compiled by Agent 1 (PM) on 2026-12-22. **Status: 35/35 E2E tests and 34/34 unit tests pass on the current code** (details and caveats below).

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
| Main menu, title, no uncaught errors | startup.spec.ts | 1 | **PASS** |
| Canvas only created when a level starts; 10 level cards w/ data-type | startup.spec.ts | 1 | **PASS** |
| Backend `GET /api/health`, `GET /api/levels` | startup.spec.ts | 1 | **PASS** |
| W accelerates (hud-speed + snapshot > 10 km/h) | controls.spec.ts | 1 | **PASS** |
| S brakes, then reverses from standstill | controls.spec.ts | 1 | **PASS** |
| A/D steering sign + opposite yaw change | controls.spec.ts | 1 | **PASS** |
| Space handbrake | controls.spec.ts | 1 | **PASS** |
| R reset near start | controls.spec.ts | 1 | **PASS** |
| Esc pause / resume, timer frozen while paused | controls.spec.ts | 1 | **PASS** |
| Cockpit-only camera | controls.spec.ts | 1 | **PASS** |
| Race checkpoint HUD 0/n + real gate detection | race.spec.ts | 1 | **PASS** |
| Race win → completion-screen completed | race.spec.ts | 1 | **PASS** |
| Race time-out → failed | race.spec.ts | 1 | **PASS** (3.7 min, waits out the 90 s limit) |
| Parking L6: no false completion; auto-park → real hold detection | parking.spec.ts | 1 | **PASS** |
| Parking L9 (precision) same smoke | parking.spec.ts | 1 | **PASS** |
| Progress saved to API + shown after reload | persistence.spec.ts | 1 | **PASS** |
| Settings persisted (UI after reload + `GET /api/settings`) | persistence.spec.ts | 1 | **PASS** |
| Dev panel absent without `?dev=1` (and no `__RPS__`) | devtools.spec.ts | 1 | **PASS** |
| Dev panel coords/speed/fps populated | devtools.spec.ts | 1 | **PASS** |
| Physics-debug toggle | devtools.spec.ts | 1 | **PASS** |
| Next / prev level | devtools.spec.ts | 1 | **PASS** |
| Reset vehicle / reset level | devtools.spec.ts | 1 | **PASS** |
| Complete level (dev) | devtools.spec.ts | 1 | **PASS** |
| All 10 levels load + render, screenshot, FPS sample | levels.spec.ts | 10 | **PASS** |
| Prod bundle has no dev-tool strings | prod-build.spec.ts | 1 | **PASS** |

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

### Unit (Vitest) — 34/34 pass (`npx vitest run`, 0.9 s)
| Suite | Tests | Covers |
|---|---|---|
| tests/unit/api.test.ts | 12 | Spawns the real server with a temp SQLite DB. Covers health, 10 catalog levels, player auto-create, settings round-trip + validation, best-only progress merge, devAssisted not raising bests, 400s, path-traversal block, **persistence across a server restart**, index presence, cloud sync disabled without env |
| tests/unit/levels.test.ts | 13 | Validates all 10 levels (catalog match, drivable routes, start/bay/gate clearance, L5 harder than L1–4). Runtime: laps, parking hold, misaligned/moving car not completing, timeout and collision fails, forceComplete |
| tests/unit/vehicle.test.ts | 9 | Rapier vehicle: 0–100 km/h 5.9 s, top speed 178 km/h, reverse 24.8 km/h, braking, coasting, steering sign, no rollover in a 130 km/h hard turn + handbrake |

### E2E (Playwright, headless Chromium + SwiftShader) — 35/35 pass
- **Run 1** (full suite, 16.9 min): 32 passed, 3 failed.
  1. *Esc pause*: the UI ignored Esc while the "GO!" overlay was still mounted, even though the level was already running. **Fixed** in `ui/App.tsx`: pausing is blocked only before GO.
  2. *No `__RPS__` without `?dev=1`*: the engine exposed the test hook whenever dev tools were compiled in. **Fixed**: only the UI sets `window.__RPS__`, only while dev mode is active, and removes it on deactivate.
  3. *Physics-debug toggle*: the test ran while Vite hot-reloaded the fixes above, and its dev-controls reference went stale. No product change was needed.
- **Run 2** (`--last-failed`, on the fixed code): 3/3 passed.
- Caveat: the 9 tests that ran before the fixes (controls 1–7, devtools 8–9) were not re-run end to end after them. The fixes only touched pause gating and the dev test hook.
- Merged results: `artifacts/test-results.json` (raw runs: `test-results-run1.json`, `test-results-rerun.json`); HTML: `artifacts/playwright-report/`.

### Evidence (artifacts/screenshots/)
`level-01…10-*.png` (every level rendered from the cockpit), `levels-contact-sheet.png`, `controls-*.png`, `race-after-checkpoint-0.png`, `race-completed.png`, `parking-06/09-aligned|completed.png`, `persistence-*.png`, `devtools-panel.png`, `devtools-physics-debug.png`, `m3-*.png`, `final-prod-main-menu.png`, `m2-dashboard.png`.

### Performance (measured, not claimed)
| Level | Draw calls | Triangles | Dynamic/kinematic bodies |
|---|---|---|---|
| 1 | 104 | 14,920 | 2 |
| 2 | 104 | 13,422 | 2 |
| 3 | 151 | 42,838 | 2 |
| 4 | 122 | 14,598 | 14 |
| 5 | 156 | 20,422 | 5 |
| 6 | 68 | 54,322 | 2 |
| 7 | 63 | 13,080 | 2 |
| 8 | 53 | 26,956 | 2 |
| 9 | 62 | 45,402 | 2 |
| 10 | 61 | 10,928 | 15 |

- **Measured frame rate in this sandbox: 0–2 fps.** The sandbox has no GPU (SwiftShader software WebGL on 2 vCPUs), so this number says nothing about real hardware. **60 fps on desktop GPUs was NOT measured** and is not claimed. The scene budgets above (≤156 draw calls, ≤55k triangles, ≤6 dynamic lights) are modest for a GPU, but that still has to be confirmed on real hardware.
- **Engine fix found by this measurement:** physics catch-up was capped at 5 substeps per frame, so a slow renderer made the game run in slow motion (about 0.1× real time). The cap is now 30 substeps / 0.5 s per frame. The in-game FPS counter now counts real frames; it previously reported about 21 fps when the true rate was about 2.
- Production bundle: 5.3 MB JS (1.9 MB gzip), mostly the Rapier WASM inlined in the JS bundle, plus three.js.

## Known limitations
- Only Chromium was tested. Firefox and WebKit browsers are not installed in the sandbox.
- No GPU was available, so performance and visual smoothness on real hardware are unverified (see above).
- Driving feel was tuned numerically (unit tests) plus short automated drives. No human playtest yet. In particular the L5 time limit (155 s over ~2.9 km) may be too tight, and L10 fails on the first contact, including touching a cone.
- The cockpit is procedural geometry: functional, but not photo-real. The only photo asset is a CC0 asphalt texture (Poly Haven).
- One unused private engine method (`makeDevControls`) remains in the production bundle as unreachable code. The dev panel, `window.__RPS__` and `game.dev` are absent (grep-verified).
- Optional Supabase mirror: implemented and tested only with sync disabled and against a dead endpoint. It has not been run against the real project, because no key was provided.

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
