// Loads the exported rules and answers the questions the page asks.
// Pairs are stored once with order counts; support, confidence and lift are worked out here,
// in both directions, so filtering never works on rounded numbers.

export type Level = "products" | "aisles";

export interface Item {
  id: number;
  name: string;
  group: string; // aisle for a product, department for an aisle
  count: number; // prior orders that contain it
  holdoutCount: number; // held-out ("next") orders that contain it
}

export interface Rule {
  from: number;
  to: number;
  together: number; // prior orders with both
  support: number;
  confidence: number;
  lift: number;
  holdoutTogether: number;
  holdoutConfidence: number | null; // null when the item is in too few held-out orders to say
}

export interface Dataset {
  level: Level;
  orders: number;
  holdoutOrders: number;
  items: Item[];
  // adjacency: for item i, partners[i] lists [partner, together, holdoutTogether] triples
  partners: Int32Array[];
  pairCount: number;
}

export interface Filters {
  minTogether: number;
  minConfidence: number;
  minLift: number;
  hideSimilar: boolean;
}

export type SortKey = "lift" | "confidence" | "together";

export const MIN_HOLDOUT = 30;

interface ProductsFile {
  orders: number;
  holdoutOrders: number;
  aisles: string[];
  departments: string[];
  aisleIds: number[];
  departmentIds: number[];
  name: string[];
  aisle: number[];
  department: number[];
  count: number[];
  holdoutCount: number[];
}

interface PairsFile {
  a: number[];
  b: number[];
  count: number[];
  holdoutCount: number[];
}

interface AislesFile {
  aisleId: number[];
  count: number[];
  holdoutCount: number[];
  a: number[];
  b: number[];
  pairCount: number[];
  pairHoldoutCount: number[];
}

const url = (name: string) => `${import.meta.env.BASE_URL}data/${name}`;

async function getJson<T>(name: string): Promise<T> {
  const res = await fetch(url(name));
  if (!res.ok) throw new Error(`Couldn't load ${name} (${res.status})`);
  return res.json() as Promise<T>;
}

function buildAdjacency(n: number, a: number[], b: number[], together: number[], holdout: number[]): Int32Array[] {
  const sizes = new Int32Array(n);
  for (let k = 0; k < a.length; k++) {
    sizes[a[k]]++;
    sizes[b[k]]++;
  }
  const lists = Array.from({ length: n }, (_, i) => new Int32Array(sizes[i] * 3));
  const fill = new Int32Array(n);
  const put = (i: number, j: number, t: number, h: number) => {
    const p = fill[i] * 3;
    lists[i][p] = j;
    lists[i][p + 1] = t;
    lists[i][p + 2] = h;
    fill[i]++;
  };
  for (let k = 0; k < a.length; k++) {
    put(a[k], b[k], together[k], holdout[k]);
    put(b[k], a[k], together[k], holdout[k]);
  }
  return lists;
}

export async function loadAll(): Promise<{ products: Dataset; aisles: Dataset }> {
  const [p, pairs, ai] = await Promise.all([
    getJson<ProductsFile>("products.json"),
    getJson<PairsFile>("pairs.json"),
    getJson<AislesFile>("aisles.json"),
  ]);

  const aisleName = new Map(p.aisleIds.map((id, i) => [id, p.aisles[i]]));
  const productItems: Item[] = p.name.map((name, i) => ({
    id: i,
    name,
    group: aisleName.get(p.aisle[i]) ?? "",
    count: p.count[i],
    holdoutCount: p.holdoutCount[i],
  }));

  // Aisle level: ids in the file are Instacart aisle ids; map them to 0..n-1.
  const aisleIndex = new Map(ai.aisleId.map((id, i) => [id, i]));
  const deptOfAisle = new Map<number, string>();
  const deptName = new Map(p.departmentIds.map((id, i) => [id, p.departments[i]]));
  for (let i = 0; i < p.aisle.length; i++) {
    if (!deptOfAisle.has(p.aisle[i])) deptOfAisle.set(p.aisle[i], deptName.get(p.department[i]) ?? "");
  }
  const aisleItems: Item[] = ai.aisleId.map((id, i) => ({
    id: i,
    name: aisleName.get(id) ?? String(id),
    group: deptOfAisle.get(id) ?? "",
    count: ai.count[i],
    holdoutCount: ai.holdoutCount[i],
  }));

  return {
    products: {
      level: "products",
      orders: p.orders,
      holdoutOrders: p.holdoutOrders,
      items: productItems,
      partners: buildAdjacency(productItems.length, pairs.a, pairs.b, pairs.count, pairs.holdoutCount),
      pairCount: pairs.a.length,
    },
    aisles: {
      level: "aisles",
      orders: p.orders,
      holdoutOrders: p.holdoutOrders,
      items: aisleItems,
      partners: buildAdjacency(
        aisleItems.length,
        ai.a.map((id) => aisleIndex.get(id)!),
        ai.b.map((id) => aisleIndex.get(id)!),
        ai.pairCount,
        ai.pairHoldoutCount,
      ),
      pairCount: ai.a.length,
    },
  };
}

// --- rules -------------------------------------------------------------------------------------

const GENERIC = new Set(["organic", "original", "natural", "with", "free", "fresh", "pack", "the", "and"]);
const wordCache = new Map<string, Set<string>>();

function words(name: string): Set<string> {
  let w = wordCache.get(name);
  if (!w) {
    w = new Set(
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .split(" ")
        .filter((t) => t.length >= 3 && !GENERIC.has(t)),
    );
    wordCache.set(name, w);
  }
  return w;
}

/** Two products that share a word in the name: usually the same brand or two flavours of one product. */
export function similar(a: Item, b: Item): boolean {
  if (a.group === b.group) return true;
  const wa = words(a.name);
  for (const t of words(b.name)) if (wa.has(t)) return true;
  return false;
}

export function makeRule(ds: Dataset, from: number, to: number, together: number, holdoutTogether: number): Rule {
  const a = ds.items[from];
  const b = ds.items[to];
  const confidence = together / a.count;
  const lift = confidence / (b.count / ds.orders);
  const holdoutConfidence = a.holdoutCount >= MIN_HOLDOUT ? holdoutTogether / a.holdoutCount : null;
  return {
    from,
    to,
    together,
    support: together / ds.orders,
    confidence,
    lift,
    holdoutTogether,
    holdoutConfidence,
  };
}

function passes(ds: Dataset, r: Rule, f: Filters): boolean {
  if (r.together < f.minTogether || r.confidence < f.minConfidence || r.lift < f.minLift) return false;
  if (f.hideSimilar && ds.level === "products" && similar(ds.items[r.from], ds.items[r.to])) return false;
  return true;
}

const byKey: Record<SortKey, (r: Rule) => number> = {
  lift: (r) => r.lift,
  confidence: (r) => r.confidence,
  together: (r) => r.together,
};

/** Rules "item → partner" for one item, after filters, sorted. */
export function rulesFor(ds: Dataset, item: number, f: Filters, sort: SortKey): { rules: Rule[]; total: number } {
  const list = ds.partners[item];
  const out: Rule[] = [];
  for (let p = 0; p < list.length; p += 3) {
    const r = makeRule(ds, item, list[p], list[p + 1], list[p + 2]);
    if (passes(ds, r, f)) out.push(r);
  }
  const key = byKey[sort];
  out.sort((x, y) => key(y) - key(x));
  return { rules: out, total: list.length / 3 };
}

/** The strongest pairs in the whole dataset, one rule per pair (the direction with higher confidence). */
export function topPairs(ds: Dataset, f: Filters, sort: SortKey, limit: number): { rules: Rule[]; matching: number } {
  const key = byKey[sort];
  const keep: Rule[] = [];
  let matching = 0;
  let floor = -Infinity;
  for (let i = 0; i < ds.partners.length; i++) {
    const list = ds.partners[i];
    for (let p = 0; p < list.length; p += 3) {
      const j = list[p];
      if (j < i) continue;
      const ab = makeRule(ds, i, j, list[p + 1], list[p + 2]);
      const ba = makeRule(ds, j, i, list[p + 1], list[p + 2]);
      const r = ab.confidence >= ba.confidence ? ab : ba;
      if (!passes(ds, r, f)) continue;
      matching++;
      const v = key(r);
      if (keep.length < limit || v > floor) {
        keep.push(r);
        if (keep.length > limit * 4) {
          keep.sort((x, y) => key(y) - key(x));
          keep.length = limit;
          floor = key(keep[limit - 1]);
        }
      }
    }
  }
  keep.sort((x, y) => key(y) - key(x));
  return { rules: keep.slice(0, limit), matching };
}

export function search(ds: Dataset, query: string, limit = 8): Item[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts: Item[] = [];
  const contains: Item[] = [];
  for (const it of ds.items) {
    const n = it.name.toLowerCase();
    if (n.startsWith(q)) starts.push(it);
    else if (n.includes(q)) contains.push(it);
  }
  const byPop = (x: Item, y: Item) => y.count - x.count;
  return [...starts.sort(byPop), ...contains.sort(byPop)].slice(0, limit);
}

export function findByName(ds: Dataset, name: string): Item | undefined {
  const n = name.toLowerCase();
  return ds.items.find((it) => it.name.toLowerCase() === n);
}

// --- formatting --------------------------------------------------------------------------------

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;
export const int = (v: number) => Math.round(v).toLocaleString("en-US");
export const times = (v: number) => (v >= 100 ? `${Math.round(v)}×` : v >= 10 ? `${v.toFixed(0)}×` : `${v.toFixed(1)}×`);
