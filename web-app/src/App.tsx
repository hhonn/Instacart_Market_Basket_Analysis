import { useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  Dataset,
  Filters as F,
  Level,
  SortKey,
  findByName,
  int,
  loadAll,
  pct,
  rulesFor,
  topPairs,
} from "./data";
import { Search } from "./components/Search";
import { RuleList } from "./components/RuleList";
import { Radial } from "./components/Radial";
import { DEFAULTS, Filters } from "./components/Filters";

const EXAMPLES: Record<Level, string[]> = {
  products: ["Hot Dog Buns", "No Boil Lasagna", "Chunky Guacamole", "Organic Garlic", "Banana"],
  aisles: ["pasta sauce", "laundry", "tortillas flat bread", "baby food formula", "beer coolers"],
};

const START: Record<Level, string> = { products: "Hot Dog Buns", aisles: "pasta sauce" };

const REPO = "https://github.com/hhonn/Instacart_Market_Basket_Analysis";

function readUrl(): { level: Level; item: string | null } {
  try {
    const q = new URLSearchParams(window.location.search);
    return { level: q.get("level") === "aisles" ? "aisles" : "products", item: q.get("item") };
  } catch {
    return { level: "products", item: null };
  }
}

function writeUrl(level: Level, item: string) {
  try {
    const q = new URLSearchParams();
    if (level === "aisles") q.set("level", level);
    q.set("item", item);
    window.history.replaceState(null, "", `${window.location.pathname}?${q.toString()}`);
  } catch {
    /* some previews block history changes */
  }
}

export default function App() {
  const [data, setData] = useState<{ products: Dataset; aisles: Dataset } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initial = useMemo(readUrl, []);
  const [level, setLevel] = useState<Level>(initial.level);
  const [selected, setSelected] = useState<Record<Level, number | null>>({ products: null, aisles: null });
  const [filters, setFilters] = useState<Record<Level, F>>(DEFAULTS);
  const [sort, setSort] = useState<SortKey>("lift");
  const [globalSort, setGlobalSort] = useState<SortKey>("lift");

  useEffect(() => {
    loadAll()
      .then((d) => {
        setData(d);
        const pick = (lv: Level, name: string | null): number =>
          (name ? findByName(d[lv], name)?.id : undefined) ?? findByName(d[lv], START[lv])?.id ?? 0;
        setSelected({
          products: pick("products", initial.level === "products" ? initial.item : null),
          aisles: pick("aisles", initial.level === "aisles" ? initial.item : null),
        });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [initial]);

  const ds = data?.[level];
  const current = selected[level];
  const f = useDeferredValue(filters[level]);

  useEffect(() => {
    if (ds && current !== null) writeUrl(level, ds.items[current].name);
  }, [ds, level, current]);

  const focus = useMemo(
    () => (ds && current !== null ? rulesFor(ds, current, f, sort) : null),
    [ds, current, f, sort],
  );
  const overall = useMemo(() => (ds ? topPairs(ds, f, globalSort, 60) : null), [ds, f, globalSort]);

  const pick = (id: number) => {
    setSelected((s) => ({ ...s, [level]: id }));
    document.getElementById("focus")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const item = ds && current !== null ? ds.items[current] : null;
  const unit = level === "products" ? "product" : "aisle";

  return (
    <div className="page">
      <header className="masthead">
        <div className="brand">
          <span className="wordmark">Takra</span>
          <span className="wordmark-th" lang="th">
            ตะกร้า
          </span>
        </div>
        <div className="masthead-text">
          <h1>What ends up in the same grocery basket</h1>
          <p className="lede">
            Association rules from 3.2 million Instacart orders. Pick a {unit} to see what people buy with it, and
            whether that still held in their next order.
          </p>
        </div>
        <div className="level" role="group" aria-label="Level">
          {(["products", "aisles"] as Level[]).map((lv) => (
            <button key={lv} type="button" aria-pressed={level === lv} className={level === lv ? "on" : ""} onClick={() => setLevel(lv)}>
              {lv === "products" ? "Products" : "Aisles"}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <p className="error" role="alert">
          The rules didn’t load: {error}. Refresh the page to try again.
        </p>
      )}
      {!data && !error && <p className="loading">Loading 241,801 product pairs…</p>}

      {ds && item && focus && overall && (
        <>
          <section className="picker" aria-label="Choose an item">
            <Search
              ds={ds}
              onPick={(it) => pick(it.id)}
              label={level === "products" ? "Find a product" : "Find an aisle"}
              placeholder={level === "products" ? "Type a product, like lasagna or salsa" : "Type an aisle, like laundry"}
            />
            <div className="examples">
              <span className="examples-label">Try</span>
              {EXAMPLES[level].map((name) => {
                const it = findByName(ds, name);
                return (
                  it && (
                    <button key={name} type="button" className={`chip ${it.id === current ? "on" : ""}`} onClick={() => pick(it.id)}>
                      {name}
                    </button>
                  )
                );
              })}
            </div>
          </section>

          <section className="toolbar" aria-label="Filters">
            <Filters
              level={level}
              orders={ds.orders}
              value={filters[level]}
              onChange={(v) => setFilters((all) => ({ ...all, [level]: v }))}
              onReset={() => setFilters((all) => ({ ...all, [level]: DEFAULTS[level] }))}
            />
          </section>

          <section className="focus" id="focus" aria-labelledby="focus-title">
            <div className="focus-item">
              <h2 id="focus-title">{item.name}</h2>
              <p className="focus-meta">
                <span>{item.group}</span>
                <span>
                  in <b>{pct(item.count / ds.orders, item.count / ds.orders < 0.01 ? 2 : 1)}</b> of orders ({int(item.count)})
                </span>
              </p>
              {focus.rules.length > 0 ? (
                <Radial ds={ds} center={item.id} rules={focus.rules} onPick={pick} />
              ) : (
                <div className="radial-empty" />
              )}
              <p className="caption">
                The {Math.min(10, focus.rules.length)} strongest partners by {sort === "together" ? "orders together" : sort}.
                Thicker line, higher confidence. Bigger dot, more popular item.
              </p>
            </div>
            <div className="focus-rules">
              <p className="count">
                {int(focus.rules.length)} of {int(focus.total)} rules from {item.name} match the filters
              </p>
              <RuleList
                ds={ds}
                rules={focus.rules}
                sort={sort}
                onSort={setSort}
                onPick={pick}
                empty="Nothing matches these filters. Lower the minimums or reset them."
              />
            </div>
          </section>

          <section className="overall" aria-labelledby="overall-title">
            <div className="overall-head">
              <h2 id="overall-title">Strongest pairs among all {level}</h2>
              <p>
                Same filters, one rule per pair, written in the direction with the higher confidence.{" "}
                {int(overall.matching)} of {int(ds.pairCount)} pairs match.
              </p>
            </div>
            <RuleList
              ds={ds}
              rules={overall.rules}
              sort={globalSort}
              onSort={setGlobalSort}
              onPick={pick}
              showFrom
              pageSize={20}
              empty="No pair matches these filters."
            />
          </section>
        </>
      )}

      <footer className="footer">
        <div>
          <h3>How the rules are counted</h3>
          <p>
            Every pair of {level === "products" ? "products" : "aisles"} that shows up in the same order is counted
            across 3,214,874 past orders from 206,209 customers. <b>Confidence</b> is the share of orders with the first
            item that also had the second. <b>Lift</b> compares that with how common the second item is anywhere, so
            bananas (in 15% of all orders) don’t top every list. Products need at least 1,000 orders and pairs at least
            100.
          </p>
        </div>
        <div>
          <h3>The next-order check</h3>
          <p>
            Instacart keeps each customer’s next order apart (131,209 orders). None of them were used to find the rules.
            The yellow ring shows the confidence in those orders. Of the rules with lift 2× or more, 96% still had lift
            above 1×. Items in fewer than 30 of those orders show no ring.
          </p>
        </div>
        <div>
          <h3>About</h3>
          <p>
            Course project for Data Mining Techniques at KMITL, by Nattawut Chaturaponkul. Data: Instacart Market Basket
            Analysis on Kaggle. The SQL, the notebook and the Apriori vs FP-Growth comparison are on{" "}
            <a href={REPO}>GitHub</a>.
          </p>
        </div>
      </footer>
    </div>
  );
}
