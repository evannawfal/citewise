## What and why

<!-- What changes, and the problem it solves. Link the issue if there is one. -->

## How it was checked

<!-- Tests added or run, and what you clicked through locally. -->

## Risk

- [ ] Changes the database schema. If so, the migration follows docs/migrations.md (no rename or drop in the same deploy as the code that stops using it).
- [ ] Adds or changes an environment variable. If so, it is in src/lib/env.ts and .env.example, and whoever runs Vercel knows to set it.
- [ ] Touches billing, auth, sign-in or webhooks.
- [ ] Calls a paid API in a new place, or more often.

Merging to `main` deploys production straight away.
