import crypto from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, notExists } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { randomHex, sha256 } from "@/lib/ids";
import { appUrl } from "@/lib/notify";
import { issueApiKeyWithId } from "@/lib/auth";

// OAuth 2.1 for MCP clients (Claude connectors, ChatGPT apps): dynamic
// client registration, authorization code with PKCE (S256 only), and
// rotating refresh tokens. An access token is an ordinary API key with an
// expiry, named after the client, so it shows up (and can be revoked) in
// Developer settings next to the keys people made by hand.

const ACCESS_TTL = 3600;
const REFRESH_TTL = 30 * 86_400;

export class OAuthError extends Error {
  constructor(public error: string, description: string, public status = 400) {
    super(description);
  }
}

export function protectedResourceMetadata() {
  return { resource: appUrl("/api/mcp"), authorization_servers: [appUrl()], bearer_methods_supported: ["header"], scopes_supported: ["citewise"], resource_name: "Citewise" };
}

export function authorizationServerMetadata() {
  return {
    issuer: appUrl(),
    authorization_endpoint: appUrl("/oauth/authorize"),
    token_endpoint: appUrl("/api/oauth/token"),
    registration_endpoint: appUrl("/api/oauth/register"),
    revocation_endpoint: appUrl("/api/oauth/revoke"),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["citewise"],
  };
}

const okRedirect = (u: string) => {
  try {
    const x = new URL(u);
    return x.protocol === "https:" || (x.protocol === "http:" && (x.hostname === "localhost" || x.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
};

export async function register(body: { client_name?: string; redirect_uris?: string[] }) {
  const uris = body.redirect_uris ?? [];
  if (!uris.length || !uris.every(okRedirect)) throw new OAuthError("invalid_redirect_uri", "redirect_uris must be https or localhost URLs");
  const db = await getDb();
  const clientId = `cwc_${randomHex(12)}`;
  const name = (body.client_name ?? "MCP client").slice(0, 80);
  await db.insert(s.oauthClients).values({ id: clientId, name, redirectUris: uris });
  return { client_id: clientId, client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] };
}

export async function getClient(clientId: string) {
  const db = await getDb();
  const [c] = await db.select().from(s.oauthClients).where(eq(s.oauthClients.id, clientId));
  return c ?? null;
}

export async function validateAuthorize(q: { client_id?: string; redirect_uri?: string; response_type?: string; code_challenge?: string; code_challenge_method?: string }) {
  const c = q.client_id ? await getClient(q.client_id) : null;
  if (!c) throw new OAuthError("invalid_client", "Unknown client");
  if (!q.redirect_uri || !c.redirectUris.includes(q.redirect_uri)) throw new OAuthError("invalid_request", "redirect_uri does not match the registered ones");
  if (q.response_type !== "code") throw new OAuthError("unsupported_response_type", "Only response_type=code is supported");
  if (!q.code_challenge || q.code_challenge_method !== "S256") throw new OAuthError("invalid_request", "PKCE with S256 is required");
  return c;
}

export async function issueCode(p: { clientId: string; userId: string; workspaceId: string; redirectUri: string; codeChallenge: string; scope?: string | null }) {
  const db = await getDb();
  const code = randomHex(24);
  await db.insert(s.oauthCodes).values({ codeHash: sha256(code), clientId: p.clientId, userId: p.userId, workspaceId: p.workspaceId, redirectUri: p.redirectUri, codeChallenge: p.codeChallenge, scope: p.scope ?? null, expiresAt: new Date(Date.now() + 5 * 60_000) });
  return code;
}

async function tokensFor(clientId: string, userId: string, workspaceId: string) {
  const db = await getDb();
  const client = await getClient(clientId);
  const { secret, keyId } = await issueApiKeyWithId(workspaceId, userId, `${client?.name ?? "MCP client"} (connector)`, "oauth", new Date(Date.now() + ACCESS_TTL * 1000));
  const refresh = `cwr_${randomHex(32)}`;
  await db.insert(s.oauthRefreshTokens).values({ hash: sha256(refresh), clientId, apiKeyId: keyId, expiresAt: new Date(Date.now() + REFRESH_TTL * 1000) });
  return { access_token: secret, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token: refresh, scope: "citewise" };
}

export async function token(form: URLSearchParams) {
  const db = await getDb();
  const grant = form.get("grant_type");
  const clientId = form.get("client_id") ?? "";
  if (grant === "authorization_code") {
    const code = form.get("code") ?? "";
    const verifier = form.get("code_verifier") ?? "";
    const [row] = await db.select().from(s.oauthCodes).where(eq(s.oauthCodes.codeHash, sha256(code)));
    if (!row || row.usedAt || row.expiresAt < new Date()) throw new OAuthError("invalid_grant", "The code is invalid, used or expired");
    if (row.clientId !== clientId || row.redirectUri !== form.get("redirect_uri")) throw new OAuthError("invalid_grant", "client_id or redirect_uri does not match");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    if (challenge !== row.codeChallenge) throw new OAuthError("invalid_grant", "PKCE verification failed");
    const used = await db.update(s.oauthCodes).set({ usedAt: new Date() }).where(and(eq(s.oauthCodes.codeHash, row.codeHash), isNull(s.oauthCodes.usedAt))).returning({ h: s.oauthCodes.codeHash });
    if (!used.length) throw new OAuthError("invalid_grant", "The code was already used");
    return tokensFor(row.clientId, row.userId, row.workspaceId);
  }
  if (grant === "refresh_token") {
    const rt = form.get("refresh_token") ?? "";
    const [row] = await db.select({ r: s.oauthRefreshTokens, k: s.apiKeys }).from(s.oauthRefreshTokens).innerJoin(s.apiKeys, eq(s.apiKeys.id, s.oauthRefreshTokens.apiKeyId)).where(eq(s.oauthRefreshTokens.hash, sha256(rt)));
    if (!row || row.r.clientId !== clientId) throw new OAuthError("invalid_grant", "The refresh token is invalid or expired");
    // A refresh token is used once. Seeing a rotated one again means two
    // parties hold it, so every token this client has for the person ends.
    if (row.r.revokedAt) {
      await revokeFamily(row.r.clientId, row.k.userId);
      throw new OAuthError("invalid_grant", "This refresh token was already used. Connect again.");
    }
    if (row.r.expiresAt < new Date()) throw new OAuthError("invalid_grant", "The refresh token is invalid or expired");
    // Rotation: the old refresh token and access key stop working. A key
    // revoked by a person in settings ends the connection for good.
    if (row.k.revokedAt && (!row.k.expiresAt || row.k.expiresAt > new Date())) throw new OAuthError("invalid_grant", "Access was revoked");
    const rotated = await db.update(s.oauthRefreshTokens).set({ revokedAt: new Date() }).where(and(eq(s.oauthRefreshTokens.hash, row.r.hash), isNull(s.oauthRefreshTokens.revokedAt))).returning({ h: s.oauthRefreshTokens.hash });
    if (!rotated.length) {
      await revokeFamily(row.r.clientId, row.k.userId);
      throw new OAuthError("invalid_grant", "This refresh token was already used. Connect again.");
    }
    await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(eq(s.apiKeys.id, row.k.id));
    return tokensFor(row.r.clientId, row.k.userId, row.k.workspaceId);
  }
  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token");
}

async function revokeFamily(clientId: string, userId: string) {
  const db = await getDb();
  const keys = db.select({ id: s.apiKeys.id }).from(s.apiKeys).where(and(eq(s.apiKeys.userId, userId), eq(s.apiKeys.kind, "oauth")));
  const family = await db.select({ hash: s.oauthRefreshTokens.hash, apiKeyId: s.oauthRefreshTokens.apiKeyId }).from(s.oauthRefreshTokens).where(and(eq(s.oauthRefreshTokens.clientId, clientId), inArray(s.oauthRefreshTokens.apiKeyId, keys)));
  if (!family.length) return;
  const now = new Date();
  await db.update(s.oauthRefreshTokens).set({ revokedAt: now }).where(inArray(s.oauthRefreshTokens.hash, family.map((f) => f.hash)));
  await db.update(s.apiKeys).set({ revokedAt: now }).where(and(inArray(s.apiKeys.id, family.map((f) => f.apiKeyId)), isNull(s.apiKeys.revokedAt)));
  console.warn(`[oauth] refresh token reuse for client ${clientId}; revoked ${family.length} tokens`);
}

// Registration is open to anyone, so clients that never finish a sign-in
// within a day are removed.
export async function purgeUnusedClients() {
  const db = await getDb();
  const cutoff = new Date(Date.now() - 86_400_000);
  await db
    .delete(s.oauthClients)
    .where(
      and(
        lt(s.oauthClients.createdAt, cutoff),
        notExists(db.select({ x: s.oauthRefreshTokens.hash }).from(s.oauthRefreshTokens).where(eq(s.oauthRefreshTokens.clientId, s.oauthClients.id))),
        notExists(db.select({ x: s.oauthCodes.codeHash }).from(s.oauthCodes).where(and(eq(s.oauthCodes.clientId, s.oauthClients.id), isNull(s.oauthCodes.usedAt), gt(s.oauthCodes.expiresAt, new Date())))),
      ),
    );
}

export async function revoke(tokenValue: string) {
  const db = await getDb();
  if (tokenValue.startsWith("cwr_")) {
    const [row] = await db.select().from(s.oauthRefreshTokens).where(eq(s.oauthRefreshTokens.hash, sha256(tokenValue)));
    if (row) {
      await db.update(s.oauthRefreshTokens).set({ revokedAt: new Date() }).where(eq(s.oauthRefreshTokens.hash, row.hash));
      await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(eq(s.apiKeys.id, row.apiKeyId));
    }
  } else if (tokenValue.startsWith("sk_")) await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.hash, sha256(tokenValue)), eq(s.apiKeys.kind, "oauth")));
}

