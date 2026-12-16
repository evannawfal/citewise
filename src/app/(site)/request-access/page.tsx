import { Band, TextLink } from "@/components/site/frame";
import { RequestForm } from "./form";

export const metadata = { title: "Request access", description: "Ask for a Vayl account. Accounts open a few at a time: send your website and work email, and sign in with Google once approved.", alternates: { canonical: "/request-access" } };

export default async function RequestAccess({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return (
    <Band>
      <div className="grid lg:grid-cols-2">
        <div className="px-5 pt-16 sm:px-10 sm:pt-24 lg:pb-24">
          <h1 className="max-w-[14ch] text-balance text-[40px] font-medium leading-[1.04] tracking-[-0.04em] sm:text-[56px]">Request access to Vayl</h1>
          {from === "signin" && (
            <p role="status" className="mt-6 max-w-[46ch] border border-line-strong bg-raised p-4 text-[16px] leading-[24px]">
              That Google account does not have access yet. Request it here, or sign in with the address you were approved or invited with.
            </p>
          )}
          <p className="mt-6 max-w-[44ch] text-[18px] leading-[28px] text-ink-2">We are opening accounts a few at a time. Once yours is approved, you enter your website, check the suggested questions and run the first scan.</p>
          <div className="mt-4">
            <TextLink href="/signin">Sign in to an approved account</TextLink>
          </div>
        </div>
        <div className="border-dashed border-line-strong px-5 py-12 sm:px-10 sm:py-24 lg:border-l">
          <RequestForm />
        </div>
      </div>
    </Band>
  );
}
