import { Band, Cell, Closing, Opener, Say, TextLink } from "@/components/site/frame";
import { ApiFigure, Window } from "@/components/site/figures";
import { SITE_URL } from "@/components/site/url";
import { OPS } from "@/lib/api/ops";

export const metadata = { title: "Integrations", description: "Connect Vayl to Claude, ChatGPT, GitHub, Webflow, Slack, Search Console and your own code.", alternates: { canonical: "/product/integrations" } };

const GROUPS = [
  { name: "Publish", items: [["GitHub", "Pages and fixes as pull requests"], ["Webflow", "New items saved as drafts"]] },
  {
    name: "Talk to Vayl",
    items: [
      ["Slack", "Ask questions and get alerts in a direct message"],
      ["Discord", "The same, with a slash command"],
      ["Telegram and WhatsApp", "Chat with the agent from your phone"],
      ["Email", "Alerts with quiet hours, and questions by reply"],
    ],
  },
  {
    name: "Google",
    items: [
      ["Search Console", "Match search queries to the questions you track"],
      ["Gmail", "Send approved outreach from your own address"],
    ],
  },
  {
    name: "Build",
    items: [
      ["REST API", `${OPS.length} operations, described in an OpenAPI file`],
      ["Webhooks", "Signed events sent to your own endpoint"],
    ],
  },
];

export default function Integrations() {
  return (
    <>
      <Band>
        <Opener as="h1" title="Use Vayl where you already work" lead="Ask from a chat app, publish to your site, or build on the API." />
        <div className="site-rule">
          {GROUPS.map((g) => (
            <div key={g.name} className="grid gap-4 border-b border-dashed border-line-strong px-5 py-8 last:border-b-0 sm:px-10 lg:grid-cols-[1fr_2.4fr]">
              <h2 className="text-[22px] font-medium tracking-[-0.02em]">{g.name}</h2>
              <dl>
                {g.items.map(([k, v]) => (
                  <div key={k} className="grid gap-x-6 border-b border-line py-3 text-[17px] leading-[26px] last:border-b-0 sm:grid-cols-[220px_1fr]">
                    <dt>{k}</dt>
                    <dd className="text-ink-2">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </Band>
      <Band id="mcp" tone="raised">
        <Opener marked label="MCP" title="Give your agent the whole product" lead="Add Vayl to Claude, ChatGPT or any MCP client. You sign in and approve the connection, and you can revoke it at any time." />
        <div className="px-5 pb-20 sm:px-10">
          <Window title="MCP server address">
            <p className="break-all p-4 font-mono text-[15px] sm:p-6 sm:text-[20px]">{SITE_URL}/api/mcp</p>
          </Window>
        </div>
      </Band>
      <Band>
        <div className="grid lg:grid-cols-2">
          <Cell className="lg:py-20">
            <Say title="Or call it from your own code." size="lg">
              Create a key in the app and send it as a bearer token. The API covers what the app does, from answers to drafts.
            </Say>
            <div className="mt-4">
              <TextLink href="/api/v1/openapi.json">Open the OpenAPI file</TextLink>
            </div>
          </Cell>
          <Cell className="border-t border-dashed border-line-strong lg:border-l lg:border-t-0 lg:py-20">
            <ApiFigure base={SITE_URL} />
          </Cell>
        </div>
      </Band>
      <Closing title="Connect your first tool" />
    </>
  );
}
