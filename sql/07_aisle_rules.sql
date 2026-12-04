-- The same rules one level up: does an order that has something from aisle A also have something from aisle B?
-- Each aisle is counted once per order, however many of its products the order has.
CREATE OR REPLACE TABLE aisle_rules AS
WITH n AS (
    SELECT COUNT(DISTINCT order_id)::DOUBLE AS orders FROM order_products_prior
),
order_aisles AS (
    SELECT DISTINCT op.order_id, p.aisle_id
    FROM order_products_prior op
    JOIN products p USING (product_id)
),
item AS (
    SELECT aisle_id, COUNT(*) AS item_orders FROM order_aisles GROUP BY aisle_id
),
pairs AS (
    SELECT a.aisle_id AS a, b.aisle_id AS b, COUNT(*) AS pair_orders
    FROM order_aisles a
    JOIN order_aisles b ON a.order_id = b.order_id AND a.aisle_id < b.aisle_id
    GROUP BY 1, 2
    HAVING COUNT(*) >= 1000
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
JOIN item ia ON ia.aisle_id = r.antecedent_id
JOIN item ic ON ic.aisle_id = r.consequent_id
CROSS JOIN n;
