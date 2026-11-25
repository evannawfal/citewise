import type { schema } from "@/db";
import { appUrl } from "@/lib/notify";

type Action = typeof schema.actions.$inferSelect;

const KIND_TASK: Record<Action["kind"], string> = {
  new_page: "Write and publish a new page on our site.",
  page_edit: "Edit an existing page on our site.",
  technical: "Make a technical change to our site.",
  outreach: "Draft an outreach email to get us included on a third-party page.",
  community: "Draft a helpful reply for a community thread.",
};

// Instructions any coding or writing agent can follow, ending with how to
// report the work done (no API key needed for the completion link).
export function buildAgentPrompt(a: Action, ctx: { brandName: string; domain: string; positioning?: string | null; tone?: string | null; facts: { label: string; value: string }[]; prompts: string[]; repoHint?: string | null }) {
  const lines = [
    `# ${a.title}`,
    "",
    `Task: ${KIND_TASK[a.kind]}`,
    `Company: ${ctx.brandName} (${ctx.domain})${ctx.positioning ? `. ${ctx.positioning}` : ""}`,
    "",
    "## Why",
    a.why,
    ...(a.details.length ? ["", "## Details", ...a.details.map((d) => `- ${d}`)] : []),
    ...(ctx.prompts.length ? ["", "## Buyer questions this should move", ...ctx.prompts.map((p) => `- ${p}`)] : []),
    ...(a.targetUrl ? ["", `## Target`, a.targetUrl] : []),
    ...(a.evidence.urls.length ? ["", "## Sources AI assistants cite for this", ...a.evidence.urls.slice(0, 8).map((u) => `- ${u}`)] : []),
    ...(ctx.facts.length ? ["", "## Facts you may state (do not invent others)", ...ctx.facts.map((f) => `- ${f.label}: ${f.value}`)] : []),
    ...(ctx.tone ? ["", "## Voice", ctx.tone] : []),
    "",
    "## Rules",
    "- Make every factual claim checkable; mark anything you could not verify for human review.",
    "- Write for the buyer asking the questions above, not for search engines.",
    a.kind === "new_page" || a.kind === "page_edit" || a.kind === "technical"
      ? `- Work on a new branch and open a pull request${ctx.repoHint ? ` in ${ctx.repoHint}` : ""}. Do not merge it.`
      : "- Return the draft for a person to send. Do not send it yourself.",
    "",
    "## When you are done",
    `POST ${appUrl(`/api/v1/action-completions/${a.completionToken}`)} with JSON {"url": "<the page or PR URL>"} to report it done.`,
  ];
  return lines.join("\n");
}
