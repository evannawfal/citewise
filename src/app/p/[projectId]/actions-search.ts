"use server";

import { str, guard } from "@/lib/action-helpers";

// --- Search Console --------------------------------------------------------------
export async function gscPickSite(pid: string, fd: FormData) {
  return guard(pid, "/search", async () => {
    const g = await import("@/lib/gsc");
    await g.connectSite(pid, str(fd, "connectionId"), str(fd, "siteUrl"));
    return g.syncSearchConsole(pid);
  }, (r) => `Synced ${r.rows.toLocaleString()} queries.`);
}

export async function gscSync(pid: string) {
  return guard(pid, "/search", async () => (await import("@/lib/gsc")).syncSearchConsole(pid), (r) => `Synced ${r.rows.toLocaleString()} queries.`);
}

// --- Prompt suggestions ------------------------------------------------------------
export async function suggestPrompts(pid: string, fd: FormData) {
  return guard(pid, "/prompts", async () => (await import("@/lib/services/suggestions")).startSuggestions(pid, Number(str(fd, "count")) || 10), "Researching prompts. Suggestions appear below when ready.");
}
