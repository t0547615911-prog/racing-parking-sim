# 🛑 HEY AGENT — READ THIS BEFORE DOING ANYTHING ELSE

You are working on **Racing & Parking Simulator** (`racing-parking-sim`).
This file is the standing brief for **every** agent that joins the project: orchestrators,
specialists, subagents, Claude Code, Codex, Cursor and any other agent.
`CLAUDE.md` and the top of `README.md` point here. Read the whole file first (about 2 minutes).

---

## 1. Standing order: keep this project LIVE on Vercel (production)

> **"I want this project deployed to production. Take care of everything required:
> configure the deployment, run the necessary checks, and make sure the application
> is live on Vercel."** — the project owner

This order is permanent. It applies:

- when you finish a milestone, a feature or a bug fix that changes the game;
- when the owner asks for a "deploy", "release", "ship" or "go live";
- when `dashboard/status.json` → `deployment.status` is missing, `failed`, or older than the latest commit that changed `client/`, `shared/` or `package.json`.

### How to deploy (one command)

```bash
npm run deploy:vercel
```

`scripts/deploy-vercel.mjs` does all of the following. **Don't do these steps by hand.**

| Step | What happens | Fails the deploy if… |
|---|---|---|
| 1. Checks | `npm run typecheck`, `npm run test:unit`, `npm run build` | any of them fails |
| 2. Prod-bundle guard | `dist/index.html` and `dist/vercel.json` exist; no `__RPS__` dev hooks in `dist/assets/*.js` | dev tools leak into prod |
| 3. Deploy | uploads `dist/` (static) to Vercel: **production** when authenticated, **temporary + claim link** otherwise | the Vercel CLI errors |
| 4. Live check | fetches the URL (expects HTTP 200 with the app shell) and the main JS bundle | the site is not reachable |
| 5. Record and notify | writes `deployment` + a report to `dashboard/status.json`, marks task `vercel-deploy` done, appends `docs/DEPLOYMENTS.md` | — |

Useful flags: `--skip-checks` (emergency only; say so in your report) and `--no-temporary` (fail instead of falling back to a temporary deploy).

**Current production:** https://racing-parking-sim.vercel.app. The Vercel Git integration auto-deploys every push to `main`, so a merged change *is* a deploy. Still run the checks first (`npm run typecheck && npm run test:unit && npm run build`), then confirm the live URL serves the new bundle.

### Credentials (never commit them)

| Variable | Purpose |
|---|---|
| `VERCEL_TOKEN` | Personal or team token from https://vercel.com/account/tokens. Enables real **production** deploys. |
| `VERCEL_SCOPE` | (optional) team slug, when the project belongs to a team |
| `VERCEL_PROJECT` | (optional) project name, default `racing-parking-simulator` |

Without a token, the script makes a **temporary deployment**. It is live and public, and it comes with a **claim URL**.
The owner opens the claim URL while logged in to Vercel to move the deployment into their account.
Give the claim URL to the owner privately in your report. Never commit it: the repo is public, and the script stores it in the git-ignored `.vercel/claim-url.txt`.
`.env*` is git-ignored. Never write a token into a tracked file, `status.json` or a log.

### What "live on Vercel" means here

- Vercel serves the **static game** (`dist/`): menus, all 10 levels, cockpit, physics, scoring.
- The Node + SQLite API (`server/`) is **not** deployed to Vercel, because serverless has no persistent disk.
  The client sees that `/api/*` returns 404 and switches to **offline mode**, saving progress and settings in
  `localStorage`. The menu shows "OFFLINE · saving locally". This is expected.
- The `/dashboard` route is served by the Node server and not by Vercel.
- If server-side persistence is needed in production later, the planned path is the existing optional Supabase mirror
  (`server/cloudSync.ts`, `server/supabase/migration.sql`) behind a hosted API. Ask the owner before building it.

### After a successful deploy: notify everyone

The script already updates `dashboard/status.json` (the shared channel every agent and the dashboard reads). In addition:

1. **If you are an orchestrator / PM agent with running subagents:** send each active agent a one-line message:
   `"Production is live on Vercel: <url> (commit <sha>). Rebase your assumptions; redeploy after your next merged change."`
2. **Tell the human owner**: the live URL, the mode (`production` or `temporary` + claim URL), the commit, and the check results.
3. If the deploy failed: don't hide it. `status.json` → `deployment.status = "failed"` is written for you. Report the error and your next step.

---

## 2. Project orientation (read next)

| What | Where |
|---|---|
| Overview, controls, levels, run commands | `README.md` |
| Architecture and module ownership | `docs/ARCHITECTURE.md` |
| Live progress, tasks, agents, tests, deployment | `dashboard/status.json` (UI: `http://localhost:3001/dashboard`) |
| Update status (don't hand-edit) | `node scripts/status.mjs task|agent|build|tests|report|demo …` |
| QA results | `docs/QA_REPORT.md`, `artifacts/` |
| Asset licences | `docs/ASSETS.md` |
| Deployment history | `docs/DEPLOYMENTS.md` |

## 3. House rules

- **Cockpit camera only.** Never add a third-person camera.
- **Never break the build** for a P2/P3 feature. Priorities: P0 playable, then P1 levels/scoring, then P2 polish, then P3 extras.
- Developer tools must stay out of production bundles (`DEV_TOOLS_AVAILABLE` is `false`; the deploy guard enforces this).
- Respect file ownership in `docs/ARCHITECTURE.md`. If you touch another area, coordinate through the PM agent or `status.json`.
- Report with evidence (test counts, screenshots, URLs), not claims.
