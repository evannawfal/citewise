import { BRAND, SITE_URL } from "@/lib/brand";
import { DEFAULT_PLAN, quote } from "@/lib/plans";

// Describes the company, site and product to search engines and assistants.
// Only facts the homepage shows: the price is the one its calculator opens on.
export function homeStructuredData() {
  const org = { "@id": `${SITE_URL}/#organization` };
  const { monthly } = quote({ promptCap: DEFAULT_PLAN.promptCap, cadence: DEFAULT_PLAN.cadence, platformCount: DEFAULT_PLAN.platforms.length, credits: DEFAULT_PLAN.monthlyCredits, claude: DEFAULT_PLAN.claudeAddon });
  const price = { price: String(monthly), priceCurrency: "USD" };
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", ...org, name: BRAND.name, url: `${SITE_URL}/`, logo: `${SITE_URL}/icon.svg`, description: BRAND.description },
      { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: BRAND.name, url: `${SITE_URL}/`, publisher: org },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: BRAND.name,
        url: `${SITE_URL}/`,
        description: BRAND.description,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        publisher: org,
        offers: {
          "@type": "Offer",
          url: `${SITE_URL}/pricing`,
          ...price,
          description: `${DEFAULT_PLAN.promptCap} tracked questions asked weekly, with ${DEFAULT_PLAN.monthlyCredits.toLocaleString("en-US")} monthly credits. The price changes with questions, frequency and credits.`,
          priceSpecification: { "@type": "UnitPriceSpecification", ...price, unitCode: "MON", valueAddedTaxIncluded: false },
        },
      },
    ],
  };
}

export function StructuredData() {
  // "<" is escaped so no string can close the script tag
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(homeStructuredData()).replace(/</g, "\\u003c") }} />;
}
