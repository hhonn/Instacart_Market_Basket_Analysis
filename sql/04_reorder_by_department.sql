-- Share of order lines that are a product the customer has bought before, by department.
SELECT
    p.department,
    COUNT(*)                         AS order_lines,
    ROUND(AVG(op.reordered), 4)      AS reorder_rate,
    COUNT(DISTINCT op.product_id)    AS products
FROM order_products_prior op
JOIN products_full p USING (product_id)
GROUP BY p.department
ORDER BY reorder_rate DESC;
