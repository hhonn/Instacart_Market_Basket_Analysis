import { Dataset, Rule, pct, times } from "../data";

interface Props {
  ds: Dataset;
  center: number;
  rules: Rule[];
  onPick: (id: number) => void;
}

const W = 540;
const H = 380;
const CX = W / 2;
const CY = H / 2;
const R = 100;

const cut = (s: string, n = 18) => (s.length <= n ? s : s.slice(0, n - 1) + "…");

/** The selected item in the middle, its strongest partners around it. Line weight = confidence. */
export function Radial({ ds, center, rules, onPick }: Props) {
  const top = rules.slice(0, 10);
  const maxConf = Math.max(...top.map((r) => r.confidence), 0.01);
  const maxCount = Math.max(...top.map((r) => ds.items[r.to].count), 1);
  const item = ds.items[center];

  return (
    <svg className="radial" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${item.name} and the items most often bought with it`}>
      {top.map((r, i) => {
        const angle = -Math.PI / 2 + (i / Math.max(top.length, 1)) * Math.PI * 2;
        const x = CX + Math.cos(angle) * R;
        const y = CY + Math.sin(angle) * R;
        const w = 1 + (r.confidence / maxConf) * 7;
        return <line key={`l${r.to}`} x1={CX} y1={CY} x2={x} y2={y} strokeWidth={w} className="edge" />;
      })}
      {top.map((r, i) => {
        const angle = -Math.PI / 2 + (i / Math.max(top.length, 1)) * Math.PI * 2;
        const x = CX + Math.cos(angle) * R;
        const y = CY + Math.sin(angle) * R;
        const to = ds.items[r.to];
        const size = 6 + Math.sqrt(to.count / maxCount) * 10;
        const cos = Math.cos(angle);
        const anchor = Math.abs(cos) < 0.25 ? "middle" : cos > 0 ? "start" : "end";
        const lx = x + cos * (size + 8);
        const ly = y + Math.sin(angle) * (size + 8) + (Math.abs(cos) < 0.25 ? (Math.sin(angle) > 0 ? 10 : -4) : 4);
        return (
          <g
            key={`n${r.to}`}
            className="node"
            tabIndex={0}
            role="button"
            aria-label={`${to.name}: ${pct(r.confidence)} confidence, lift ${times(r.lift)}`}
            onClick={() => onPick(r.to)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onPick(r.to)}
          >
            <title>{`${to.name}\n${pct(r.confidence, 1)} confidence · lift ${times(r.lift)}`}</title>
            <circle cx={x} cy={y} r={size} />
            <text x={lx} y={ly} textAnchor={anchor}>
              {cut(to.name)}
            </text>
          </g>
        );
      })}
      <circle cx={CX} cy={CY} r={22} className="hub" />
    </svg>
  );
}
