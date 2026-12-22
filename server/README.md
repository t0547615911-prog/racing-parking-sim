# Server

`node server/index.ts` (Node 26, native TypeScript). `node:http` + `node:sqlite`, no other runtime deps.

| Env | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `3001` / `0.0.0.0` | listen address |
| `DB_PATH` | `data/rps.sqlite` | SQLite file (WAL mode) |
| `NODE_ENV=production` | — | serve `dist/` with SPA fallback (also on if `dist/` exists) |

Files: `index.ts` (boot/shutdown) · `app.ts` (routes) · `store.ts` (persistence interface + SQLite impl) · `db.ts` (schema, `user_version` migrations, catalog seeding) · `validate.ts` · `static.ts` · `cloudSync.ts` (optional mirror).

## Cloud sync (optional Supabase)

SQLite stays the source of truth. If configured, every successful player creation, `POST /api/progress` and `PUT /api/settings` is mirrored (fire-and-forget upsert, 5 s timeout, never blocks or fails the HTTP response) to `rps_players`, `rps_progress`, `rps_settings`. Status is exposed as `cloudSync` in `GET /api/health` (`enabled`, `keyType`, `lastSyncAt`, `lastError`, `pending`); errors are logged at most once per minute.

1. Run `server/supabase/migration.sql` in the Supabase SQL editor (Section A always; Section B only for the anon key).
2. Put the config in repo-root `.env.local` (loaded at boot via `process.loadEnvFile`; gitignored) or the environment:
   - URL: `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`)
   - Key: `SUPABASE_SERVICE_ROLE_KEY` (preferred) or `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `RPS_CLOUD_SYNC=off` forces it off; `RPS_ENV_FILE` points at an alternative env file (tests use a nonexistent path).
3. Sync stays disabled if the URL or key is missing or the key is the placeholder `your-anon-key`.

**Security trade-off:** the key stays on the server and is never logged or sent to the browser. With the **service_role** key, RLS stays locked (no policies needed, skip Section B). With the **anon** key you must apply Section B, which lets *anyone* who has the public anon key read/insert/update those tables. That's fine for a demo, but not for leaderboards you need to trust.
