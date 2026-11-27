import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { listContacts } from "@/lib/outreach/contacts";
import { apolloConfigured, hunterConfigured, leadSearchConfigured } from "@/lib/outreach/leads";
import { CREDIT_COSTS } from "@/lib/plans";
import { Empty, Field, PageHeader, Panel, Status, inputClass, selectClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { CsvDrop } from "@/components/widgets";
import { Flash } from "@/components/flash";
import { contactsAdd, contactsBulk, contactsImport, leadsFind, leadsSearch } from "../../actions-outreach";
import { OutreachTabs } from "../tabs";

export const metadata = { title: "Contacts" };

const STATUS: Record<string, { tone: "green" | "red" | "amber" | "gray"; label: string }> = {
  valid: { tone: "green", label: "Verified" },
  invalid: { tone: "red", label: "Invalid" },
  risky: { tone: "amber", label: "Risky" },
  catch_all: { tone: "amber", label: "Catch-all" },
  unknown: { tone: "gray", label: "Not checked" },
};

export default async function Contacts({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const pageN = Math.max(0, Number(sp.page ?? 0));
  const [{ rows, total }, cmps] = await Promise.all([
    listContacts(session.workspaceId, { q: sp.q, tag: sp.tag, status: sp.status, limit: 100, offset: pageN * 100 }),
    db.select({ id: s.campaigns.id, name: s.campaigns.name }).from(s.campaigns).where(eq(s.campaigns.projectId, projectId)).orderBy(desc(s.campaigns.createdAt)),
  ]);
  const vendor = hunterConfigured() ? "Hunter" : apolloConfigured() ? "Apollo" : null;

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Contacts"
        sub={`People you can reach, shared across the workspace. ${total.toLocaleString()} in total.`}
        actions={
          <a href="/api/exports/contacts" className="h-8 px-3 inline-flex items-center rounded-[6px] border border-line-strong bg-card hover:bg-raised text-[13px] font-medium">
            Export CSV
          </a>
        }
      />
      <OutreachTabs projectId={projectId} current="contacts" />

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="grid grid-cols-1 gap-3 min-w-0">
          <form className="flex flex-wrap gap-2" action={`/p/${projectId}/outreach/contacts`}>
            <input name="q" defaultValue={sp.q} placeholder="Search name, email, company, title" className={inputClass + " max-w-[320px]"} />
            <select name="status" defaultValue={sp.status ?? ""} className={selectClass + " max-w-[160px]"}>
              <option value="">Any address</option>
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            {sp.campaign && <input type="hidden" name="campaign" value={sp.campaign} />}
            <SubmitButton size="md">Filter</SubmitButton>
          </form>

          <form action={contactsBulk.bind(null, projectId)}>
            <Panel
              pad={false}
              title="People"
              meta={total > 100 ? `${pageN * 100 + 1} to ${Math.min(total, pageN * 100 + 100)} of ${total.toLocaleString()}` : undefined}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <select name="campaignId" defaultValue={sp.campaign ?? ""} className={selectClass + " h-7 text-[12px] max-w-[180px]"} aria-label="Campaign">
                    <option value="">Campaign</option>
                    {cmps.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <SubmitButton size="sm" name="op" value="campaign">
                    Add to campaign
                  </SubmitButton>
                  <SubmitButton size="sm" variant="ghost" name="op" value="verify">
                    Verify
                  </SubmitButton>
                  <SubmitButton size="sm" variant="ghost" name="op" value="enrich">
                    Find emails
                  </SubmitButton>
                  <SubmitButton size="sm" variant="ghost" name="op" value="delete" confirm="Delete the selected contacts?">
                    Delete
                  </SubmitButton>
                </div>
              }
            >
              {rows.length ? (
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th className="w-8">
                          <span className="sr-only">Select</span>
                        </th>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Company</th>
                        <th>Title</th>
                        <th>Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <input type="checkbox" name="ids" value={c.id} className="accent-[#1b1b18]" aria-label={`Select ${c.email ?? c.firstName}`} />
                          </td>
                          <td className="whitespace-nowrap">
                            {[c.firstName, c.lastName].filter(Boolean).join(" ") || <span className="text-ink-3">No name</span>}
                            {c.linkedinUrl && (
                              <a href={c.linkedinUrl} target="_blank" rel="noreferrer" className="ml-2 text-[12px] text-ink-3 hover:text-ink">
                                LinkedIn
                              </a>
                            )}
                          </td>
                          <td>
                            <span className="text-[13px]">{c.email ?? <span className="text-ink-3">none</span>}</span>
                            {c.email && (
                              <div>
                                <Status tone={STATUS[c.emailStatus].tone}>{STATUS[c.emailStatus].label}</Status>
                              </div>
                            )}
                          </td>
                          <td>{c.company ?? c.domain ?? ""}</td>
                          <td className="text-[13px] text-ink-2">{c.title ?? ""}</td>
                          <td className="text-[12px] text-ink-3">
                            {c.source.replace("_", " ")}
                            {c.tags.length ? `, ${c.tags.join(", ")}` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title={sp.q || sp.status ? "No contacts match" : "No contacts yet"} body={sp.q || sp.status ? "Clear the filter to see everyone." : "Import a CSV, look someone up, or search for leads at the companies you want to reach."} />
              )}
              {total > 100 && (
                <div className="px-4 py-3 border-t border-line flex justify-between text-[12px]">
                  {pageN > 0 ? <Link href={`?${new URLSearchParams({ ...(sp as Record<string, string>), page: String(pageN - 1) })}`}>Previous</Link> : <span />}
                  {(pageN + 1) * 100 < total && <Link href={`?${new URLSearchParams({ ...(sp as Record<string, string>), page: String(pageN + 1) })}`}>Next</Link>}
                </div>
              )}
            </Panel>
          </form>
        </div>

        <div className="grid gap-4">
          <Panel title="Import">
            <form action={contactsImport.bind(null, projectId)} className="grid gap-2">
              <CsvDrop name="csv" />
              <input name="tags" placeholder="Tags for everyone in this file (optional)" className={inputClass} />
              <p className="text-[12px] text-ink-3">Columns like email, first name, last name, company, website, title and LinkedIn are recognized. Existing contacts are updated by email.</p>
              <div className="flex justify-end">
                <SubmitButton pendingText="Importing">Import</SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel title="Find a person" meta={vendor ? `via ${vendor}` : undefined}>
            {leadSearchConfigured() ? (
              <form action={leadsFind.bind(null, projectId)} className="grid gap-2">
                <input name="name" required placeholder="Full name" className={inputClass} />
                <div className="grid grid-cols-2 gap-2">
                  <input name="company" placeholder="Company" className={inputClass} />
                  <input name="domain" placeholder="company.com" className={inputClass} />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-ink-3">{CREDIT_COSTS.lead_verified_email} credits if a verified email is found</span>
                  <SubmitButton pendingText="Looking up">Look up</SubmitButton>
                </div>
              </form>
            ) : (
              <p className="text-[13px] text-ink-2">Needs a lead data vendor: set HUNTER_API_KEY (find and verify emails) or APOLLO_API_KEY (people search with LinkedIn).</p>
            )}
          </Panel>

          <Panel title="Lead search">
            {leadSearchConfigured() ? (
              <form action={leadsSearch.bind(null, projectId)} className="grid gap-2">
                <Field label="Company domains" hint="Comma separated">
                  <input name="domains" placeholder="smallstudio.example, thefreelancebrief.example" className={inputClass} />
                </Field>
                <Field label="Job titles">
                  <input name="titles" placeholder="editor, content lead" className={inputClass} />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <input name="limit" type="number" min={1} max={100} defaultValue={25} className={inputClass} aria-label="How many" />
                  <input name="tags" placeholder="Tag" className={inputClass} />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-ink-3">{CREDIT_COSTS.lead_verified_email} credits per verified email saved</span>
                  <SubmitButton pendingText="Searching">Search and save</SubmitButton>
                </div>
              </form>
            ) : (
              <p className="text-[13px] text-ink-2">Same vendor as above. Apollo searches by title across companies; Hunter lists people at given domains.</p>
            )}
          </Panel>

          <Panel title="Add one">
            <form action={contactsAdd.bind(null, projectId)} className="grid gap-2">
              <input name="email" type="email" placeholder="Email" className={inputClass} />
              <div className="grid grid-cols-2 gap-2">
                <input name="firstName" placeholder="First name" className={inputClass} />
                <input name="lastName" placeholder="Last name" className={inputClass} />
                <input name="company" placeholder="Company" className={inputClass} />
                <input name="title" placeholder="Title" className={inputClass} />
              </div>
              <div className="flex justify-end">
                <SubmitButton>Save contact</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
