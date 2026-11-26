import { Tabs } from "@/components/ui";

export function OutreachTabs({ projectId, current, drafts }: { projectId: string; current: "campaigns" | "contacts" | "inbox" | "inboxes"; drafts?: number }) {
  const b = `/p/${projectId}/outreach`;
  return (
    <Tabs
      current={`${b}/${current}`}
      items={[
        { href: `${b}/campaigns`, label: "Campaigns", count: drafts },
        { href: `${b}/contacts`, label: "Contacts" },
        { href: `${b}/inbox`, label: "Inbox" },
        { href: `${b}/inboxes`, label: "Sending inboxes" },
      ]}
    />
  );
}
