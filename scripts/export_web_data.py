"""Export the rules for the web app (web-app/public/data/).

Run after scripts/run_sql.py (which builds product_rules, aisle_rules and rule_holdout):

    python scripts/export_web_data.py

Pairs are stored once (a < b) with their order counts; the app works out support, confidence and lift
in both directions from the counts, so nothing is rounded before the user filters.
"""
from pathlib import Path
import json

import duckdb

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "instacart.duckdb"
OUT = ROOT / "web-app" / "public" / "data"


def dump(name, obj):
    path = OUT / name
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"{name:<18} {path.stat().st_size / 1e6:.2f} MB")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(DB), read_only=True)

    n_prior = con.execute("SELECT COUNT(DISTINCT order_id) FROM order_products_prior").fetchone()[0]
    n_holdout = con.execute("SELECT COUNT(DISTINCT order_id) FROM order_products_train").fetchone()[0]

    aisles = con.execute("SELECT aisle_id, aisle FROM aisles ORDER BY aisle_id").fetchall()
    departments = con.execute("SELECT department_id, department FROM departments ORDER BY department_id").fetchall()

    # Products that take part in at least one rule, re-numbered 0..n-1 in order of popularity
    products = con.execute("""
        WITH ids AS (SELECT DISTINCT antecedent_id AS product_id FROM product_rules),
        prior AS (SELECT product_id, COUNT(*) AS n FROM order_products_prior GROUP BY 1),
        hold AS (SELECT product_id, COUNT(*) AS n FROM order_products_train GROUP BY 1)
        SELECT p.product_id, p.product_name, p.aisle_id, p.department_id, prior.n, COALESCE(hold.n, 0)
        FROM ids JOIN products p USING (product_id)
        JOIN prior USING (product_id) LEFT JOIN hold USING (product_id)
        ORDER BY prior.n DESC
    """).fetchall()
    index = {row[0]: i for i, row in enumerate(products)}

    pairs = con.execute("""
        WITH hp AS (
            SELECT a.product_id AS a, b.product_id AS b, COUNT(*) AS n
            FROM order_products_train a
            JOIN order_products_train b ON a.order_id = b.order_id AND a.product_id < b.product_id
            GROUP BY 1, 2
        )
        SELECT r.antecedent_id, r.consequent_id, r.pair_orders, COALESCE(hp.n, 0)
        FROM product_rules r
        LEFT JOIN hp ON hp.a = r.antecedent_id AND hp.b = r.consequent_id
        WHERE r.antecedent_id < r.consequent_id
    """).fetchall()

    dump("products.json", {
        "orders": n_prior,
        "holdoutOrders": n_holdout,
        "aisles": [a for _, a in aisles],
        "departments": [d for _, d in departments],
        "aisleIds": [a_id for a_id, _ in aisles],
        "departmentIds": [d_id for d_id, _ in departments],
        "name": [p[1] for p in products],
        "aisle": [p[2] for p in products],
        "department": [p[3] for p in products],
        "count": [p[4] for p in products],
        "holdoutCount": [p[5] for p in products],
    })
    dump("pairs.json", {
        "a": [index[p[0]] for p in pairs],
        "b": [index[p[1]] for p in pairs],
        "count": [p[2] for p in pairs],
        "holdoutCount": [p[3] for p in pairs],
    })

    # Aisle level
    aisle_counts = con.execute("""
        WITH oa AS (SELECT DISTINCT op.order_id, p.aisle_id FROM order_products_prior op JOIN products p USING (product_id))
        SELECT aisle_id, COUNT(*) FROM oa GROUP BY 1
    """).fetchall()
    aisle_hold = con.execute("""
        WITH oa AS (SELECT DISTINCT op.order_id, p.aisle_id FROM order_products_train op JOIN products p USING (product_id))
        SELECT aisle_id, COUNT(*) FROM oa GROUP BY 1
    """).fetchall()
    aisle_pairs = con.execute("""
        WITH oa AS (SELECT DISTINCT op.order_id, p.aisle_id FROM order_products_train op JOIN products p USING (product_id)),
        hp AS (SELECT a.aisle_id AS a, b.aisle_id AS b, COUNT(*) AS n FROM oa a JOIN oa b
               ON a.order_id = b.order_id AND a.aisle_id < b.aisle_id GROUP BY 1, 2)
        SELECT r.antecedent_id, r.consequent_id, r.pair_orders, COALESCE(hp.n, 0)
        FROM aisle_rules r LEFT JOIN hp ON hp.a = r.antecedent_id AND hp.b = r.consequent_id
        WHERE r.antecedent_id < r.consequent_id
    """).fetchall()
    ac = dict(aisle_counts)
    ah = dict(aisle_hold)
    dump("aisles.json", {
        "aisleId": [a_id for a_id, _ in aisles],
        "count": [ac.get(a_id, 0) for a_id, _ in aisles],
        "holdoutCount": [ah.get(a_id, 0) for a_id, _ in aisles],
        "a": [p[0] for p in aisle_pairs],
        "b": [p[1] for p in aisle_pairs],
        "pairCount": [p[2] for p in aisle_pairs],
        "pairHoldoutCount": [p[3] for p in aisle_pairs],
    })


if __name__ == "__main__":
    main()
