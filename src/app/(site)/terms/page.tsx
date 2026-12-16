import { Legal } from "@/components/site/legal";

export const metadata = { title: "Terms", description: "The terms for using Vayl: accounts, your content, AI output, payment and ending an account.", alternates: { canonical: "/terms" } };

export default function Terms() {
  return (
    <Legal
      title="Terms"
      updated="December 15, 2026"
      sections={[
        { h: "Using Vayl", p: ["You need an approved account. Keep your sign-in and API keys private, and make sure you are allowed to act for the company whose website you add."] },
        { h: "What you may not do", p: ["Do not use Vayl to send spam, post deceptive content, break the rules of a site you post to, or try to reach another customer's data."] },
        { h: "Your content", p: ["You keep the rights to what you add and to the drafts made for you. You give us permission to process it so the service can work."] },
        { h: "AI output", p: ["Answers are collected from third-party engines and can be wrong. Drafts are written by AI models. Check them before you publish or send them. We do not promise that an engine will name or recommend you."] },
        { h: "Payment", p: ["Paid plans renew each month until cancelled. Plan credits reset each month. Credits you buy separately do not expire."] },
        { h: "Ending an account", p: ["You can stop using Vayl at any time. We may suspend an account that breaks these terms or puts the service at risk."] },
        { h: "Liability", p: ["Vayl is provided as it is. To the extent the law allows, we are not liable for indirect losses, and our total liability is limited to what you paid in the three months before the claim."] },
      ]}
    />
  );
}
