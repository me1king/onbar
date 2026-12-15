# Multi-location stock and controls migration

Apply `MERCHANT_MULTI_LOCATION_CONTROLS_MIGRATION.sql` in the Supabase SQL Editor
after the merchant operations/inventory, business branches, stock counts, merchant
billing/subscription, catalog price-review, smart stock-alert, supplier
procurement, and supplier invoice cost migrations. In particular, it
requires `merchant_businesses`, `merchant_applications.business_id`,
`merchant_product_batches`, `merchant_inventory_movements`,
`merchant_batch_holds`, `merchant_product_stock_summary`,
`merchant_stock_alert_settings`, `merchant_product_costs`,
`merchant_pilot_enrollments`, and `merchant_pilot_invoices`.

The migration adds transactional, immutable-ledger stock transfers and business
control requests. The merchant API additionally requires the signed-in verified
business owner and an active Multi-location entitlement before any operation.
Transfers require both branches to be approved, the product to be approved at
the destination, and sufficient available (unexpired, unheld) source stock.
Shared price/stock controls remain pending until an owner explicitly approves
or rejects them. Approval applies the price to that product's offer at all
currently approved branches, or applies the stock target to their stock-alert
settings. It does not change the global product catalog price. Branches added
later are not changed by prior approvals.
