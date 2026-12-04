# Instacart Market Basket Analysis

Which groceries end up in the same basket? Association rules mined from **3.2 million Instacart orders (32 million order lines)** with SQL and FP-Growth, then checked against each customer's next order.

**Live app: [takra-mba.netlify.app](https://takra-mba.netlify.app)**. Pick a product or an aisle, see what people buy with it, and whether that still held in their next order.

Course project for 05506212 Data Mining Techniques, KMITL.

**Data:** [Instacart Market Basket Analysis](https://www.kaggle.com/c/instacart-market-basket-analysis) (Kaggle). 3,421,083 orders from 206,209 customers. "Prior" orders are each customer's earlier orders; Kaggle keeps the next order of 131,209 customers apart as "train", which this project uses as a held-out check.

![Takra](outputs/charts/takra_app.png)

## Key findings

| | |
|---|---|
| Past orders mined | 3,214,874 |
| Order lines | 32,434,489 |
| Products bought | 49,677 |
| Average basket | 10.1 products (median 8) |
| Lines that are a repeat purchase | 59% |
| Product rules found | 483,602 (pairs in at least 100 orders) |

**1. Rank rules by lift, not confidence.**
Bananas are in 15% of all orders, so almost every product "predicts" a banana with high confidence. Of the 1,000 rules with the highest confidence, 48% end in a banana. Of the 1,000 with the highest lift, none do.

![Confidence vs lift](outputs/charts/04_confidence_vs_lift.png)

**2. The strongest pairs are two flavours of the same product.**
94 of the 100 highest-lift product pairs are in the same aisle, most of them flavours of one brand: yogurt, baby food pouches, sparkling water (lift up to 1,300×). Customers who like a product line buy several flavours in one order, which argues for mixed-flavour packs.

**3. Pairs from different departments make good "add to cart" suggestions.**
With same-brand and same-aisle pairs removed: French onion dip and potato chips (130×), no-boil lasagna and ricotta (84×, 27% of lasagna orders), guacamole and tortilla chips (74×), beef franks and hot dog buns (70×), and the s'mores set: chocolate bars, marshmallows and graham crackers.

**4. At aisle level, households restock together.**
Laundry, cleaning products, dish detergent and paper goods are bought together 3.5 to 6.3 times more often than chance. 31% of orders with pasta sauce also have dry pasta (4.4×).

![Aisle pairs](outputs/charts/05_aisle_pairs.png)

**5. The rules hold on new orders.**
Rules were mined on past orders only. In each customer's next order, 96% of the rules with lift ≥ 2 still had lift above 1, and confidence kept 96% of its value at the median (correlation 0.94). This is a check over time on the same customers, not on new customers.

![Held-out check](outputs/charts/06_holdout_confidence.png)

**6. Apriori and FP-Growth find the same itemsets; FP-Growth scales better.**
On 200,773 sampled orders, both algorithms (mlxtend) returned exactly the same itemsets at five minimum support values, and the pair supports matched a SQL count to the last digit. Apriori was faster at high minimum support, FP-Growth at 0.15%, and the default Apriori needed 11.6 GB at 0.5%. Counting pairs in SQL on all 3.2 million orders took about 8 seconds in DuckDB.

![Benchmark](outputs/charts/07_mining_benchmark.png)

**What a grocer could do:** sell mixed-flavour packs of the product lines people already combine, suggest the complement (chips with dip, buns with franks) when the first item goes in the cart, and send one reminder for household restocking items together.

## How the rules are counted

- **support** = share of orders that contain both items
- **confidence** = share of orders with A that also contain B
- **lift** = confidence ÷ support of B (1 = no relationship)

Product pairs are counted among the 5,058 products that appear in at least 1,000 orders (82% of order lines), and a pair must appear in at least 100 orders. A pair can never be more common than either of its products (the Apriori property), so every pair in 1,000+ orders is found. Aisle pairs count each aisle once per order and need 1,000 orders.

## What's in this repo

```
data/load_instacart.py     loads the 6 Kaggle CSV files into DuckDB
sql/                       8 queries: overview, timing, basket size, reorders, gaps, product rules, aisle rules, held-out check
scripts/run_sql.py         runs every query, saves results to outputs/tables/
scripts/benchmark_mining.py  Apriori vs FP-Growth on a 200k-order sample (mlxtend)
scripts/export_web_data.py data for the web app
notebooks/                 instacart_analysis.ipynb: the analysis, charts and findings
outputs/charts/            charts used in this README
outputs/tables/            query results as CSV
web-app/                   Takra: the basket explorer (React + TypeScript, no server)
legacy/                    the first version: FastAPI + React app with login, as handed in for the course
```

## How to run

1. Download the dataset from [Kaggle](https://www.kaggle.com/c/instacart-market-basket-analysis/data) and put the 6 CSV files in `data/raw/`.
2. Build the database and run the analysis:

```bash
pip install -r requirements.txt
python data/load_instacart.py        # data/instacart.duckdb, about 10 seconds
python scripts/run_sql.py            # queries and rule tables, about 20 seconds
python scripts/benchmark_mining.py   # about a minute
jupyter notebook notebooks/instacart_analysis.ipynb
```

3. The web app:

```bash
python scripts/export_web_data.py
cd web-app
npm install
npm run dev
```

## Tools

SQL (DuckDB), Python (pandas, mlxtend, matplotlib), Jupyter, React + TypeScript, Netlify

## License

Code: MIT (see [LICENSE](LICENSE)). The Instacart data is not included; download it from Kaggle under the competition's rules.
