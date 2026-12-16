# Deploying Vayl

How code gets from this repo to https://tryvayl.com, where the
secrets live, and the steps to add a staging environment.

## How it works today

- **Hosting:** one Vercel project (Hobby plan), connected to this GitHub repo
  through Vercel's Git integration. Every push to `main` deploys production;
  the "Vercel" status on each commit is that deploy. Pushes to other branches
  and pull requests get Preview deploys. The integration is configured in the
  Vercel project (Settings → Git), not in this repo.
- **Database:** Neon Postgres, added through the Vercel Marketplace.
- **Build:** Vercel runs `npm run migrate && npm run build` (see `vercel.json`),
  so database migrations run during every build, against whatever
  `DATABASE_URL` that build is given.
- **Background work:** a Vercel Schedule calls `/api/worker/tick` every 15
  minutes. Vercel runs schedules on production deployments only.

## The domain and who gets in

- `tryvayl.com` serves the public site and the app. `next.config.ts` sends
  page requests for `citewise.evannawfal.com` there, so keep both domains on
  the Vercel project. `/api/` paths on the old address are not redirected,
  because webhook senders and API clients do not all follow one.
- `APP_URL` must be `https://tryvayl.com` in Production. Links in emails,
  OAuth redirects and webhook addresses are built from it.
- `ACCESS_ADMINS` lists the emails, separated by commas, that can approve
  requests at `/admin/access`. While it is empty nobody can approve anyone.
  With email configured, admins are told about each new request.
- Approved people sign in with Google, so `AUTH_GOOGLE_ID` and
  `AUTH_GOOGLE_SECRET` must be set. The OAuth client needs these redirect
  URIs: `https://tryvayl.com/api/auth/google/callback` (sign-in) and
  `https://tryvayl.com/api/google/callback` (Search Console and Gmail).
- `SITE_PASSWORD` is the team password. With it, the team can use email
  sign-in and the shared workspace. Outsiders never need it.

## Where the secrets live

No secret is in this repo. `.gitignore` excludes every `.env*` file except
`.env.example`, which lists the variable names without values.

| Where | What |
|---|---|
| Vercel project → Settings → Environment Variables | The real values. Each variable is set separately for Production, Preview and Development. Vercel passes them to the app as `process.env.*` at build and run time. |
| Each vendor's dashboard (Stripe, Neon, OpenAI, Anthropic, DataForSEO, Slack…) | Where each key was issued. New keys for another environment are made here. |
| `.env.local` on a developer's machine | Local development only. Never committed. |

Only members of the Vercel team can read or change them. Write access to this
repo does not grant it.

## Vercel's environments

| Environment | Made by | URL |
|---|---|---|
| **Production** | a deploy to the production branch, or `vercel deploy --prod` | tryvayl.com |
| **Preview** | every push to another branch or pull request | a unique `*.vercel.app` URL per deploy |
| **Development** | `vercel dev` / `vercel env pull` on a laptop | localhost |

A **staging** environment is usually a Preview deploy of a long-lived
`staging` branch, with a fixed domain assigned to that branch
(Settings → Domains). On Vercel Pro, a named custom environment does the same
job with its own variables.

## CI

`.github/workflows/ci.yml` runs on every pull request and every push to
`main`:

1. `npm ci`
2. Lint, typecheck and unit tests
3. **Migrations match the schema:** runs `drizzle-kit generate` and fails if
   it writes a new file, meaning `src/db/schema/` changed without a
   committed migration. Fix with `npm run db:generate` and commit `drizzle/`.
4. **Migrations apply cleanly:** runs every migration against an empty
   Postgres 17 container.
   Rules for writing migrations that are safe to run against production
   are in [migrations.md](migrations.md).
5. `next build`

### Branch protection

A GitHub ruleset, "Protect main" (Settings → Rules → Rulesets), applies to
`main`:

- Every change goes through a pull request. No approval is needed.
- The checks `check` (CI), `gitleaks` (Secrets),
  `analyze (javascript-typescript)` and `analyze (actions)` (CodeQL) run on
  every pull request, but a failing check does not block the merge. Look
  at them before merging.
- `main` cannot be deleted.
- Nobody can bypass it, admins included.

CI needs no secrets. It does not deploy; Vercel does.

## Setting up staging: checklist for the Vercel account owner

### 1. Before anything else: protect the production database

Because migrations run during the build, a Preview deploy whose
`DATABASE_URL` points at production would migrate production, including the
migrations in an unmerged pull request.

`scripts/migrate.ts` guards against this: when `VERCEL_ENV` is `preview`, it
skips migrations unless `ALLOW_PREVIEW_MIGRATE=1` is set. Until then, a
Preview build runs against whatever schema its database already has, so a
pull request that adds a migration may break its own preview.

Still check where Preview points:

```sh
vercel env ls preview
```

If Preview has the production `DATABASE_URL`, replace it (step 3). Once
Preview has its own database, set `ALLOW_PREVIEW_MIGRATE=1` for Preview so
its migrations run. Never set it while Preview shares production's database.

### 2. Vercel project

- [ ] Under Settings → Build and Deployment → Deployment Checks, add the
      GitHub checks `check`, `gitleaks`, `analyze (javascript-typescript)`
      and `analyze (actions)`. Vercel then builds each production deploy but
      only puts it live once they pass.
- [ ] Create a `staging` branch and assign it a domain, e.g.
      `staging.tryvayl.com`.
- [ ] Turn on Deployment Protection for Preview deploys (or set
      `SITE_PASSWORD` for Preview).
- [ ] Consider Vercel Pro: Hobby is for non-commercial use, and the app takes
      payments through Stripe.

### 3. Database

- [ ] In Neon, create a `staging` branch of the database and set its URL as
      `DATABASE_URL` (and `DATABASE_URL_UNPOOLED`) for the `staging` branch's
      Preview variables.
- [ ] Optional: turn on preview branching in the Neon integration, so each
      pull request gets its own throwaway database copy.
- [ ] Confirm the point-in-time restore window on the Neon plan. Vercel's
      Instant Rollback undoes code, not migrations.

### 4. Variables that must differ outside production

Set these in the Preview environment with values that are **not** the
production ones:

| Variable | Why |
|---|---|
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | See step 1. |
| `APP_URL` | Links in emails, OAuth redirects and webhooks are built from it. |
| `SESSION_SECRET`, `ENCRYPTION_KEY`, `WORKER_SECRET`, `CRON_SECRET` | A staging leak must not unlock production sessions or stored tokens. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe test-mode keys and a test-mode webhook endpoint pointing at the staging URL. |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | A separate OAuth client, or add `$APP_URL/api/auth/google/callback` for staging to the existing one. |
| `SLACK_*`, `TELEGRAM_*`, `WHATSAPP_*`, `DISCORD_*`, `INBOUND_EMAIL_SECRET` | Each platform sends events to a single URL. Staging needs its own app or bot, or it will take production's events. |
| `RESEND_API_KEY`, `EMAIL_FROM` | So staging email is easy to tell apart. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `BRIGHTDATA_*`, `DATAFORSEO_*` and other paid APIs | Separate keys with low spend limits. |
| `MAX_RUNS_PER_DAY` | Keep low in Preview to cap cost. |

See `.env.example` for what each variable does.

### 5. GitHub (needs repo admin)

- [x] Branch protection on `main`: require a pull request (see
      [Branch protection](#branch-protection)). Passing checks are not
      required to merge.
- [ ] Turn on secret scanning with push protection, and Dependabot.

## Release flow once set up

1. Open a pull request. CI runs; Vercel builds a preview.
2. Merge to `staging`; check it on the staging domain.
3. Merge `staging` (or the PR) into `main`; Vercel deploys production.
4. If something breaks, use Instant Rollback in the Vercel dashboard. If a
   migration was the cause, restore the database from Neon.
