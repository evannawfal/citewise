import { z } from "zod";

// Every environment variable the app reads, in one place. `checkEnv` runs
// at build time (scripts/check-env.ts) and only warns: it never stops a
// deploy. tests/env.test.ts fails when code reads a variable that is not
// listed here, so add new variables to this list (and to .env.example).
//
// Code still reads process.env directly; this list documents and checks
// the values, it does not replace those reads.

const flag = z.enum(["0", "1"]);
const int = z.string().regex(/^\d+$/, "should be a whole number");
const url = z.url();
const json = z.string().refine((v) => {
  try {
    JSON.parse(v);
    return true;
  } catch {
    return false;
  }
}, "should be valid JSON");

type Var = {
  group: string;
  // Format a set value must match. Unset values are never checked here.
  format?: z.ZodType<string>;
  // Warn when this is missing from a production deploy.
  requiredInProduction?: string;
  // Set by the host or Node.js, never by hand.
  platform?: true;
};

export const ENV: Record<string, Var> = {
  // Platform
  NODE_ENV: { group: "platform", platform: true },
  NEXT_RUNTIME: { group: "platform", platform: true },
  VERCEL: { group: "platform", platform: true },
  VERCEL_ENV: { group: "platform", platform: true },
  VERCEL_URL: { group: "platform", platform: true },

  // Database
  DATABASE_URL: { group: "database", format: url, requiredInProduction: "without it the app uses the embedded database, which a Vercel deploy cannot keep" },
  DATABASE_URL_UNPOOLED: { group: "database", format: url },
  DB_POOL_MAX: { group: "database", format: int },
  PGLITE_DIR: { group: "database" },
  ALLOW_PREVIEW_MIGRATE: { group: "database", format: flag },

  // App and access
  APP_URL: { group: "app", format: url, requiredInProduction: "links in emails, OAuth redirects and worker hand-offs are built from it" },
  GOOGLE_SITE_VERIFICATION: { group: "app" },
  SITE_PASSWORD: { group: "app" },
  SESSION_SECRET: { group: "app" },
  ENCRYPTION_KEY: { group: "app" },
  WORKER_SECRET: { group: "app", requiredInProduction: "queued work cannot start /api/worker/drain without it" },
  CRON_SECRET: { group: "app", requiredInProduction: "the 15-minute schedule is refused by /api/worker/tick without it" },
  WORKER_MODE: { group: "app", format: z.enum(["separate", "http"]) },
  DRAIN_JOB_HEADROOM_MS: { group: "app", format: int },
  ACCESS_ADMINS: {
    group: "app",
    format: z.string().regex(/^\s*[^@\s,]+@[^@\s,]+(\s*,\s*[^@\s,]+@[^@\s,]+)*\s*$/, "should be email addresses separated by commas"),
    requiredInProduction: "nobody can see or approve access requests without it",
  },
  TEAM_WORKSPACE: { group: "app", format: flag },
  ALLOW_EMAIL_SIGNIN: { group: "app", format: flag },
  AUTH_GOOGLE_ID: { group: "app" },
  AUTH_GOOGLE_SECRET: { group: "app" },
  GITHUB_TOKEN: { group: "app" },

  // Answer engines
  BRIGHTDATA_API_KEY: { group: "engines" },
  BRIGHTDATA_SERP_ZONE: { group: "engines" },
  BRIGHTDATA_MONTHLY_LIMIT: { group: "engines", format: int },
  DATAFORSEO_LOGIN: { group: "engines" },
  DATAFORSEO_PASSWORD: { group: "engines" },
  DATAFORSEO_BASE_URL: { group: "engines", format: url },
  DATAFORSEO_CHATGPT_METHOD: { group: "engines", format: z.enum(["queue", "live"]) },
  DATAFORSEO_FORCE_WEB_SEARCH: { group: "engines", format: flag },
  CHATGPT_SOURCE: { group: "engines", format: z.enum(["brightdata", "dataforseo", "openai"]) },
  OPENAI_API_KEY: { group: "engines" },
  OPENAI_ANSWER_MODEL: { group: "engines" },
  GEMINI_API_KEY: { group: "engines" },
  GOOGLE_API_KEY: { group: "engines" },
  GEMINI_MODEL: { group: "engines" },
  ANTHROPIC_API_KEY: { group: "engines" },
  ANTHROPIC_ANSWER_MODEL: { group: "engines" },
  PERPLEXITY_API_KEY: { group: "engines" },
  PERPLEXITY_MODEL: { group: "engines" },
  PERPLEXITY_URL: { group: "engines", format: url },
  COPILOT_DATA_URL: { group: "engines", format: url },
  COPILOT_DATA_TOKEN: { group: "engines" },

  // Analysis model
  LLM_PROVIDER: { group: "analysis", format: z.enum(["openai", "anthropic"]) },
  OPENAI_SMART_MODEL: { group: "analysis" },
  OPENAI_FAST_MODEL: { group: "analysis" },
  ANTHROPIC_ANALYSIS_MODEL: { group: "analysis" },
  ANTHROPIC_FAST_MODEL: { group: "analysis" },
  OPENAI_LABEL_MODEL: { group: "analysis" },
  ANTHROPIC_LABEL_MODEL: { group: "analysis" },
  LLM_BATCH: { group: "analysis", format: flag },
  MODEL_PRICES: { group: "analysis", format: json },

  // Limits
  COLLECT_CONCURRENCY: { group: "limits", format: int },
  MAX_RUNS_PER_DAY: { group: "limits", format: int },
  AUTO_DRAFTS: { group: "limits", format: int },
  PLAN_MAX_ACTIONS: { group: "limits", format: int },
  CHAT_MAX_STEPS: { group: "limits", format: int },

  // Billing
  STRIPE_SECRET_KEY: { group: "billing" },
  STRIPE_WEBHOOK_SECRET: { group: "billing" },

  // Email
  RESEND_API_KEY: { group: "email" },
  EMAIL_FROM: { group: "email" },
  EMAIL_REPLY_TO: { group: "email" },
  INBOUND_EMAIL_SECRET: { group: "email" },

  // Messaging apps
  SLACK_BOT_TOKEN: { group: "messaging" },
  SLACK_SIGNING_SECRET: { group: "messaging" },
  DISCORD_BOT_TOKEN: { group: "messaging" },
  DISCORD_PUBLIC_KEY: { group: "messaging" },
  DISCORD_APPLICATION_ID: { group: "messaging" },
  TELEGRAM_BOT_TOKEN: { group: "messaging" },
  TELEGRAM_WEBHOOK_SECRET: { group: "messaging" },
  WHATSAPP_TOKEN: { group: "messaging" },
  WHATSAPP_PHONE_NUMBER_ID: { group: "messaging" },
  WHATSAPP_VERIFY_TOKEN: { group: "messaging" },
  WHATSAPP_APP_SECRET: { group: "messaging" },

  // Leads
  HUNTER_API_KEY: { group: "leads" },
  APOLLO_API_KEY: { group: "leads" },

  // Social monitoring
  REDDIT_CLIENT_ID: { group: "social" },
  REDDIT_CLIENT_SECRET: { group: "social" },
  YOUTUBE_API_KEY: { group: "social" },
  X_BEARER_TOKEN: { group: "social" },
  SOCIAL_DATA_URL: { group: "social", format: url },
  SOCIAL_DATA_TOKEN: { group: "social" },
};

// Variables that only work together: setting some but not all of a set
// leaves that feature half on.
export const SETS: string[][] = [
  ["DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD"],
  ["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET"],
  ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET"],
  ["DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY", "DISCORD_APPLICATION_ID"],
  ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"],
  ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET"],
  ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"],
  ["SOCIAL_DATA_URL", "SOCIAL_DATA_TOKEN"],
  ["COPILOT_DATA_URL", "COPILOT_DATA_TOKEN"],
];

// Problems with the given environment, as readable lines. Never throws and
// never includes a value, since values may be secrets.
export function checkEnv(env: Record<string, string | undefined> = process.env): string[] {
  const issues: string[] = [];
  const set = (k: string) => env[k] !== undefined && env[k] !== "";
  const production = env.VERCEL_ENV === "production";

  for (const [name, v] of Object.entries(ENV)) {
    if (set(name) && v.format && !v.format.safeParse(env[name]).success) {
      issues.push(`${name} is set but malformed (${describe(v.format)})`);
    }
    if (production && v.requiredInProduction && !set(name)) {
      issues.push(`${name} is not set: ${v.requiredInProduction}`);
    }
  }
  for (const group of SETS) {
    const missing = group.filter((k) => !set(k));
    if (missing.length && missing.length < group.length) {
      issues.push(`${group.filter(set).join(", ")} set without ${missing.join(", ")}`);
    }
  }
  return issues;
}

function describe(format: z.ZodType<string>) {
  if (format === flag) return "use 0 or 1";
  if (format === int) return "should be a whole number";
  if (format === url) return "should be a full URL";
  if (format === json) return "should be valid JSON";
  if (format instanceof z.ZodEnum) return `one of: ${format.options.join(", ")}`;
  return "unexpected format";
}
