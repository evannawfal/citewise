# Citewise

AI search visibility for marketing teams: track how ChatGPT, Gemini, Google AI Overviews and other assistants answer your buyers' questions, see which sources they trust, and turn the gaps into ranked work: new pages, page edits, technical fixes, outreach and community replies.

This is a working remake of the Jam (spreadjam.com) GEO product, built to the stack and rules in the team's technical plan (Tech Review 1, tab 2): Next.js + TypeScript, Postgres through Drizzle, a background worker, provider adapters, write-once answers, and metrics that always show their numerator and denominator.

## Quick start

```bash
npm install
cp .env.example .env.local     # add OPENAI_API_KEY at minimum
npm run dev                    # http://localhost:3000
```

No database setup is needed: without `DATABASE_URL` the app uses an embedded Postgres (PGlite) in `.data/pglite` and runs the worker inside the web process. Migrations run on first request.

Sign in with any email (development only), then either:

- **Open the sample workspace.** This is a fictional invoicing company ("Ledgerline") with five weeks of generated answers on four engines. It costs nothing and is labelled "Sample data" on every screen.
- **Set up a real project.** Enter a domain. Citewise reads the homepage, proposes buyer questions, topics, competitors and brand facts, you edit them, and the first scan starts.

### With a real Postgres server

```bash
DATABASE_URL=postgres://... WORKER_MODE=separate npm run dev
DATABASE_URL=postgres://... npm run worker      # in a second terminal
```

### Deployed on Vercel

Production runs at https://citewise.evannawfal.com on the Vercel Hobby plan, at no cost:

- **Web app:** Next.js on Vercel Functions.
- **Database:** Neon Postgres from the Vercel Marketplace. Migrations run at build time (`npm run migrate`).
- **Background work:** there's no always-on worker. Queuing a job calls `/api/worker/drain`, which drains the Postgres queue for up to about 4.5 minutes and hands off if more is left. A lease keeps one drain running at a time. A Vercel Schedule calls `/api/worker/tick` every 15 minutes to start scans that are due and pick up anything missed. A drain only waits for jobs due within a minute, so it stays alive for the 20-second polls of a scan started by hand, while the slower polls of a scheduled scan's DataForSEO tasks are left for the next tick.
- **Access:** a site password (`SITE_PASSWORD`) gates every page. `/api/v1` and `/api/mcp` keep their own API-key auth, and the worker routes need `WORKER_SECRET` or `CRON_SECRET`.
- **Team mode:** with `TEAM_WORKSPACE=1`, everyone who signs in joins one shared workspace, and `ALLOW_EMAIL_SIGNIN=1` lets them sign in with their email. Email sign-in asks for no proof of the address, so in production it only turns on when `SITE_PASSWORD` is also set.

Every push to `main` deploys production through Vercel's Git integration. Production variables live in the Vercel project (`vercel env ls production`). CI, environments and the staging checklist are in [docs/deploy.md](docs/deploy.md).

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Web app with the in-process worker |
| `npm run worker` | Standalone worker (needs `DATABASE_URL`) |
| `npm test` | Unit tests on stored data, no live API calls |
| `npm run typecheck` | TypeScript check |
| `npm run db:generate` | New migration after editing `src/db/schema/` |

In development, the worker loads once at startup, so restart `npm run dev` after editing files under `src/lib` that background jobs use.

## What it does, mapped to Jam

| Jam feature | In Citewise | Where |
|---|---|---|
| **Tracking**: prompts by topic and persona, scans on a cadence (weekly / every other day / daily), 7 engines | Versioned prompt library, scored and unscored prompts, cadence scheduler, prompt capacity | Prompts, Scans, `src/lib/scans.ts` |
| Visibility score, citation share, average position, leaderboard, rank by topic, engine breakdown, 7/30/90 days | Same, plus recommendation rate, question coverage and buyer-intent split. Ranks count every company the answers name, tracked or not; prominence (1/place, 0 when absent) replaces average position as the headline; niche questions (from the site) and category questions (from the category name alone, weighted by search demand) are scored apart, with a warning when the brand is first on nearly every question. Every rate shows `num/den` and links to the answers behind it | Overview, `src/lib/metrics.ts` |
| Competitors suggested from answers | Untracked companies named in answers appear with counts; track or exclude | Competitors |
| Answers, sources, pages | Verbatim answers with highlighted names and numbered citations; sources by type; owned pages cited vs. merely discovered | Answers, Sources, Pages |
| "Finds what AI gets wrong about you" | Claims checked against your brand facts, reviewed by a person | Accuracy |
| **Research**: reads answers, opens cited pages, audits the site, ranks the work | Question gaps, low rank, rival pages cited instead, engine gaps, outreach and community targets, wrong claims; robots.txt for AI crawlers, sitemap, llms.txt, JSON-LD, no-JS readability, canonical, speed | Plan, `src/lib/research` |
| **Actions**: New page, Page edit, Technical, Outreach, Community; Have Jam do it, Copy prompt, Mark done, verified/unverified, measured after shipping | Same statuses and flow. Researched article pipeline (outline, draft, critique, revision), code changes as diffs, pull requests, pitch and reply drafts, before/after on the same prompts | Plan, Content |
| Chat agent with tools, from the app or Slack, Discord, Telegram, WhatsApp, email | Durable background agent over ~100 API tools plus charts, files and web search; fast path for read-only questions; Stop between tool calls | Chat, `src/lib/chat`, `src/lib/channels` |
| Five research agents | New pages, page edits, technical, outreach, community (with thread state), one ranking | Research, `src/lib/research` |
| Opportunities, briefs, claims for outside agents; Plan now | Lease-based claims, brief, five-field submission, linter findings | Content, `src/lib/content/opportunities.ts` |
| Articles with prose linter and structured data; destinations, scheduled and automatic publishing | Blocking and advisory findings; JSON-LD; GitHub and Webflow deliveries tracked to merge | Content, `src/lib/content` |
| Workflows: builder, recipes, schedules, approvals, resume, GEO progression loop | Step chain with checkpoints and retries; designer with clarifying questions | Workflows, `src/lib/workflows` |
| Outreach: contacts, CSV, lead lookup, verification gate, Gmail inboxes, warm-up, send windows, inbox | Hunter and Apollo; scheduler across inboxes and timezones; replies stop follow-ups | Outreach, `src/lib/outreach` |
| Social monitoring, creators, trends | Reddit, Hacker News, YouTube, X, vendor for the rest; ranked by AI citations and intent | Social, `src/lib/social` |
| Search Console | 28-day queries matched to prompts; feeds prompt research | Search Console, `src/lib/gsc.ts` |
| Researched prompt suggestions | Mined from search queries, People Also Ask and threads, deduplicated | Prompts, `src/lib/services/suggestions.ts` |
| GitHub PRs, Markdown, Webflow | Branch per change, never pushes to the base branch | Integrations, `src/lib/github.ts` |
| REST API, MCP server (OAuth or key), agent connect, webhooks, notification rules | 132 operations, OpenAPI, playground; OAuth 2.1 with PKCE; batching and quiet hours | Developer, Notifications |
| Teams, workspaces, billing, credits, usage | Invites, roles, transfer; Stripe Checkout; plan and bought credit buckets with holds | Team, Billing and usage |
| UGC slideshows | Carousel scripts rendered as 1080x1350 images | Content |

The full comparison, including how each hard part works and what was tested, is in [docs/jam-gap-analysis.md](docs/jam-gap-analysis.md).

### Answer engines

| Engine | How | Needs |
|---|---|---|
| ChatGPT | The ChatGPT app via the DataForSEO LLM Scraper (task queue: priority lane for scans started by hand, standard lane for scheduled ones). Falls back to the OpenAI Responses API with `web_search` when no DataForSEO login is set | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, or `OPENAI_API_KEY` |
| Gemini | Gemini API with Google Search grounding (redirect links resolved) | `GEMINI_API_KEY` |
| Claude (add-on) | Anthropic Messages API with web search | `ANTHROPIC_API_KEY` |
| Google AI Overviews, AI Mode | No first-party API; DataForSEO SERP endpoints (same login as ChatGPT) | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` |
| Perplexity | Chat completions with search results | `PERPLEXITY_API_KEY` |
| Copilot | No first-party API; any collector that returns `{text, citations}` | `COPILOT_DATA_URL` |

An engine without credentials is skipped and shown as "not connected". It is never filled with invented data. ChatGPT through the OpenAI API was exercised live while building this. The DataForSEO adapters are covered by tests against recorded response shapes, including the full submit-poll-finalize flow, but not yet against the live service. The Gemini, Claude, Perplexity and Copilot adapters follow each vendor's documented response shape but have not been run against the live services. Per the design doc, Perplexity's Sonar chat API was retired on 27 September 2026, so that adapter likely needs updating before use.

## How the rules in the technical plan are met

- **Write-once evidence (NF01, NF07).** `answers` rows store the raw provider response and are never edited. Mentions, citations, accuracy flags and pages are derived, carry an analyzer version, and can be rebuilt from stored answers at no API cost. Changing a brand name, alias or competitor re-analyzes automatically. Rewording a prompt creates a new version.
- **Failures are not absences (F09, NF03).** Answers end as `succeeded`, `succeeded_no_citations` or `failed`. Failed calls are excluded from every denominator, and scans are marked `partial`. Calls retry three times (2 s, 8 s, 30 s).
- **Every number is checkable (F12, F13, NF04).** Each metric shows `num/den`, the engines and the period, and clicking it lists the answers counted.
- **Mention, recommendation and citation are separate (F14).** Matching is rule-first (normalized whole-word aliases, exclusion phrases, `notConfusedWith`). Lowercase dictionary-like matches go to a model check. Stance comes from a small model with the rule label as fallback. Reviewers can correct any label.
- **Tenant isolation (NF02).** Every page goes through `requireProject`, every API call is scoped to the key's workspace, and another workspace's id returns "not found". API keys are stored as hashes.
- **Cost controls (C02, C05, NF06).** At most 4 calls run at once, one scan runs per project at a time, there is a daily scan cap, and tokens and cost are logged per call.
- **Human review (C04).** Nothing is published, merged, emailed or posted by Citewise. Drafts carry `[VERIFY: …]` markers and a claims-to-check list.

## Verified in this build

- Unit tests (`npm test`) cover matching, list ranking, scoring rules, URL normalization, source classification, robots.txt, Markdown escaping and webhook signing.
- Every page renders without errors at 1440 px and 390 px, with no horizontal overflow.
- A live run against freshbooks.com covered onboarding, 5 prompts on ChatGPT (`gpt-5.5`, about US$0.03 per answer), model-labelled mentions, research with a real site audit, and a change specification.
- REST API checks: auth errors, validation errors, 405 with `Allow`, idempotent replay and cursor paging. MCP checks: `initialize`, `tools/list` and `tools/call`.

## Not built

- iMessage (no public API; needs a relay such as BlueBubbles)
- PDF and DOCX files from the chat agent (CSV, Markdown, HTML and JSON only)
- A Python sandbox for the agent when it runs on Claude (OpenAI gets code interpreter)

Everything that needs an outside account (Stripe, Google, Slack, Discord, Telegram, WhatsApp, Resend, Hunter, Apollo, YouTube, X, Webflow, a social data vendor) is built and reads its keys from the environment; see `.env.example`. None of those have been run against the live service yet.

## Layout

```
src/db/schema/              tables (workspaces → projects → prompts → runs → answers → derived rows)
src/lib/providers/          one adapter per engine; demo engine for the sample workspace
src/lib/analyzer/           matching, list rank, stance, citations, source types, accuracy
src/lib/metrics.ts          all metric definitions and calculations
src/lib/scans.ts            frozen runs, collection with retries, finalize
src/lib/research/           site audit, page fetching (robots-aware), gap rules, ranking
src/lib/actions/            executing actions, code changes, PRs, verification, agent prompts
src/lib/content/article.ts  article pipeline
src/lib/api/ops.ts, more/    REST operations and MCP tools (one definition)
src/lib/jobs/               Postgres job queue (SKIP LOCKED) and worker/scheduler
src/app/p/[projectId]/      the app screens
```
