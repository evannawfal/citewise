<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project conventions

Read these before changing code. `README.md` explains what the app does;
`docs/deploy.md` how it is deployed.

### Merging to `main` deploys production

Vercel deploys every push to `main` straight to production, and there is
no staging environment. CI (`.github/workflows/ci.yml`) is the only check
before users see a change: run `npm run lint`, `npm run typecheck` and
`npm test` before pushing.

`main` is protected: nobody can push to it directly, admins included. Push
a branch and open a pull request. CI, Secrets and CodeQL run on every pull
request. GitHub lets you merge even when they fail, so check they are green
before you merge. No approval is needed. A push to `main` that GitHub
rejects is this rule working; open a pull request instead.

### Layout

- `src/app/`: routes. Pages under `p/[projectId]/`, HTTP APIs under `api/`.
  Keep route files thin; logic belongs in `src/lib/`.
- `src/lib/`: the app's logic, by area (`scans.ts`, `metrics.ts`,
  `providers/` for answer engines, `jobs/` for the background worker,
  `api/` for the public API's operations, `services/` for multi-step flows).
- `src/content/`: the public guides and comparisons, one file each, listed in
  `index.ts`. Facts about Vayl come from `facts.ts`; facts about other companies
  need a source in `vendors.ts`.
- `src/db/schema/`: the database schema (Drizzle), one file per feature, all
  re-exported from `index.ts`. Migrations in `drizzle/`.
- `tests/`: Vitest. Tests use stored data and fakes, never live API calls.
- `scripts/`: build-time and CLI scripts (`migrate.ts`, `check-env.ts`,
  `worker.ts`).

### Rules

- **Database changes follow `docs/migrations.md`.** Migrations run against
  production on merge; never rename or drop in the same deploy as the code
  that stops using the column.
- **New environment variables go in `src/lib/env.ts` and `.env.example`.**
  `tests/env.test.ts` fails otherwise. Whoever runs the Vercel project has
  to set them, so say so in the pull request.
- **No live calls to paid APIs in tests.** DataForSEO, OpenAI, Anthropic,
  Stripe and the rest cost money per call.
- **Outbound requests to user-supplied URLs go through `src/lib/net.ts`**
  (`assertPublicUrl` / `safeFetch`), which blocks private and internal
  addresses.
- **Stored vendor tokens are encrypted** with `encryptSecret` from
  `src/lib/secrets.ts`. Never return a secret or a raw error message from a
  public route.
- **Split a file by feature once it passes about 700 lines**, as was done
  for `src/db/schema/` and `src/lib/api/more/`.
- Comments say why, not what. Commit messages: a short imperative title,
  then a few lines on what changed and why.
