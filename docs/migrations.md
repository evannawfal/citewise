# Changing the database safely

There is no staging environment, so every migration merged to `main` runs
against the production database. These rules keep a migration from taking
the live site down.

## Why the order matters here

A Vercel deploy runs `npm run migrate` **before** `next build`, and the old
code keeps serving traffic until the new build is finished and promoted.
So for a few minutes on every deploy, **the old code runs against the new
schema**. That can last much longer:

- if `next build` fails after the migration has run, the old code stays live
  on the new schema until someone fixes the build;
- if a deploy is undone with Vercel's Instant Rollback, the old code comes
  back but the schema does not go back with it.

So every migration must leave the schema usable by the code that is live
right now, not only by the code in the same commit.

## The rules

1. **Add, don't change.** New tables, new nullable columns, columns with a
   default, and new indexes are safe in a single deploy.
2. **Never rename a column or table.** Add the new one, write to both, copy
   the old data across, switch reads, and only then remove the old one (see
   below).
3. **Never drop a column or table in the same deploy as the code that stops
   using it.** First deploy code that no longer reads or writes it. Drop it
   in a later deploy.
4. **A new `NOT NULL` column needs a default**, or old code that inserts
   rows without it will fail.
5. **Don't change a column's type in place.** Treat it as a rename (rule 2).
6. **Backfill large tables outside the migration.** Migrations run during
   the build with a time limit, and a long `UPDATE` locks the rows the live
   site is using. Backfill with a background job instead, in batches.
7. **Indexes on big tables lock writes while they build.** The migrator runs
   all pending migrations in one transaction, so `CREATE INDEX CONCURRENTLY`
   cannot be used there. For a table big enough for this to matter, create
   the index by hand on the database first (concurrently), then add a
   migration with `CREATE INDEX IF NOT EXISTS` so the schema files match.
8. **Never edit a migration that has been merged.** Production has already
   run it; changes go in a new migration.
9. **Regenerate after rebasing onto newer migrations.** The migrator skips
   any migration whose timestamp (in `drizzle/meta/_journal.json`) is older
   than the last one the database has applied, without an error. If two
   branches each add a migration and the older one merges second, it never
   runs. When `main` has gained a migration since you made yours, delete
   yours, rebase, and run `npm run db:generate` again.

## Renaming or removing something: the steps

Each step is its own pull request and deploy.

1. **Expand:** migration adds the new column or table. Code writes to both
   old and new, still reads old.
2. **Backfill:** a job copies existing data from old to new.
3. **Switch:** code reads new, still writes both.
4. **Contract:** code stops touching old. Once that has been live for a
   while (and you would not roll back past it), a migration drops old.

## Making a migration

1. Edit `src/db/schema/`.
2. Run `npm run db:generate` and read the SQL it writes in `drizzle/`.
   drizzle-kit sometimes turns a rename into a drop and an add, which loses
   data: if you see a `DROP`, check it is what you meant.
3. Commit the schema change and the generated files together. CI fails if
   the schema has changes with no migration, and it runs every migration
   against an empty Postgres.
4. Tick the schema box in the pull request template.

## If a migration goes wrong in production

- Code problem, schema fine: use Instant Rollback in Vercel.
- Data lost or schema broken: restore from Neon's point-in-time restore
  (ask whoever owns the Neon project), then write a new migration that
  brings the schema back in line. Don't edit the bad one.
