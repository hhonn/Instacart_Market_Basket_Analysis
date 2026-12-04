-- Size of the dataset and the basic shape of a basket.
-- "prior" orders are each customer's earlier orders; "train" holds the last order of 131k customers.
SELECT
    (SELECT COUNT(*) FROM orders)                                         AS orders_total,
    (SELECT COUNT(*) FROM orders WHERE eval_set = 'prior')                AS prior_orders,
    (SELECT COUNT(*) FROM orders WHERE eval_set = 'train')                AS train_orders,
    (SELECT COUNT(DISTINCT user_id) FROM orders)                          AS customers,
    (SELECT COUNT(*) FROM order_products_prior)                           AS prior_order_lines,
    (SELECT COUNT(DISTINCT product_id) FROM order_products_prior)         AS products_bought,
    (SELECT ROUND(AVG(basket_size), 2) FROM prior_orders)                 AS avg_basket_size,
    (SELECT MEDIAN(basket_size) FROM prior_orders)                        AS median_basket_size,
    (SELECT ROUND(AVG(reordered), 4) FROM order_products_prior)           AS reorder_rate;
