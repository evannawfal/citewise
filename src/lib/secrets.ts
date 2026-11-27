import crypto from "node:crypto";

// Server secrets in one place. In production there is no fixed fallback
// string: without SESSION_SECRET the app derives one from another secret
// the deployment already holds, and refuses to run if it has none.

const isProduction = () => process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";

function derive(label: string, material: string) {
  return crypto.createHash("sha256").update(`citewise:${label}:${material}`).digest("hex");
}

// Candidates in order of preference. The first one signs and encrypts;
// all of them are tried when reading, so setting SESSION_SECRET or
// ENCRYPTION_KEY later does not break what was written before.
function materials(): string[] {
  const out: string[] = [];
  if (process.env.SESSION_SECRET) out.push(process.env.SESSION_SECRET);
  for (const k of ["WORKER_SECRET", "CRON_SECRET", "AUTH_GOOGLE_SECRET", "DATABASE_URL"] as const) {
    const v = process.env[k];
    if (v) out.push(derive(k, v));
  }
  if (!out.length) {
    if (isProduction()) throw new Error("SESSION_SECRET is not set. Add it to the deployment's environment variables.");
    out.push("citewise-development-only");
  }
  return out;
}

export function appSecret(purpose: string) {
  return derive(purpose, materials()[0]);
}

// --- Encryption of stored vendor tokens (AES-256-GCM) -----------------------

const PREFIX = "enc:v1:";

function keys(): Buffer[] {
  const list: Buffer[] = [];
  const explicit = process.env.ENCRYPTION_KEY;
  if (explicit) list.push(crypto.createHash("sha256").update(explicit).digest());
  for (const m of materials()) list.push(crypto.createHash("sha256").update(`citewise:encryption:${m}`).digest());
  return list;
}

export const isEncrypted = (v: string) => v.startsWith(PREFIX);

export function encryptSecret(plain: string): string {
  if (isEncrypted(plain)) return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keys()[0], iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + [iv, c.getAuthTag(), ct].map((b) => b.toString("base64url")).join(".");
}

// Values written before encryption existed are returned as they are.
export function decryptSecret(stored: string): string {
  if (!isEncrypted(stored)) return stored;
  const [iv, tag, ct] = stored.slice(PREFIX.length).split(".").map((x) => Buffer.from(x, "base64url"));
  for (const key of keys()) {
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
    } catch {
      /* try the next key */
    }
  }
  throw new Error("A stored secret could not be decrypted. ENCRYPTION_KEY or SESSION_SECRET changed; reconnect the integration.");
}

// True when the value was encrypted with an older key and should be
// rewritten with the current one.
export function needsReencrypt(stored: string) {
  if (!isEncrypted(stored)) return true;
  const [iv, tag, ct] = stored.slice(PREFIX.length).split(".").map((x) => Buffer.from(x, "base64url"));
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", keys()[0], iv);
    d.setAuthTag(tag);
    d.update(ct);
    d.final();
    return false;
  } catch {
    return true;
  }
}
