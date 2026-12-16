"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { GATE_COOKIE, validGateCookie } from "@/lib/gate";
import { createSession, destroySession, emailSignInAllowed, findOrCreateUser, requireSession } from "@/lib/auth";
import { suggestSetup, type SetupSuggestionT } from "@/lib/services/onboarding";
import { createDemoProject, createProject } from "@/lib/services/projects";
import { createRun } from "@/lib/scans";
import { REAL_PLATFORMS } from "@/lib/platforms";

export async function signInWithEmail(_: unknown, fd: FormData) {
  if (!emailSignInAllowed()) return { error: "Email sign-in is turned off on this server." };
  // /signin is public, so the team password is checked here and not by the proxy
  if (!(await validGateCookie((await cookies()).get(GATE_COOKIE)?.value))) return { error: "Enter the team password first." };
  const email = String(fd.get("email") ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email address." };
  const user = await findOrCreateUser(email, String(fd.get("name") ?? "") || null);
  await createSession(user.id, { team: true });
  redirect(safeNext(String(fd.get("next") ?? "")));
}

// Only paths on this site: "//host" and full URLs would leave it
const safeNext = (n: string) => (n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/");

export async function signOut() {
  await destroySession();
  redirect("/signin");
}

export type SuggestState = { error?: string; note?: string | null; siteRead?: boolean; suggestion?: SetupSuggestionT; domain?: string; market?: string; locale?: string } | null;

export async function suggestProjectSetup(_: SuggestState, fd: FormData): Promise<SuggestState> {
  await requireSession();
  const domain = String(fd.get("domain") ?? "").trim();
  const market = String(fd.get("market") ?? "United States");
  const locale = String(fd.get("locale") ?? "en-US");
  if (!domain || !/\./.test(domain)) return { error: "Enter your website's domain, for example yourcompany.com." };
  try {
    const r = await suggestSetup({ domain, description: String(fd.get("description") ?? ""), market, count: Number(fd.get("count") ?? 50) });
    return { ...r, domain, market, locale };
  } catch (e) {
    return { error: `Setup suggestions failed: ${(e as Error).message}` };
  }
}

const CreateInput = z.object({
  name: z.string().min(1),
  domain: z.string().min(3),
  market: z.string(),
  locale: z.string(),
  description: z.string().optional(),
  audience: z.string().optional(),
  category: z.string().optional(),
  aliases: z.array(z.string()),
  products: z.array(z.string()),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  competitors: z.array(z.object({ name: z.string(), domain: z.string().optional() })),
  prompts: z.array(z.object({ text: z.string(), topic: z.string(), persona: z.enum(["discoverer", "buyer", "evaluator"]), intent: z.enum(["comparison", "alternatives", "use_case", "purchase", "awareness"]), scope: z.enum(["niche", "category"]).optional(), keyword: z.string().nullable().optional() })),
  platforms: z.array(z.enum(REAL_PLATFORMS.map((p) => p.id))).min(1).optional(),
  scanNow: z.boolean(),
});

export async function createProjectFromSetup(input: z.infer<typeof CreateInput>) {
  const sess = await requireSession();
  const p = CreateInput.parse(input);
  const pid = await createProject({ workspaceId: sess.workspaceId, ...p, prompts: p.prompts.map((x) => ({ ...x, source: "suggested" as const })) });
  if (p.scanNow) {
    let started: Awaited<ReturnType<typeof createRun>>;
    try {
      started = await createRun(pid, "onboarding");
    } catch (e) {
      redirect(`/p/${pid}/runs?notice=${encodeURIComponent((e as Error).message)}`);
    }
    const msg = `Scan started: collecting ${started.expectedTotal} answers, about ${started.expectedMinutes} ${started.expectedMinutes === 1 ? "minute" : "minutes"}. You can leave this page; it keeps going.`;
    redirect(`/p/${pid}?ok=${encodeURIComponent(msg)}`);
  }
  redirect(`/p/${pid}`);
}

export async function createDemo() {
  const sess = await requireSession();
  const pid = await createDemoProject(sess.workspaceId);
  redirect(`/p/${pid}`);
}
