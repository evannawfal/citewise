import { Band } from "./frame";

export function Legal({ title, updated, sections }: { title: string; updated: string; sections: { h: string; p: string[] }[] }) {
  return (
    <Band>
      <div className="px-5 py-16 sm:px-10 sm:py-24">
        <h1 className="text-[40px] font-medium leading-[1.05] tracking-[-0.04em] sm:text-[56px]">{title}</h1>
        <p className="mt-4 font-mono text-[14px] text-ink-3">Last updated {updated}</p>
        <div className="mt-12 grid gap-10">
          {sections.map((s) => (
            <section key={s.h} className="grid gap-3 lg:grid-cols-[1fr_2fr] lg:gap-10">
              <h2 className="text-[20px] font-medium leading-[26px] tracking-[-0.015em]">{s.h}</h2>
              <div className="grid max-w-[68ch] gap-4 text-[17px] leading-[27px] text-ink-2">
                {s.p.map((x) => (
                  <p key={x}>{x}</p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </Band>
  );
}
