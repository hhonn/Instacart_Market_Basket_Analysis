-- How many products are in a prior order. Baskets over 40 items are grouped together.
SELECT
    LEAST(basket_size, 40)                              AS basket_size,
    COUNT(*)                                            AS orders,
    ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 2)  AS pct_of_orders
FROM prior_orders
GROUP BY 1
ORDER BY 1;
