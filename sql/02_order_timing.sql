-- Orders by day of week and hour of day (all orders).
-- Instacart does not say which day is 0. Days 0 and 1 are the busiest, so they are most likely the weekend.
SELECT
    order_dow,
    order_hour_of_day,
    COUNT(*)                                            AS orders,
    ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 3)  AS pct_of_orders
FROM orders
GROUP BY order_dow, order_hour_of_day
ORDER BY order_dow, order_hour_of_day;
