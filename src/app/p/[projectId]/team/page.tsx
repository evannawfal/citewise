import { and, desc, eq, isNull } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { canManage, members, myWorkspaces } from "@/lib/team";
import { Field, Notice, PageHeader, Panel, Tag, fmtDate, inputClass, selectClass } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { teamInvite, teamLeave, teamRemove, teamRename, teamRevokeInvite, teamSetRole, teamTransfer, workspaceCreate, workspaceSwitch } from "../actions-workspace";

export const metadata = { title: "Team" };

const ROLE: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member" };

export default async function Team({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [people, [ws], invites, mine] = await Promise.all([
    members(session.workspaceId),
    db.select().from(s.workspaces).where(eq(s.workspaces.id, session.workspaceId)),
    db.select().from(s.invites).where(and(eq(s.invites.workspaceId, session.workspaceId), isNull(s.invites.revokedAt))).orderBy(desc(s.invites.createdAt)),
    myWorkspaces(session.userId),
  ]);
  const manage = canManage(session.role);

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Team" sub={`Everyone in ${ws.name} sees the same projects, plan and credits. Owners and admins invite people and change roles; only the owner manages billing.`} />
      {sp.invite && (
        <div className="mb-4">
          <Notice tone="warn">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                Invite link: <code className="font-mono text-[12px] break-all">{sp.invite}</code>
              </span>
              <CopyButton text={sp.invite} size="sm" label="Copy link" />
            </div>
          </Notice>
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <Panel title="Members" meta={`${people.length}`} pad={false}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Joined</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.userId}>
                  <td>
                    {p.name ?? p.email}
                    <div className="text-[12px] text-ink-3">
                      {p.email}
                      {p.userId === session.userId ? ", you" : ""}
                    </div>
                  </td>
                  <td>
                    {manage && p.role !== "owner" && p.userId !== session.userId ? (
                      <form action={teamSetRole.bind(null, projectId, p.userId)} className="flex gap-1">
                        <select name="role" defaultValue={p.role} className={selectClass + " h-7 text-[12px] w-[110px]"} aria-label="Role">
                          <option value="admin">Admin</option>
                          <option value="member">Member</option>
                        </select>
                        <SubmitButton size="sm" variant="ghost">
                          Save
                        </SubmitButton>
                      </form>
                    ) : (
                      <span className="text-[13px]">{ROLE[p.role]}</span>
                    )}
                  </td>
                  <td className="text-[12px] text-ink-3 tnum">{fmtDate(p.joinedAt)}</td>
                  <td className="text-right">
                    {manage && p.role !== "owner" && p.userId !== session.userId && (
                      <form action={teamRemove.bind(null, projectId, p.userId)}>
                        <SubmitButton size="sm" variant="ghost" confirm={`Remove ${p.email}? Their API keys stop working.`}>
                          Remove
                        </SubmitButton>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {invites.length > 0 && (
            <div className="border-t border-line px-4 py-3 grid gap-1.5">
              <p className="text-[12px] text-ink-3">Open invites</p>
              {invites.map((i) => (
                <div key={i.id} className="flex items-center justify-between gap-2 text-[13px]">
                  <span>
                    {i.email ?? "Shareable link"} <Tag>{ROLE[i.role]}</Tag> <span className="text-[12px] text-ink-3">{i.email ? (i.uses ? "used" : `expires ${fmtDate(i.expiresAt)}`) : `${i.uses} joined`}</span>
                  </span>
                  {manage && (
                    <form action={teamRevokeInvite.bind(null, projectId, i.id)}>
                      <SubmitButton size="sm" variant="ghost">
                        Revoke
                      </SubmitButton>
                    </form>
                  )}
                </div>
              ))}
            </div>
          )}
        </Panel>

        <div className="grid gap-4">
          {manage && (
            <Panel title="Invite">
              <form action={teamInvite.bind(null, projectId)} className="grid gap-2">
                <Field label="Email" hint="Leave empty for a shareable link anyone can use. Making a new link revokes the old one.">
                  <input name="email" type="email" placeholder="teammate@company.com" className={inputClass} />
                </Field>
                <div className="flex gap-2">
                  <select name="role" defaultValue="member" className={selectClass} aria-label="Role">
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                  <SubmitButton variant="primary">Create invite</SubmitButton>
                </div>
              </form>
            </Panel>
          )}
          {manage && (
            <Panel title="Workspace">
              <form action={teamRename.bind(null, projectId)} className="flex gap-2">
                <input name="name" defaultValue={ws.name} className={inputClass} aria-label="Workspace name" />
                <SubmitButton>Rename</SubmitButton>
              </form>
              {session.role === "owner" && people.length > 1 && (
                <form action={teamTransfer.bind(null, projectId)} className="mt-3 pt-3 border-t border-line grid gap-2">
                  <p className="text-[12px] text-ink-2">Transfer ownership. You become an admin.</p>
                  <div className="flex gap-2">
                    <select name="userId" className={selectClass} aria-label="New owner">
                      {people
                        .filter((p) => p.userId !== session.userId)
                        .map((p) => (
                          <option key={p.userId} value={p.userId}>
                            {p.email}
                          </option>
                        ))}
                    </select>
                    <SubmitButton variant="danger" confirm="Transfer ownership? Only the new owner can manage billing.">
                      Transfer
                    </SubmitButton>
                  </div>
                </form>
              )}
            </Panel>
          )}
          <Panel title="Your workspaces">
            <ul className="grid gap-1.5">
              {mine.map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-2 text-[13px]">
                  <span>
                    {w.name} <span className="text-[12px] text-ink-3">{ROLE[w.role]}</span>
                  </span>
                  {w.id === session.workspaceId ? (
                    <span className="text-[12px] text-ink-3">Current</span>
                  ) : (
                    <form action={workspaceSwitch.bind(null, projectId)}>
                      <input type="hidden" name="workspaceId" value={w.id} />
                      <SubmitButton size="sm" variant="ghost">
                        Switch
                      </SubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            <form action={workspaceCreate.bind(null, projectId)} className="mt-3 pt-3 border-t border-line flex gap-2">
              <input name="name" placeholder="New workspace name" className={inputClass} />
              <SubmitButton>Create</SubmitButton>
            </form>
            {session.role !== "owner" && (
              <form action={teamLeave.bind(null, projectId)} className="mt-3 pt-3 border-t border-line flex justify-end">
                <SubmitButton size="sm" variant="danger" confirm={`Leave ${ws.name}?`}>
                  Leave this workspace
                </SubmitButton>
              </form>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
