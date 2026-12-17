import { BRAND, SITE_URL } from "@/lib/brand";
import { SERVICE_PLANS } from "@/lib/plans";
import { JsonLd } from "./json-ld";

// Describes the company, site and product to search engines and assistants.
// Only facts the homepage shows: the offers are the plans it lists.
export function homeStructuredData() {
  const org = { "@id": `${SITE_URL}/#organization` };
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
        offers: SERVICE_PLANS.map((p) => {
          const price = { price: String(p.monthly), priceCurrency: "CAD" };
          return {
            "@type": "Offer",
            name: p.name,
            url: `${SITE_URL}/pricing`,
            ...price,
            description: p.summary,
            priceSpecification: { "@type": "UnitPriceSpecification", ...price, unitCode: "MON", valueAddedTaxIncluded: false },
          };
        }),
      },
    ],
  };
}

export function StructuredData() {
  return <JsonLd data={homeStructuredData()} />;
}
