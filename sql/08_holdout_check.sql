-- Do the rules hold on orders they were not mined from?
-- Rules come from prior orders. Each of 131k customers' next order (the "train" set) was not used,
-- so we count the same rules there and compare confidence and lift.
CREATE OR REPLACE TABLE rule_holdout AS
WITH n AS (
    SELECT COUNT(DISTINCT order_id)::DOUBLE AS orders FROM order_products_train
),
item AS (
    SELECT product_id, COUNT(*) AS item_orders FROM order_products_train GROUP BY product_id
),
pairs AS (
    SELECT a.product_id AS a, b.product_id AS b, COUNT(*) AS pair_orders
    FROM order_products_train a
    JOIN order_products_train b ON a.order_id = b.order_id AND a.product_id <> b.product_id
    GROUP BY 1, 2
)
SELECT
    r.antecedent_id,
    r.consequent_id,
    r.support,
    r.confidence,
    r.lift,
    ia.item_orders                                                AS holdout_antecedent_orders,
    COALESCE(p.pair_orders, 0)                                    AS holdout_pair_orders,
    COALESCE(p.pair_orders, 0) / ia.item_orders::DOUBLE           AS holdout_confidence,
    (COALESCE(p.pair_orders, 0) / ia.item_orders::DOUBLE) / (ic.item_orders / n.orders) AS holdout_lift
FROM product_rules r
JOIN item ia ON ia.product_id = r.antecedent_id
JOIN item ic ON ic.product_id = r.consequent_id
LEFT JOIN pairs p ON p.a = r.antecedent_id AND p.b = r.consequent_id
CROSS JOIN n;
