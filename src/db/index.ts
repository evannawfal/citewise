import path from "node:path";
import fs from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

type Holder = { db: DB; ready: Promise<void>; kind: "pglite" | "postgres" };

const g = globalThis as unknown as { __citewiseDb?: Holder };

const MIGRATIONS = path.join(process.cwd(), "drizzle");

async function create(): Promise<Holder> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 5) });
    const db = drizzle(pool, { schema }) as unknown as DB;
    // On Vercel, migrations run once at build time (npm run migrate), not
    // from every function instance that starts
    const ready = process.env.VERCEL ? Promise.resolve() : migrate(drizzle(pool, { schema }), { migrationsFolder: MIGRATIONS });
    return { db, ready, kind: "postgres" };
  }
  // Zero-config local mode: embedded Postgres (PGlite) persisted to .data/.
  const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
  fs.mkdirSync(dir, { recursive: true });
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(dir);
  const inner = drizzle(client, { schema });
  const ready = migrate(inner, { migrationsFolder: MIGRATIONS });
  return { db: inner as unknown as DB, ready, kind: "pglite" };
}

let creating: Promise<Holder> | undefined;

export async function getDb(): Promise<DB> {
  if (!g.__citewiseDb) {
    creating ??= create().then((h) => (g.__citewiseDb = h));
    await creating;
  }
  await g.__citewiseDb!.ready;
  return g.__citewiseDb!.db;
}

export function dbKind(): "pglite" | "postgres" {
  return process.env.DATABASE_URL ? "postgres" : "pglite";
}

export { schema };
