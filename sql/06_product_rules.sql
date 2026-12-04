-- Association rules between two products, mined on all 3.2M prior orders.
--   support    = share of orders that contain both products
--   confidence = P(consequent in basket | antecedent in basket)
--   lift       = confidence / support of the consequent  (1 = no relationship)
-- Pairs are counted among products in at least 1,000 orders (5,058 products, 82% of order lines),
-- and a pair must appear in at least 100 orders. A pair can never be more common than either of its
-- products (the Apriori property), so every pair in 1,000+ orders is found; below that, pairs that
-- involve a rarer product are left out.
CREATE OR REPLACE TABLE product_rules AS
WITH n AS (
    SELECT COUNT(DISTINCT order_id)::DOUBLE AS orders FROM order_products_prior
),
item AS (
    SELECT product_id, COUNT(*) AS item_orders
    FROM order_products_prior
    GROUP BY product_id
    HAVING COUNT(*) >= 1000
),
lines AS (
    SELECT order_id, product_id
    FROM order_products_prior
    JOIN item USING (product_id)
),
pairs AS (
    SELECT a.product_id AS a, b.product_id AS b, COUNT(*) AS pair_orders
    FROM lines a
    JOIN lines b ON a.order_id = b.order_id AND a.product_id < b.product_id
    GROUP BY 1, 2
    HAVING COUNT(*) >= 100
),
both_ways AS (
    SELECT a AS antecedent_id, b AS consequent_id, pair_orders FROM pairs
    UNION ALL
    SELECT b, a, pair_orders FROM pairs
)
SELECT
    r.antecedent_id,
    r.consequent_id,
    r.pair_orders,
    ia.item_orders                                                  AS antecedent_orders,
    ic.item_orders                                                  AS consequent_orders,
    r.pair_orders / n.orders                                        AS support,
    r.pair_orders / ia.item_orders::DOUBLE                          AS confidence,
    (r.pair_orders / ia.item_orders::DOUBLE) / (ic.item_orders / n.orders) AS lift
FROM both_ways r
JOIN item ia ON ia.product_id = r.antecedent_id
JOIN item ic ON ic.product_id = r.consequent_id
CROSS JOIN n;
