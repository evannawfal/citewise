import type { ReactNode } from "react";

// `youCol` and `youRow` mark the column or row that is Vayl, the way the app marks your own
export function Table({ caption, head, rows, youCol, youRow, note, min = 620 }: { caption: string; head: string[]; rows: ReactNode[][]; youCol?: number; youRow?: number; note?: ReactNode; min?: number }) {
  return (
    <figure className="my-6">
      <div className="overflow-x-auto" role="region" aria-label={caption} tabIndex={0}>
        <table className="w-full text-left text-[15px] leading-[22px]" style={{ minWidth: min }}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line-strong">
              {head.map((h, i) => (
                <th key={h} scope="col" className={`py-3 pr-6 align-bottom font-mono text-[13px] font-normal ${i === youCol ? "text-mark-ink" : "text-ink-3"}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-line last:border-b-0">
                {r.map((c, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className={`py-4 pr-6 align-top font-medium ${i === youRow ? "text-mark-ink" : "text-ink"}`}>
                      {c}
                    </th>
                  ) : (
                    <td key={j} className="py-4 pr-6 align-top text-ink-2">
                      {c}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <figcaption className="mt-3 max-w-[72ch] text-[14px] leading-[21px] text-ink-3">{note}</figcaption>}
    </figure>
  );
}
