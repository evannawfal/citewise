// The name, address and description of the product itself. Page metadata,
// structured data, the share image and the logo read them from here.
export const BRAND = {
  name: "Vayl",
  title: "Vayl: see and change what AI says about your company",
  description: "Vayl tracks how ChatGPT, Gemini, Google AI and other assistants answer your buyers' questions, finds the pages behind those answers, and drafts the fixes.",
  headline: "See what AI says about you, then change it",
};

// Server only: in the browser APP_URL is not defined
export const SITE_URL = (process.env.APP_URL || "https://tryvayl.com").replace(/\/$/, "");
