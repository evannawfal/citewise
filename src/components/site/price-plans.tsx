import { SiteLink } from "./frame";
import { cad, SERVICE_PLANS } from "@/lib/plans";

export function PricePlans() {
  return (
    <div className="site-rule grid divide-y divide-dashed divide-line-strong lg:grid-cols-2 lg:divide-x lg:divide-y-0">
      {SERVICE_PLANS.map((p) => (
        <div key={p.id} className="flex min-w-0 flex-col px-5 py-10 sm:px-10 sm:py-14">
          <h3 className="text-[22px] font-medium leading-[28px] tracking-[-0.02em]">{p.name}</h3>
          <p className="mt-6 text-[52px] font-medium leading-none tracking-[-0.045em] tabular-nums sm:text-[64px]">{cad(p.monthly)}</p>
          <p className="mt-3 text-[16px] text-ink-2">a month, before tax</p>
          <p className="mt-6 max-w-[42ch] text-[18px] leading-[26px]">{p.summary}</p>
          <ul className="mb-10 mt-6 border-t border-line">
            {p.includes.map((x) => (
              <li key={x} className="border-b border-line py-3 text-[16px] leading-[24px] text-ink-2">
                {x}
              </li>
            ))}
          </ul>
          <div className="mt-auto">
            <SiteLink href="/request-access">Request access</SiteLink>
          </div>
        </div>
      ))}
    </div>
  );
}
