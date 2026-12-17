import { Band, Closing, Faq, Opener } from "@/components/site/frame";
import { PricePlans } from "@/components/site/price-plans";
import { cad, SERVICE_PLANS } from "@/lib/plans";

const [tracking, managed] = SERVICE_PLANS;

export const metadata = {
  title: "Pricing",
  description: `${cad(tracking.monthly)} a month for AI visibility tracking, an in-depth report and suggested changes, or ${cad(managed.monthly)} a month for us to do the work for you.`,
  alternates: { canonical: "/pricing" },
};

export default function Pricing() {
  return (
    <>
      <Band>
        <Opener as="h1" title="Do it yourself, or have us do it" lead="Both plans track what AI engines say about you. The difference is who makes the changes." />
        <PricePlans />
      </Band>
      <Band>
        <Opener title="Billing questions" />
        <Faq
          items={[
            { q: "Which currency are the prices in?", a: "Canadian dollars, a month, before tax." },
            { q: `Who makes the changes on the ${cad(tracking.monthly)} plan?`, a: "Your team does. We tell you what to change, and you decide what to use." },
            { q: `What do you do on the ${cad(managed.monthly)} plan?`, a: "We handle the tracking and analysis, map your site, and make the changes ourselves." },
          ]}
        />
      </Band>
      <Closing />
    </>
  );
}
