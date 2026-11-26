import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { llmJson } from "@/lib/llm";
import { loadProjectContext } from "@/lib/data/context";
import * as credits from "@/lib/credits";
import { CREDIT_COSTS } from "@/lib/plans";

// Carousel slideshows for TikTok and Instagram: a hook slide, a few slides
// of useful content, one soft mention of the product, and a caption. The
// slides render in the app at 1080x1350 and download as images.

const Out = z.object({
  hook: z.string().describe("First slide, under 12 words, makes someone stop scrolling without clickbait"),
  slides: z.array(z.object({ heading: z.string(), body: z.string() })).min(4).max(8),
  caption: z.string(),
  hashtags: z.array(z.string()).max(6),
});

export async function createSlideshow(projectId: string, topic: string, style: "light" | "dark" | "accent" = "light") {
  const ctx = await loadProjectContext(projectId);
  await credits.ensure(ctx.project.workspaceId, CREDIT_COSTS.slideshow);
  const out = await llmJson({
    name: "slideshow",
    tier: "smart",
    effort: "low",
    system:
      "You write short educational carousel slideshows for a company's TikTok and Instagram. Each slide teaches one concrete thing in under 30 words. Mention the company once, near the end, only where it helps. Use only the company facts given. No emoji, no hype words.",
    user: `Company: ${ctx.brand.name} (${ctx.ownedDomain}). ${ctx.brand.positioning ?? ""}\nAudience: ${ctx.brand.audience ?? "unknown"}\nFacts:\n${ctx.brand.facts.map((f) => `- ${f.label}: ${f.value}`).join("\n") || "(none)"}\n\nTopic: ${topic}`,
    schema: Out,
    projectId,
  });
  const db = await getDb();
  const sid = id("sld");
  await db.insert(s.slideshows).values({ id: sid, projectId, topic, hook: out.hook, slides: out.slides, caption: out.caption, hashtags: out.hashtags.map((h) => h.replace(/^#?/, "#")), style });
  await credits.charge(ctx.project.workspaceId, CREDIT_COSTS.slideshow, "Slideshow", sid, "slideshow");
  return sid;
}

export async function listSlideshows(projectId: string) {
  const db = await getDb();
  return db.select().from(s.slideshows).where(eq(s.slideshows.projectId, projectId)).orderBy(desc(s.slideshows.createdAt));
}
