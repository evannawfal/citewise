import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Who may sign in, and which workspace they land in, on a real (embedded)
// database. No email is sent: the mail variables are unset.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vayl-access-"));

process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
delete process.env.RESEND_API_KEY;
process.env.ACCESS_ADMINS = "boss@team.example, Second@Team.example";
process.env.TEAM_WORKSPACE = "1";
process.env.SITE_PASSWORD = "team-password";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const request = async (email: string) => {
  const { getDb, schema: s } = await import("@/db");
  const db = await getDb();
  const [row] = await db.select().from(s.accessRequests).where(eq(s.accessRequests.email, email));
  return row;
};

describe("access by request", () => {
  it("lets admins in and keeps strangers out", async () => {
    const { canSignIn } = await import("@/lib/access");
    expect(await canSignIn("BOSS@team.example")).toBe(true);
    expect(await canSignIn("second@team.example")).toBe(true);
    expect(await canSignIn("stranger@other.example")).toBe(false);
  }, 60_000);

  it("lets a person in only after an admin approves them", async () => {
    const { canSignIn, decide, requestAccess } = await import("@/lib/access");
    await requestAccess({ email: "Ana@Shop.example", name: "Ana", website: "shop.example" });
    expect(await canSignIn("ana@shop.example")).toBe(false);
    const row = await request("ana@shop.example");
    await expect(decide(row.id, "ana@shop.example", "approved")).rejects.toThrow();
    expect(await decide(row.id, "boss@team.example", "approved")).toEqual({ email: "ana@shop.example", emailed: false });
    expect(await canSignIn("ana@shop.example")).toBe(true);
  });

  it("does not reopen a declined request when the person asks again", async () => {
    const { canSignIn, decide, requestAccess } = await import("@/lib/access");
    await requestAccess({ email: "no@shop.example", name: "No", website: "no.example" });
    await decide((await request("no@shop.example")).id, "boss@team.example", "declined");
    await requestAccess({ email: "no@shop.example", name: "Changed", website: "no.example" });
    const row = await request("no@shop.example");
    expect([row.status, row.name]).toEqual(["declined", "No"]);
    expect(await canSignIn("no@shop.example")).toBe(false);
  });

  it("accepts a live invite link, and no other path", async () => {
    const { canSignIn } = await import("@/lib/access");
    const { createInvite } = await import("@/lib/team");
    const { ensureWorkspace, findOrCreateUser } = await import("@/lib/auth");
    const owner = await findOrCreateUser("owner@client.example");
    const wid = await ensureWorkspace(owner.id, "Client");
    const open = new URL(await createInvite(wid, { userId: owner.id, role: "owner" }, { role: "member" })).pathname;
    const named = new URL(await createInvite(wid, { userId: owner.id, role: "owner" }, { role: "member", email: "mate@client.example" })).pathname;
    expect(await canSignIn("guest@else.example", open)).toBe(true);
    expect(await canSignIn("guest@else.example", named)).toBe(false);
    expect(await canSignIn("mate@client.example")).toBe(true);
    expect(await canSignIn("guest@else.example", "/invite/abc123")).toBe(false);
    expect(await canSignIn("guest@else.example", "/p/x")).toBe(false);
  });
});

describe("workspaces", () => {
  it("shares the team workspace with the team and never with an approved outsider", async () => {
    const { ensureWorkspace, findOrCreateUser } = await import("@/lib/auth");
    const team = (await Promise.all(["boss@team.example", "second@team.example"].map((e) => findOrCreateUser(e)))).map((u) => u.id);
    const shared = await ensureWorkspace(team[0], "Team", { team: true });
    expect(await ensureWorkspace(team[1], "Team", { team: true })).toBe(shared);
    const outsider = await findOrCreateUser("ana@shop.example");
    const own = await ensureWorkspace(outsider.id, "My workspace");
    expect(own).not.toBe(shared);
  });
});

describe("the team password", () => {
  it("leaves the public site open and the app closed", async () => {
    const { gateExempt, validGateCookie, validSession } = await import("@/lib/gate");
    for (const p of ["/", "/pricing", "/product/tracking", "/request-access", "/signin", "/api/auth/google/callback"]) expect(gateExempt(p), p).toBe(true);
    for (const p of ["/p/prj_1", "/onboarding", "/admin/access", "/api/files/x", "/api/dev/login", "/pricing/x"]) expect(gateExempt(p), p).toBe(false);
    expect(await validGateCookie(undefined)).toBe(false);
    expect(await validSession("made-up")).toBe(false);
  });
});
