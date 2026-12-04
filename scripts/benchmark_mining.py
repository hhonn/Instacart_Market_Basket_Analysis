"""Compare Apriori and FP-Growth (mlxtend) on a sample of prior orders.

1. Takes every 16th prior order (about 200k orders).
2. Runs Apriori (low_memory mode) and FP-Growth at several minimum support values and times them.
3. Checks that both find exactly the same itemsets.
4. Checks that the pair supports match a plain SQL count on the same orders.

    python scripts/benchmark_mining.py

Writes outputs/tables/09_mining_benchmark.csv and outputs/tables/10_sample_triples.csv.
"""
from pathlib import Path
import time

import duckdb
import pandas as pd
from mlxtend.frequent_patterns import apriori, association_rules, fpgrowth
from mlxtend.preprocessing import TransactionEncoder

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "instacart.duckdb"
OUT = ROOT / "outputs" / "tables"

SAMPLE_MOD = 16
MIN_SUPPORTS = [0.02, 0.01, 0.005, 0.0025, 0.0015]


def load_sample(con):
    lines = con.execute(f"""
        SELECT op.order_id, p.product_name
        FROM order_products_prior op
        JOIN products p USING (product_id)
        WHERE op.order_id % {SAMPLE_MOD} = 0
    """).df()
    baskets = lines.groupby("order_id")["product_name"].apply(list)
    return lines, baskets


def encode(baskets, n_orders, min_support):
    # Downward closure: an item below min_support can't be in any frequent itemset,
    # so dropping it first gives the same result with a much smaller matrix.
    counts = pd.Series([item for basket in baskets for item in basket]).value_counts()
    keep = set(counts[counts >= min_support * n_orders].index)
    filtered = [[i for i in basket if i in keep] for basket in baskets]
    te = TransactionEncoder()
    matrix = te.fit(filtered).transform(filtered)
    return pd.DataFrame(matrix, columns=te.columns_)


def as_set(itemsets):
    return {(frozenset(row.itemsets), round(row.support, 10)) for row in itemsets.itertuples()}


def main() -> None:
    con = duckdb.connect(str(DB), read_only=True)
    lines, baskets = load_sample(con)
    n_orders = len(baskets)
    print(f"Sample: {n_orders:,} orders, {len(lines):,} order lines")

    rows = []
    last_fp = None
    for min_support in MIN_SUPPORTS:
        df = encode(baskets, n_orders, min_support)

        t = time.perf_counter()
        # low_memory=True: the default builds every candidate pair as one array and needed 11.6 GB
        # at min_support 0.005 on this sample, more than the 7 GB machine this ran on.
        ap = apriori(df, min_support=min_support, use_colnames=True, low_memory=True)
        t_ap = time.perf_counter() - t

        t = time.perf_counter()
        fp = fpgrowth(df, min_support=min_support, use_colnames=True)
        t_fp = time.perf_counter() - t

        same = as_set(ap) == as_set(fp)
        sizes = fp["itemsets"].apply(len).value_counts().to_dict()
        rows.append({
            "min_support": min_support,
            "min_orders": int(min_support * n_orders + 0.999),
            "items_kept": df.shape[1],
            "itemsets": len(fp),
            "singles": sizes.get(1, 0),
            "pairs": sizes.get(2, 0),
            "triples_or_more": sum(v for k, v in sizes.items() if k >= 3),
            "apriori_seconds": round(t_ap, 2),
            "fpgrowth_seconds": round(t_fp, 2),
            "same_itemsets": same,
        })
        print(rows[-1])
        last_fp = (min_support, fp)

    bench = pd.DataFrame(rows)
    bench["sample_orders"] = n_orders
    bench.to_csv(OUT / "09_mining_benchmark.csv", index=False)

    # Pair supports from FP-Growth vs a SQL count on the same sample
    min_support, fp = last_fp
    pairs = fp[fp["itemsets"].apply(len) == 2].copy()
    pairs["a"] = pairs["itemsets"].apply(lambda s: sorted(s)[0])
    pairs["b"] = pairs["itemsets"].apply(lambda s: sorted(s)[1])
    sql_pairs = con.execute(f"""
        WITH l AS (
            SELECT op.order_id, p.product_name
            FROM order_products_prior op JOIN products p USING (product_id)
            WHERE op.order_id % {SAMPLE_MOD} = 0
        )
        SELECT a.product_name AS a, b.product_name AS b, COUNT(*) / {n_orders}::DOUBLE AS sql_support
        FROM l a JOIN l b ON a.order_id = b.order_id AND a.product_name < b.product_name
        GROUP BY 1, 2
    """).df()
    merged = pairs.merge(sql_pairs, on=["a", "b"], how="left")
    max_diff = (merged["support"] - merged["sql_support"]).abs().max()
    print(f"Pairs at min_support {min_support}: {len(merged):,}, max |FP-Growth - SQL| support = {max_diff:.2e}")

    # Rules with 2 products on the left, which the SQL pair query does not cover
    rules = association_rules(fp, metric="lift", min_threshold=1.0)
    rules = rules[rules["antecedents"].apply(len) == 2].sort_values("lift", ascending=False)
    rules = rules.assign(
        antecedents=rules["antecedents"].apply(lambda s: " + ".join(sorted(s))),
        consequents=rules["consequents"].apply(lambda s: ", ".join(sorted(s))),
    )[["antecedents", "consequents", "support", "confidence", "lift"]]
    rules.head(30).round(4).to_csv(OUT / "10_sample_triples.csv", index=False)
    print(rules.head(10).to_string())

    with open(OUT / "09_mining_benchmark_check.txt", "w") as f:
        f.write(f"sample_orders={n_orders}\npairs_compared={len(merged)}\nmax_abs_support_diff={max_diff:.3e}\n")


if __name__ == "__main__":
    main()
