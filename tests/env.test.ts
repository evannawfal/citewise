import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkEnv, ENV, SETS } from "@/lib/env";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe("env list", () => {
  it("lists every variable the code reads", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const used = new Set<string>();
    for (const f of [...sourceFiles(path.join(root, "src")), ...sourceFiles(path.join(root, "scripts"))]) {
      for (const m of readFileSync(f, "utf8").matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) used.add(m[1]);
    }
    const missing = [...used].filter((k) => !(k in ENV)).sort();
    expect(missing, "add these to src/lib/env.ts and .env.example").toEqual([]);
  });

  it("lists every non-platform variable in .env.example", () => {
    const example = readFileSync(path.resolve(import.meta.dirname, "../.env.example"), "utf8");
    const missing = Object.entries(ENV)
      .filter(([k, v]) => !v.platform && !new RegExp(`\\b${k}=`).test(example))
      .map(([k]) => k);
    expect(missing, "document these in .env.example").toEqual([]);
  });

  it("only groups listed variables", () => {
    expect(SETS.flat().filter((k) => !(k in ENV))).toEqual([]);
  });
});

describe("checkEnv", () => {
  const prod = {
  ACCESS_ADMINS: "admin@example.com",
    VERCEL_ENV: "production",
    DATABASE_URL: "postgres://u:p@host/db",
    APP_URL: "https://example.com",
    WORKER_SECRET: "w",
    CRON_SECRET: "c",
  };

  it("passes a complete production setup", () => {
    expect(checkEnv(prod)).toEqual([]);
  });

  it("names missing production variables only in production", () => {
    expect(checkEnv({ ...prod, CRON_SECRET: undefined }).join()).toContain("CRON_SECRET is not set");
    expect(checkEnv({ VERCEL_ENV: "preview" })).toEqual([]);
  });

  it("flags malformed values without printing them", () => {
    const issues = checkEnv({ LLM_BATCH: "false", MAX_RUNS_PER_DAY: "six", MODEL_PRICES: "{secret", APP_URL: "nope" });
    expect(issues).toHaveLength(4);
    expect(issues.join()).not.toMatch(/false|six|secret|nope/);
  });

  it("flags half-configured sets", () => {
    expect(checkEnv({ STRIPE_SECRET_KEY: "sk" })).toEqual(["STRIPE_SECRET_KEY set without STRIPE_WEBHOOK_SECRET"]);
    expect(checkEnv({ STRIPE_SECRET_KEY: "sk", STRIPE_WEBHOOK_SECRET: "wh" })).toEqual([]);
  });
});
