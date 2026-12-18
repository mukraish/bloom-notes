// A summary's words, with a choice of reader: the whole picture, or the same
// facts as an executive, a manager, an engineer or a customer would want them.

import { useState } from "react";
import type { BedSummary } from "../lib/types";
import { richClick } from "./Rich";
import { summaryHtml } from "./Insights";

const KEY = "bloom-summary-reader";

export function SummaryBody({ summary, writing }: { summary: BedSummary; writing: boolean }) {
  const [reader, setReader] = useState(() => localStorage.getItem(KEY) ?? "everyone");
  const views = summary.views ?? [];
  const view = views.find((v) => v.reader === reader);
  const pick = (r: string) => {
    setReader(r);
    localStorage.setItem(KEY, r);
  };
  return (
    <>
      {views.length > 0 && (
        <div className="summary-readers" role="radiogroup" aria-label="Summary for">
          <span className="muted small-text">For</span>
          {[{ reader: "everyone", label: "Everyone" }, ...views].map((v) => {
            const on = v.reader === (view?.reader ?? "everyone");
            return (
              <button key={v.reader} role="radio" aria-checked={on} className={`ghost small ${on ? "on" : ""}`} onClick={() => pick(v.reader)}>
                {v.label}
              </button>
            );
          })}
        </div>
      )}
      <div className={`bed-summary-body rich ${writing ? "writing" : ""}`} onClick={richClick} dangerouslySetInnerHTML={{ __html: summaryHtml(view ? view.text : summary.text) }} />
    </>
  );
}
