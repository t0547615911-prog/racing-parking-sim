# Racing & Parking Simulator — Architecture & Ownership

Project root: `/workspace/racing-parking-sim` (single npm package, no workspaces).

## Stack
- Client: Vite + React 19 + TypeScript + Three.js r188 + Rapier (`@dimforge/rapier3d-compat`, WASM embedded; call `await RAPIER.init()` once).
- Server: Node 26 running TypeScript directly (`node server/index.ts`, native type stripping — use `import type`, explicit `.ts` extensions in relative imports, NO enums / parameter properties / namespaces), `node:http` + built-in `node:sqlite` (`DatabaseSync`). No Express, no native addons.
- Tests: Vitest (unit, `tests/unit/**/*.test.ts`), Playwright (e2e, `tests/e2e/**/*.spec.ts`).
- Dev: `npm run dev` → server on :3001 + Vite on :5173 (Vite proxies `/api`, `/dashboard`, `/artifacts` to :3001).
- Prod: `npm run build` → `dist/`; `npm start` → server on :3001 serves `dist/` + API.

## Contracts (PM-owned, read-only for agents)
- `client/src/game/types.ts` — data types (LevelDefinition, VehicleState, ObjectiveSnapshot, GameController, persistence types).
- `client/src/game/contracts.ts` — module signatures (buildWorld, createCockpit, LevelRuntime).
- `shared/levelCatalog.json` — level IDs 1..10 (1–5 race, 6–10 parking).
- `client/src/devtools/flags.ts` — dev-mode gate (`DEV_TOOLS_AVAILABLE`, `devModeRequestedByUrl()`).

## File ownership (only the owner edits these)
| Agent | Owns |
|---|---|
| PM / Architect | `types.ts`, `contracts.ts`, `shared/`, `client/src/main.tsx`, `client/src/devtools/`, `vite.config.ts`, `tsconfig*.json`, `package.json`, `scripts/`, `dashboard/`, `docs/` |
| 2 Engine | `client/src/game/engine/**` (Game.ts, Vehicle.ts, Input.ts, CameraRig.ts, Audio.ts …) |
| 3 Environment & Assets | `client/src/game/environment/**` (buildWorld.ts, cockpit.ts, materials, props, sky), `docs/ASSETS.md`, `client/public/assets/**` |
| 4 Level Designer | `client/src/game/levels/**` (levels.ts, LevelRuntime.ts, scoring), `tests/unit/levels*.test.ts` |
| 5 UI/UX | `client/src/ui/**` (App.tsx, styles.css, screens, HUD, DevPanel) |
| 6 Backend | `server/**`, `client/src/api/**`, `tests/unit/api*.test.ts` |
| 7 QA | `playwright.config.ts`, `tests/e2e/**`, `docs/QA_REPORT.md`, `artifacts/screenshots/**` |

## Persistence API (server, JSON, all under `/api`)
Client identifies itself with header `X-Player-Id` (UUID generated client-side, stored in localStorage key `rps.playerId`).
- `GET /api/health` → `{ ok: true, db: "sqlite", time }`
- `GET /api/player` → `PlayerInfo` (creates the player row if missing)
- `GET /api/levels` → `LevelCatalogEntry[]`
- `GET /api/progress` → `ProgressRecord[]` (only rows that exist)
- `POST /api/progress` body `LevelResult` → updated `ProgressRecord` (keeps best score / best time; increments attempts; ignores best-score update when `devAssisted` but still marks completion)
- `GET /api/settings` → `PlayerSettings`; `PUT /api/settings` body `PlayerSettings` → `PlayerSettings`
- `GET /api/dev/status` → contents of `dashboard/status.json` (project monitoring)
- `GET /dashboard` → `dashboard/index.html`; `GET /artifacts/*` → files under `artifacts/`

Client module `client/src/api/client.ts` exports:
```ts
export const api: {
  getPlayer(): Promise<PlayerInfo>;
  getLevels(): Promise<LevelCatalogEntry[]>;
  getProgress(): Promise<ProgressRecord[]>;
  submitResult(r: LevelResult): Promise<ProgressRecord | null>;
  getSettings(): Promise<PlayerSettings>;
  saveSettings(s: PlayerSettings): Promise<PlayerSettings>;
  isOnline(): boolean; // false if last request failed (falls back to localStorage)
};
```
All functions must never throw to the UI: on network failure they fall back to localStorage (`rps.progress`, `rps.settings`).

## Controls
W/↑ accelerate · S/↓ brake → reverse when stopped · A/← D/→ steer (smooth, progressive, speed-sensitive) · Space handbrake · R reset vehicle · Esc pause · C toggle look-back? (NO — cockpit only; no third-person camera anywhere).

## Dev mode
Available only when `DEV_TOOLS_AVAILABLE`; activated by `?dev=1` or Ctrl+Shift+D. When active the Game is constructed with `devMode: true`, `game.dev` is non-null, the DevPanel is shown, and `window.__RPS__ = { game, getSnapshot }` is exposed for tests.

## Stable test IDs (`data-testid`) — UI must render these; QA tests use them
Main menu: `main-menu`, `btn-play` (starts first unlocked/next level), `btn-level-select`, `btn-settings`
Level select: `level-select`, `level-card-{id}` (attribute `data-completed="true|false"`, `data-type="race|parking"`), `btn-start-level-{id}`, `btn-back`
Settings: `settings-screen`, `select-quality`, `toggle-sound`, `btn-save-settings`
In game: `game-root` (canvas container), `hud`, `hud-speed` (number only, text content), `hud-gear`, `hud-timer`, `hud-score`, `hud-checkpoints` (text `n/m`), `hud-parking` (parking levels), `hud-objective`, `hud-collisions`, `loading-screen`
Pause: `pause-menu`, `btn-resume`, `btn-restart`, `btn-quit`
Results: `completion-screen` (attr `data-status="completed|failed"`), `result-score`, `result-time`, `result-stars`, `btn-next-level`, `btn-retry`, `btn-menu`
Dev panel: `dev-panel`, `dev-complete-level`, `dev-win-race`, `dev-auto-park`, `dev-teleport-cp-{i}`, `dev-reset-vehicle`, `dev-reset-level`, `dev-toggle-physics-debug`, `dev-prev-level`, `dev-next-level`, `dev-coords`, `dev-speed`, `dev-fps`
