> **🛑 Agents: read [AGENTS.md](AGENTS.md) before doing anything else.** It holds the standing order to keep this project live on Vercel (`npm run deploy:vercel`).

# Racing & Parking Simulator

A browser-based 3D racing and parking game with a **first-person cockpit view only** (windshield, steering wheel, live dashboard gauges). It has ten levels: five races and five parking challenges. Physics are realistic-arcade (Rapier ray-cast vehicle), progress is saved in SQLite, and there is a protected developer mode.

Stack: Vite · React 19 · TypeScript · Three.js r188 · Rapier (`@dimforge/rapier3d-compat`) · Node 26 (`node:http` + built-in `node:sqlite`) · Vitest · Playwright.

## Run it

```bash
npm install
npm run dev            # API on :3001 + Vite on :5173  →  http://localhost:5173
                       # developer mode: http://localhost:5173/?dev=1  (or Ctrl+Shift+D)
                       # slow machine / no GPU: add ?quality=low
```

Production:

```bash
npm run build          # typecheck + bundle to dist/ (developer tools stripped)
npm start              # serves dist/ + API on http://localhost:3001
```

Project monitoring dashboard: `http://localhost:3001/dashboard` (also proxied at `:5173/dashboard` in dev).

## Controls

| Key | Action |
|---|---|
| W / ↑ | Accelerate |
| S / ↓ | Brake, then reverse when stopped |
| A / ← · D / → | Steer (eased, self-centring, speed-sensitive — full lock is always safe) |
| Space | Handbrake |
| R | Reset vehicle (last checkpoint / start) |
| Esc | Pause |

Driving is assisted by default: pedals ramp smoothly, steering lock is limited to what the tyres can hold,
and a stability assist stops slides and spins (pull the handbrake to slide on purpose).
A standard gamepad also works: left stick / d-pad steer, RT or A accelerate, LT or X brake/reverse,
B handbrake, Y reset, Start pause.

## Levels

| # | Level | Type | Difficulty | Objective |
|---|---|---|---|---|
| 1 | Beginner City Race | race | easy | 8 gates, 1 lap, 90 s |
| 2 | Urban Speed Challenge | race | medium | 2 laps downtown, 130 s |
| 3 | Sharp Corner Challenge | race | medium | 11 hairpin gates, guard rails, 85 s |
| 4 | Traffic and Obstacle Race | race | hard | moving traffic + obstacles, ≤5 collisions, 80 s |
| 5 | Championship Challenge | race | **extreme** | 3 laps × 19 gates at night, 8 m gates, 155 s, ≤3 collisions |
| 6 | Basic Straight Parking | parking | easy | wide bay, either heading, hold 2 s |
| 7 | Parallel Parking | parking | medium | 7.5 m gap at the curb, hold 2 s |
| 8 | Underground Parking Garage | parking | medium | indoor garage, pillars, far bay |
| 9 | Precision Parking Challenge | parking | hard | reverse in, ±0.35 m / ±5.7°, ≤2 collisions |
| 10 | Ultimate Parking Challenge | parking | **extreme** | rooftop cone slalom + moving carts, ±0.3 m / ±4.6°, zero collisions, 75 s |

Progression: races 1→5 and parking 6→10 unlock sequentially. Scores use a base value, a time bonus, collision penalties and a parking-precision bonus, and award 0–3 stars.

## Developer mode

It is compiled in only for the dev server or builds with `VITE_DEV_TOOLS=true`. In a normal production build `DEV_TOOLS_AVAILABLE` is the constant `false`, and the dev panel, `window.__RPS__` and the engine dev hooks are dead-code-eliminated. Activate it with `?dev=1` or Ctrl+Shift+D. Features:
- instant complete, auto-win race and auto-park (real parking detection then completes it)
- teleport to any checkpoint, reset vehicle or level, previous/next level
- Rapier physics debug lines, plus live coordinates, speed, yaw, FPS, draw calls, triangles and bodies/colliders

## Persistence

SQLite (`data/rps.sqlite`, WAL) has these tables:
- `players`, `settings` and `levels` (seeded from `shared/levelCatalog.json`)
- `progress` (best score, best time, stars, attempts)
- `level_runs` (attempt history), with indexes on the level/player/type lookups

There is no auth: the client generates a local player ID and sends it as `X-Player-Id`. When the server is unreachable the client falls back to `localStorage` and queues results until it reconnects. API spec: `docs/ARCHITECTURE.md`.

**Optional Supabase mirror:** you can mirror progress and settings to Supabase. It stays off until `SUPABASE_URL` and a key are set; see `server/README.md` and `server/supabase/migration.sql`. SQLite remains the source of truth.

## Tests

```bash
npm run test:unit                       # Vitest: API (spawns real server + temp DB), levels/runtime, vehicle physics
npx playwright test                     # E2E in headless Chromium (starts servers itself)
E2E_NO_SERVER=1 npx playwright test     # against already-running servers
```

Reports: `artifacts/unit-results.json`, `artifacts/test-results.json`, `artifacts/playwright-report/`, screenshots in `artifacts/screenshots/`. QA report: `docs/QA_REPORT.md`.

## Layout

```
client/src/game/types.ts, contracts.ts   shared contracts
client/src/game/engine/                  Game loop, Vehicle (Rapier), Input, CameraRig, Audio
client/src/game/environment/             procedural world builder, themes, cockpit model, textures
client/src/game/levels/                  10 level definitions, builders, LevelRuntime (checkpoints/parking/scoring)
client/src/ui/                           React screens, HUD, DevPanel
client/src/api/                          API client with offline fallback
server/                                  node:http + node:sqlite API, static hosting, optional Supabase mirror
dashboard/                               development monitoring dashboard (status.json is real task/test state)
tests/unit, tests/e2e                    Vitest + Playwright
docs/                                    ARCHITECTURE, ASSETS (licences), QA_REPORT
```
