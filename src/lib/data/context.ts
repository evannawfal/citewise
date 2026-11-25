import { and, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Matchable } from "@/lib/analyzer/match";
import { cleanDomain } from "@/lib/analyzer/urls";

export type ProjectContext = Awaited<ReturnType<typeof loadProjectContext>>;

// Everything the analyzer and research need about one project.
export async function loadProjectContext(projectId: string) {
  const db = await getDb();
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  if (!project) throw new Error(`Project ${projectId} not found`);
  const [brand] = await db.select().from(s.brands).where(eq(s.brands.projectId, projectId));
  const comps = await db.select().from(s.competitors).where(eq(s.competitors.projectId, projectId));
  const tracked = comps.filter((c) => c.status === "tracked");
  const ownedDomain = cleanDomain(project.domain);

  const brandName = brand?.name ?? project.name;
  // A product name without the brand in it ("Invoicing", "Payroll") is too
  // generic to match alone, so it only counts as "<Brand> <Product>".
  const productTerms = (brand?.products ?? []).map((p) => (p.toLowerCase().includes(brandName.toLowerCase()) ? p : `${brandName} ${p}`));
  const brandMatch: Matchable = {
    key: "brand",
    name: brandName,
    isBrand: true,
    terms: [brandName, ...(brand?.aliases ?? []), ...productTerms, ownedDomain].filter(Boolean),
    exclusions: brand?.exclusions ?? [],
  };
  const compMatches: Matchable[] = tracked.map((c) => ({
    key: c.id,
    name: c.name,
    isBrand: false,
    terms: [c.name, ...c.aliases, c.domain ? cleanDomain(c.domain) : ""].filter(Boolean),
    exclusions: [],
  }));
  const competitorDomains = new Map<string, string>();
  for (const c of tracked) if (c.domain) competitorDomains.set(cleanDomain(c.domain), c.id);

  return {
    project,
    brand: brand!,
    competitors: comps,
    tracked,
    ownedDomain,
    matchables: [brandMatch, ...compMatches],
    competitorDomains,
    nameOf: (key: string) => (key === "brand" ? brandMatch.name : (comps.find((c) => c.id === key)?.name ?? key)),
  };
}

export async function trackedCompetitorByName(projectId: string, name: string) {
  const db = await getDb();
  const [c] = await db
    .select()
    .from(s.competitors)
    .where(and(eq(s.competitors.projectId, projectId), eq(s.competitors.name, name)));
  return c;
}
