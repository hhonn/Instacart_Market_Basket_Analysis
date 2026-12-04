import { useEffect, useState } from "react";
import { Dataset, Rule, SortKey, int, pct, times } from "../data";

interface Props {
  ds: Dataset;
  rules: Rule[];
  sort: SortKey;
  onSort: (s: SortKey) => void;
  onPick: (id: number) => void;
  showFrom?: boolean; // global table: show both sides of the rule
  pageSize?: number;
  empty: string;
}

const COLS: { key: SortKey | null; label: string; title: string }[] = [
  { key: "confidence", label: "Confidence", title: "Share of orders with the first item that also had this one" },
  { key: "lift", label: "Lift", title: "How many times more often than if the two were unrelated" },
  { key: "together", label: "Orders together", title: "Past orders that had both" },
];

export function RuleList({ ds, rules, sort, onSort, onPick, showFrom = false, pageSize = 15, empty }: Props) {
  const [shown, setShown] = useState(pageSize);
  useEffect(() => setShown(pageSize), [rules, pageSize]);

  if (rules.length === 0) return <p className="empty">{empty}</p>;

  const maxConf = Math.max(
    0.05,
    ...rules.slice(0, shown).map((r) => Math.max(r.confidence, r.holdoutConfidence ?? 0)),
  );
  const scale = maxConf > 0.5 ? 1 : maxConf > 0.25 ? 0.5 : maxConf > 0.1 ? 0.25 : 0.1;

  return (
    <div className={`rules ${showFrom ? "rules-global" : ""}`}>
      <div className="rules-head" role="row">
        <span className="col-name">{showFrom ? "Rule" : "Also in the basket"}</span>
        <span className="col-track">
          <span className="key key-past">past</span>
          <span className="key key-next">next order</span>
          <span className="track-scale">0–{pct(scale)}</span>
        </span>
        {COLS.map((c) => (
          <button
            key={c.label}
            type="button"
            title={c.title}
            className={`col-sort ${sort === c.key ? "on" : ""}`}
            aria-pressed={sort === c.key}
            onClick={() => c.key && onSort(c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <ol className="rules-body">
        {rules.slice(0, shown).map((r) => {
          const to = ds.items[r.to];
          const from = ds.items[r.from];
          const next = r.holdoutConfidence;
          return (
            <li key={`${r.from}-${r.to}`} className="rule">
              <span className="col-name">
                {showFrom && (
                  <>
                    <button type="button" className="link" onClick={() => onPick(r.from)}>
                      {from.name}
                    </button>
                    <span className="arrow" aria-label="leads to">
                      {" "}
                      →{" "}
                    </span>
                  </>
                )}
                <button type="button" className="link" onClick={() => onPick(r.to)}>
                  {to.name}
                </button>
                {!showFrom && <span className="group">{to.group}</span>}
              </span>
              <span
                className="col-track"
                aria-label={`${pct(r.confidence)} in past orders${next !== null ? `, ${pct(next)} in the next order` : ""}`}
              >
                <span className="track">
                  <span className="fill" style={{ width: `${(r.confidence / scale) * 100}%` }} />
                  {next !== null && (
                    <span className="next" style={{ left: `${Math.min(next / scale, 1) * 100}%` }} />
                  )}
                </span>
              </span>
              <span className="num col-conf">
                {pct(r.confidence, r.confidence < 0.1 ? 1 : 0)}
                <small>{next !== null ? `next ${pct(next, next < 0.1 ? 1 : 0)}` : "next –"}</small>
              </span>
              <span className={`num col-lift ${r.lift < 1 ? "below" : ""}`}>{times(r.lift)}</span>
              <span className="num col-together">{int(r.together)}</span>
            </li>
          );
        })}
      </ol>
      {rules.length > shown && (
        <button type="button" className="more" onClick={() => setShown((s) => s + pageSize * 2)}>
          Show {int(Math.min(pageSize * 2, rules.length - shown))} more
          {rules.length - shown > pageSize * 2 ? ` (${int(rules.length - shown)} left)` : ""}
        </button>
      )}
    </div>
  );
}
