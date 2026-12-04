# Takra (ตะกร้า, "basket")

A basket explorer for the Instacart rules: search a product or an aisle, filter rules by orders together,
confidence and lift, and compare each rule's confidence in past orders with the customer's next order.

Everything runs in the browser from three JSON files in `public/data/` (made by `scripts/export_web_data.py`),
so it deploys as a static site.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # dist/
```
