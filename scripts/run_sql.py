"""Run every query in sql/ against data/instacart.duckdb.

SELECT queries are saved to outputs/tables/<name>.csv.
CREATE TABLE queries (rule mining) build tables inside the database.

    python scripts/run_sql.py
"""
from pathlib import Path
import time

import duckdb

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "instacart.duckdb"
SQL = ROOT / "sql"
OUT = ROOT / "outputs" / "tables"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(DB))
    con.execute("SET preserve_insertion_order = false")
    tmp = ROOT / "data" / "tmp"
    con.execute(f"SET temp_directory = '{tmp.as_posix()}'")
    for path in sorted(SQL.glob("*.sql")):
        start = time.time()
        sql = path.read_text(encoding="utf-8")
        body = "\n".join(line for line in sql.splitlines() if not line.strip().startswith("--")).strip()
        if body.upper().startswith("CREATE"):
            con.execute(sql)
            table = body.split()[4] if body.upper().startswith("CREATE OR REPLACE") else body.split()[2]
            n = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            print(f"{path.name:<32} table {table}: {n:,} rows ({time.time() - start:.1f}s)")
        else:
            df = con.execute(sql).df()
            df.to_csv(OUT / f"{path.stem}.csv", index=False)
            print(f"{path.name:<32} {len(df):,} rows -> outputs/tables/{path.stem}.csv ({time.time() - start:.1f}s)")
    con.close()


if __name__ == "__main__":
    main()
