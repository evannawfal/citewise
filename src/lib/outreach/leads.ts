import type { EmailStatus } from "@/db/schema";

// Lead data vendors. Hunter finds and verifies work emails from a name and
// a company domain, and lists a domain's known people. Apollo searches
// people by title and company (it also returns LinkedIn profiles). Each is
// optional; the screens say which one is missing.

export const hunterConfigured = () => !!process.env.HUNTER_API_KEY;
export const apolloConfigured = () => !!process.env.APOLLO_API_KEY;
export const verifierConfigured = hunterConfigured;
export const leadSearchConfigured = () => hunterConfigured() || apolloConfigured();

export type Lead = {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  emailStatus: EmailStatus;
  title: string | null;
  company: string | null;
  domain: string | null;
  linkedinUrl: string | null;
  phone: string | null;
  location: string | null;
  provider: "hunter" | "apollo";
};

async function hunter<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
  const q = new URLSearchParams({ api_key: process.env.HUNTER_API_KEY! });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const res = await fetch(`https://api.hunter.io/v2/${path}?${q}`, { signal: AbortSignal.timeout(30_000) });
  if (res.status === 404) return { data: null } as T;
  if (!res.ok) throw new Error(`Hunter answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

const HUNTER_STATUS: Record<string, EmailStatus> = { valid: "valid", invalid: "invalid", accept_all: "catch_all", webmail: "valid", disposable: "invalid", unknown: "unknown" };

export async function verifyEmail(email: string): Promise<EmailStatus> {
  const r = await hunter<{ data: { status: string; result: string } | null }>("email-verifier", { email });
  if (!r.data) return "unknown";
  if (r.data.result === "risky" && r.data.status !== "accept_all") return "risky";
  return HUNTER_STATUS[r.data.status] ?? "unknown";
}

export async function findEmail(p: { firstName: string; lastName: string; domain: string }) {
  if (hunterConfigured()) {
    const r = await hunter<{ data: { email: string | null; score: number; verification?: { status: string } } | null }>("email-finder", { domain: p.domain, first_name: p.firstName, last_name: p.lastName });
    if (!r.data?.email) return null;
    const status = r.data.verification?.status ? (HUNTER_STATUS[r.data.verification.status] ?? "unknown") : await verifyEmail(r.data.email);
    return { email: r.data.email, score: r.data.score, status, provider: "hunter" as const };
  }
  if (apolloConfigured()) {
    const m = await apolloMatch({ first_name: p.firstName, last_name: p.lastName, domain: p.domain });
    return m?.email ? { email: m.email, score: null, status: m.emailStatus, provider: "apollo" as const } : null;
  }
  throw new Error("No lead data vendor is configured. Set HUNTER_API_KEY or APOLLO_API_KEY.");
}

// Look up one named person ("Find anyone").
export async function findPerson(p: { name: string; company?: string; domain?: string }): Promise<Lead | null> {
  const [firstName, ...rest] = p.name.trim().split(/\s+/);
  const lastName = rest.join(" ");
  const domain = p.domain ?? (p.company && !p.company.includes(" ") && p.company.includes(".") ? p.company : undefined);
  if (apolloConfigured()) {
    const m = await apolloMatch({ first_name: firstName, last_name: lastName, ...(domain ? { domain } : {}), ...(p.company ? { organization_name: p.company } : {}) });
    if (m) return m;
  }
  if (hunterConfigured() && domain) {
    const r = await findEmail({ firstName, lastName, domain });
    if (r) return { firstName, lastName, email: r.email, emailStatus: r.status, title: null, company: p.company ?? null, domain, linkedinUrl: null, phone: null, location: null, provider: "hunter" };
  }
  if (!leadSearchConfigured()) throw new Error("No lead data vendor is configured. Set HUNTER_API_KEY or APOLLO_API_KEY.");
  return null;
}

// Bulk lead search: people at companies, filtered by title or seniority.
export async function searchLeads(q: { domains?: string[]; titles?: string[]; seniority?: string[]; limit?: number }): Promise<Lead[]> {
  const limit = Math.min(q.limit ?? 25, 100);
  if (apolloConfigured()) {
    const res = await fetch("https://api.apollo.io/api/v1/mixed_people/search", {
      method: "POST",
      headers: { "x-api-key": process.env.APOLLO_API_KEY!, "content-type": "application/json", "cache-control": "no-cache" },
      body: JSON.stringify({ per_page: limit, page: 1, ...(q.titles?.length ? { person_titles: q.titles } : {}), ...(q.seniority?.length ? { person_seniorities: q.seniority } : {}), ...(q.domains?.length ? { q_organization_domains_list: q.domains } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Apollo answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as { people?: ApolloPerson[] };
    return (j.people ?? []).map(fromApollo);
  }
  if (hunterConfigured() && q.domains?.length) {
    const out: Lead[] = [];
    for (const domain of q.domains.slice(0, 10)) {
      const r = await hunter<{ data: { organization?: string; emails: { value: string; first_name: string | null; last_name: string | null; position: string | null; linkedin: string | null; phone_number: string | null; verification?: { status: string } }[] } | null }>("domain-search", {
        domain,
        limit: Math.min(limit, 100),
        seniority: q.seniority?.join(","),
      });
      for (const e of r.data?.emails ?? []) {
        if (q.titles?.length && !q.titles.some((t) => (e.position ?? "").toLowerCase().includes(t.toLowerCase()))) continue;
        out.push({ firstName: e.first_name, lastName: e.last_name, email: e.value, emailStatus: HUNTER_STATUS[e.verification?.status ?? "unknown"] ?? "unknown", title: e.position, company: r.data?.organization ?? null, domain, linkedinUrl: e.linkedin, phone: e.phone_number, location: null, provider: "hunter" });
      }
    }
    return out.slice(0, limit);
  }
  throw new Error(leadSearchConfigured() ? "Hunter searches by company domain. Give at least one domain." : "No lead data vendor is configured. Set APOLLO_API_KEY (people search) or HUNTER_API_KEY (search by domain).");
}

type ApolloPerson = { first_name?: string; last_name?: string; email?: string | null; email_status?: string | null; title?: string; linkedin_url?: string; city?: string; country?: string; organization?: { name?: string; primary_domain?: string }; phone_numbers?: { sanitized_number?: string }[] };

function fromApollo(p: ApolloPerson): Lead {
  return {
    firstName: p.first_name ?? null,
    lastName: p.last_name ?? null,
    email: p.email && !p.email.includes("email_not_unlocked") ? p.email : null,
    emailStatus: p.email_status === "verified" ? "valid" : p.email_status === "invalid" ? "invalid" : p.email_status ? "risky" : "unknown",
    title: p.title ?? null,
    company: p.organization?.name ?? null,
    domain: p.organization?.primary_domain ?? null,
    linkedinUrl: p.linkedin_url ?? null,
    phone: p.phone_numbers?.[0]?.sanitized_number ?? null,
    location: [p.city, p.country].filter(Boolean).join(", ") || null,
    provider: "apollo",
  };
}

async function apolloMatch(body: Record<string, string>): Promise<Lead | null> {
  const res = await fetch("https://api.apollo.io/api/v1/people/match", {
    method: "POST",
    headers: { "x-api-key": process.env.APOLLO_API_KEY!, "content-type": "application/json", "cache-control": "no-cache" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Apollo answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { person?: ApolloPerson | null };
  return j.person ? fromApollo(j.person) : null;
}
