import { Filters as F, Level, int, pct, times } from "../data";

interface Props {
  level: Level;
  orders: number;
  value: F;
  onChange: (f: F) => void;
  onReset: () => void;
}

export const DEFAULTS: Record<Level, F> = {
  products: { minTogether: 100, minConfidence: 0, minLift: 1, hideSimilar: false },
  aisles: { minTogether: 1000, minConfidence: 0, minLift: 1, hideSimilar: false },
};

const RANGE: Record<Level, [number, number]> = {
  products: [100, 20000],
  aisles: [1000, 200000],
};

// log-scale slider helpers
const toSlider = (v: number, [lo, hi]: [number, number]) => Math.log(v / lo) / Math.log(hi / lo);
const fromSlider = (s: number, [lo, hi]: [number, number]) => {
  const v = lo * Math.pow(hi / lo, s);
  const mag = Math.pow(10, Math.floor(Math.log10(v)) - 1);
  return Math.round(v / mag) * mag;
};

export function Filters({ level, orders, value, onChange, onReset }: Props) {
  const range = RANGE[level];
  const set = (patch: Partial<F>) => onChange({ ...value, ...patch });
  const changed = JSON.stringify(value) !== JSON.stringify(DEFAULTS[level]);

  return (
    <fieldset className="filters">
      <legend className="sr-only">Filter the rules</legend>
      <label className="filter">
        <span className="filter-label">
          Bought together in at least <b>{int(value.minTogether)}</b> orders
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={toSlider(value.minTogether, range)}
          onChange={(e) => set({ minTogether: fromSlider(Number(e.target.value), range) })}
        />
        <span className="filter-hint">support {pct(value.minTogether / orders, 3)} or more</span>
      </label>
      <label className="filter">
        <span className="filter-label">
          Confidence at least <b>{pct(value.minConfidence)}</b>
        </span>
        <input
          type="range"
          min={0}
          max={0.6}
          step={0.01}
          value={value.minConfidence}
          onChange={(e) => set({ minConfidence: Number(e.target.value) })}
        />
        <span className="filter-hint">of baskets with the first item</span>
      </label>
      <label className="filter">
        <span className="filter-label">
          Lift at least <b>{times(value.minLift)}</b>
        </span>
        <input
          type="range"
          min={0}
          max={2}
          step={0.02}
          value={Math.log10(value.minLift)}
          onChange={(e) => set({ minLift: Number(Math.pow(10, Number(e.target.value)).toPrecision(2)) })}
        />
        <span className="filter-hint">1× means no link</span>
      </label>
      {level === "products" && (
        <label className="filter filter-check">
          <input type="checkbox" checked={value.hideSimilar} onChange={(e) => set({ hideSimilar: e.target.checked })} />
          <span>
            Hide pairs from the same aisle or brand
            <span className="filter-hint">leaves products that are used together, like buns and franks</span>
          </span>
        </label>
      )}
      {changed && (
        <button type="button" className="reset" onClick={onReset}>
          Reset filters
        </button>
      )}
    </fieldset>
  );
}
