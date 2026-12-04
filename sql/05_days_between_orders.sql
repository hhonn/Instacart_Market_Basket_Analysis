-- Days since the customer's previous order (first orders have no value).
-- Instacart caps the value at 30, so "30" means "30 days or more".
SELECT
    CAST(days_since_prior_order AS INTEGER)             AS days_since_prior,
    COUNT(*)                                            AS orders,
    ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 2)  AS pct_of_orders
FROM orders
WHERE days_since_prior_order IS NOT NULL
GROUP BY 1
ORDER BY 1;
