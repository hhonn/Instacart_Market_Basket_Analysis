"""Load the Instacart Kaggle CSV files into a DuckDB database.

Put the 6 CSV files from Kaggle in data/raw/ and run:

    python data/load_instacart.py

Creates data/instacart.duckdb (about 150 MB) with the raw tables and a few views.
"""
from pathlib import Path
import time

import duckdb

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw"
DB = ROOT / "instacart.duckdb"

FILES = {
    "aisles": "aisles.csv",
    "departments": "departments.csv",
    "products": "products.csv",
    "orders": "orders.csv",
    "order_products_prior": "order_products__prior.csv",
    "order_products_train": "order_products__train.csv",
}

TYPES = {
    "orders": {
        "order_id": "INTEGER", "user_id": "INTEGER", "eval_set": "VARCHAR",
        "order_number": "SMALLINT", "order_dow": "TINYINT", "order_hour_of_day": "TINYINT",
        "days_since_prior_order": "DOUBLE",
    },
    "order_products_prior": {
        "order_id": "INTEGER", "product_id": "INTEGER", "add_to_cart_order": "SMALLINT", "reordered": "TINYINT",
    },
    "order_products_train": {
        "order_id": "INTEGER", "product_id": "INTEGER", "add_to_cart_order": "SMALLINT", "reordered": "TINYINT",
    },
}


def main() -> None:
    missing = [f for f in FILES.values() if not (RAW / f).exists()]
    if missing:
        raise SystemExit(f"Missing files in {RAW}: {', '.join(missing)}")

    if DB.exists():
        DB.unlink()
    con = duckdb.connect(str(DB))
    con.execute("SET preserve_insertion_order = false")

    for table, file in FILES.items():
        start = time.time()
        types = TYPES.get(table)
        opts = f", types = {types}" if types else ""
        con.execute(
            f"CREATE TABLE {table} AS SELECT * FROM read_csv('{(RAW / file).as_posix()}', header = true{opts})"
        )
        n = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        print(f"{table:<22} {n:>12,} rows  ({time.time() - start:.1f}s)")

    # Product names with aisle and department attached
    con.execute("""
        CREATE VIEW products_full AS
        SELECT p.product_id, p.product_name, a.aisle_id, a.aisle, d.department_id, d.department
        FROM products p
        JOIN aisles a USING (aisle_id)
        JOIN departments d USING (department_id)
    """)

    # One row per prior order with its basket size
    con.execute("""
        CREATE VIEW prior_orders AS
        SELECT o.*, b.basket_size
        FROM orders o
        JOIN (SELECT order_id, COUNT(*) AS basket_size FROM order_products_prior GROUP BY order_id) b USING (order_id)
        WHERE o.eval_set = 'prior'
    """)
    con.close()
    print(f"Saved {DB}")


if __name__ == "__main__":
    main()
