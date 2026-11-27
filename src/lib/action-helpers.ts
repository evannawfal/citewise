import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProject } from "@/lib/auth";

// Shared by the project's server actions: each one checks the caller can
// open the project, runs, then redirects back with a flash message.

export const projectPath = (pid: string, sub = "") => `/p/${pid}${sub}`;
export const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
export const list = (v: string) => v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

export function done(pid: string, sub: string, msg?: string, tone: "ok" | "error" = "ok"): never {
  revalidatePath(projectPath(pid), "layout");
  const sep = sub.includes("?") ? "&" : "?";
  redirect(projectPath(pid, sub) + (msg ? `${sep}${tone === "ok" ? "ok" : "notice"}=${encodeURIComponent(msg)}` : ""));
}

export async function guard<T>(pid: string, sub: string | ((r: T) => string), fn: (ctx: Awaited<ReturnType<typeof requireProject>>) => Promise<T>, okMsg?: string | ((r: T) => string)): Promise<never> {
  const ctx = await requireProject(pid);
  let r: T;
  try {
    r = await fn(ctx);
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    done(pid, typeof sub === "string" ? sub : "", (e as Error).message, "error");
  }
  done(pid, typeof sub === "function" ? sub(r!) : sub, typeof okMsg === "function" ? okMsg(r!) : okMsg);
}
