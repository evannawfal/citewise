import path from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { decryptSecret, encryptSecret, needsReencrypt } from "../src/lib/secrets";

// Applies migrations once per deploy (run before `next build`). Uses the
// direct connection when the host provides one, since poolers can break
// the migrator's transaction.
async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.log("[migrate] DATABASE_URL not set; skipping (the embedded database migrates on first use)");
    return;
  }
  // A Preview build (any branch or pull request that isn't production) may
  // have been given the production database. Migrating there would apply an
  // unmerged pull request's migrations, and re-encrypt stored tokens with
  // the preview's key, on production. So Preview builds skip unless the
  // Preview environment opts in, which it should only do once its
  // DATABASE_URL points at its own database (e.g. a Neon branch).
  if (process.env.VERCEL_ENV === "preview" && process.env.ALLOW_PREVIEW_MIGRATE !== "1") {
    console.log("[migrate] Preview build; skipping. Set ALLOW_PREVIEW_MIGRATE=1 for Preview once it has its own database.");
    return;
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: path.join(process.cwd(), "drizzle") });
    console.log("[migrate] up to date");
    await encryptStoredSecrets(pool);
  } finally {
    await pool.end();
  }
}

// Vendor tokens written before encryption, or under an older key, are
// rewritten with the current key. Safe to run on every deploy.
const SECRET_COLUMNS: [string, string[]][] = [
  ["destinations", ["token"]],
  ["webhooks", ["signing_secret"]],
  ["agent_connect_sessions", ["pending_key"]],
  ["google_connections", ["refresh_token", "access_token"]],
];

async function encryptStoredSecrets(pool: Pool) {
  let n = 0;
  for (const [table, cols] of SECRET_COLUMNS) {
    for (const col of cols) {
      const { rows } = await pool.query<{ id: string; v: string }>(`select id, ${col} as v from ${table} where ${col} is not null`);
      for (const r of rows) {
        if (!needsReencrypt(r.v)) continue;
        try {
          await pool.query(`update ${table} set ${col} = $1 where id = $2`, [encryptSecret(decryptSecret(r.v)), r.id]);
          n++;
        } catch (e) {
          console.warn(`[migrate] ${table}.${col} ${r.id} left as is:`, (e as Error).message);
        }
      }
    }
  }
  if (n) console.log(`[migrate] encrypted ${n} stored secrets`);
}

main().catch((e) => {
  console.error("[migrate] failed:", e);
  process.exit(1);
});
