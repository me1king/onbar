# Supabase migrations

## Find Your Pour quiz experiments

After applying `DRINK_QUIZ_MIGRATION.sql` and
`DRINK_QUIZ_MERCHANDISING_MIGRATION.sql`, apply
`DRINK_QUIZ_EXPERIMENTS_MIGRATION.sql`. Admins with marketing-management
permission can start one product A/B test at a time from the quiz merchandising
analytics page. Variants are assigned consistently per quiz session; only
analytics-consented visitors who match the configured answer and are actually
shown the tested product count. Product availability, stock, budget, alcohol
safety, and the customer's marketing-consent safeguards remain in effect.

The report includes question-step drop-off, quiz funnel completion, add-to-cart,
and delivered product sales. A/B results use delivered product conversions and
95% Wilson intervals; fewer than 100 exposed sessions per variant are reported
as insufficient data, and an interval-separated result is a signal to validate,
not proof that a variant caused sales. SQL files must be run in the Supabase SQL
Editor for the same project configured by the deployed app; adding the
migration to Git does not apply it to the database.

## Merchant activation checklist

Approved Merchant Studio users can open `/merchant/activation` from their
workspace. The checklist reads approval from the authenticated merchant
membership, products from `mm_products`, and the first non-cancelled order from
`mm_order_requests`; it does not persist or guess completion. If a required
table or column is missing, that step is shown as unavailable with the required
schema called out instead of being marked complete. The order step requires the
Market orders schema used by the Admin Market orders screen.

Merchant Studio does not currently have a verified merchant payout ledger.
Consequently, the payout milestone remains explicitly unverified even when a
shop has stock, a per-unit payout price, or delivered-order records. Those
records are not proof of settlement; confirm payout with Market Operations.
No checklist-specific migration is required.

## Online Bar merchant payout destinations

After applying `MERCHANT_OPERATIONS_MIGRATION.sql` and
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`, apply
`MERCHANT_PAYOUT_DESTINATIONS_MIGRATION.sql`. Configure the server-only
`PAYMENT_CREDENTIAL_ENCRYPTION_KEY` as a base64-encoded random 32-byte key
(the same key can be used by the existing encrypted payment-credential
storage). Approved merchant owners can submit an M-Pesa wallet or bank
destination from **Merchant → Order-to-payout reconciliation**. Destination
details are encrypted at rest; direct database access is service-role-only.
Only admins with payout permission can view full account details or review a
destination. A change returns the destination to pending review and appends an
audit event. Finance must independently verify the recipient and destination.
This destination migration only records where a future manual settlement
should go. To enable the audited settlement queue, also apply
`MERCHANT_SETTLEMENT_LEDGER_MIGRATION.sql`. Finance can prepare a settlement
from an owner-submitted statement request only when its orders are
payment-verified, delivered, and merchant-traced. The server calculates gross
item sales and the net KSh amount; Finance must enter commission, allocated
refunds/fees, adjustments, and their evidence according to the merchant's
agreement. A second payout-authorized admin must approve before a manual
transfer can be recorded. Merchants can view pending, approved, failed, and
paid states and the recorded receipt in **Merchant → Order-to-payout
reconciliation**. The ledger records externally executed transfers only: it
does not initiate them. PayHero and Daraja checkout configuration is not a
merchant-disbursement integration; automated transfers and provider callbacks
remain unavailable until a separate disbursement provider and its production
credentials are configured. The migration repairs a missing `batch_id` column
on empty, partially created settlement tables; it stops with a specific error
instead of guessing how to link existing rows if any are present.

These SQL files must be run in the Supabase SQL Editor for the same project
configured by the deployed app; adding the files to Git does not apply them to
the database. Apply merchant operations, account-link, payout-destination,
and settlement-ledger migrations in that order. After successful execution,
refresh the admin settlement page. If Supabase reports that a table or column
is missing, verify the project URL matches the deployment and rerun the latest
ledger migration; do not manually create partial settlement tables.

## Merchant pilot offers and billing

After applying `MERCHANT_OPERATIONS_MIGRATION.sql` and
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`, apply
`MERCHANT_PILOT_BILLING_MIGRATION.sql`, then
`MERCHANT_SUBSCRIPTION_PAYMENTS_MIGRATION.sql`, then
`MERCHANT_SELF_SERVICE_SUBSCRIPTIONS_MIGRATION.sql`, then
`MERCHANT_PLAN_PRICING_MIGRATION.sql`. The pricing migration requires the
`public.settings` table from `ADMIN_CONTROLS_MIGRATION.sql` (or the existing
project's equivalent). It installs the configured-price RPC that the plan
checkout calls to create an invoice; without it, the checkout stops before
PayHero is asked to send a prompt. New pilot offers have a fixed
35-day free trial and five weekly feedback reviews; existing accepted offers
retain their originally agreed trial length when this updated migration is
reapplied. Admins can open
**Operations → Merchant Pilots & Billing** after a merchant application has
been approved. The console records offer terms (plan, monthly price, setup fee,
discount, and the fixed 35-day free trial). Merchants review, accept, or decline
offers at `/merchant/billing`; an accepted offer still requires admin activation
before the 35-day trial starts. The pilot requires one merchant review every
seven days (five reviews total). Merchants rate the experience and report what
worked well, what needs fixing, what to add, and what to remove. Submissions are
available to admins in the pilot console and are append-only. Activation,
completion, and cancellation are admin-managed. Decisions and
invoice/payment references are retained in an append-only audit log.
If an earlier version of this pilot migration was already applied, run the
updated SQL again: new offers use 35 days while existing offers keep their
original agreed trial length.

An accepted offer with a non-zero setup fee creates an onboarding invoice.
Admins create subscription invoices after the agreed trial ends, then can
record a verified external payment, waive, or void an unpaid invoice. To start
M-Pesa prompts, configure server-only `PAYHERO_AUTH_TOKEN` (the PayHero Basic
Auth token) and `PAYHERO_CHANNEL_ID` (the M-Pesa payment channel ID, not the
Account ID) in the production host, then redeploy. Use the same Supabase project
as the deployed app and apply all six migrations above. Merchants can then
initiate a one-time prompt for an issued pending invoice or choose a plan and
create their own one-month invoice. The public
`/api/payhero/merchant-subscriptions/webhook` endpoint must be reachable by
PayHero; it verifies the provider reference, checkout, amount, and currency
before marking a payment as paid. The webhook confirms a payment after a prompt
is sent; it does not cause the initial prompt to appear. This is not a recurring
debit or automatic renewal.
Self-service plans use the standard monthly prices, are
prepaid one month at a time, and do not include a trial. A merchant cannot
change plans during an active self-service subscription; contact OnlineBar for
plan changes. Paid feature access begins only after a verified paid invoice
covers the current billing period. Test PayHero callbacks in staging before
enabling this flow in production.

Growth and Multi-location access is enforced by the merchant APIs for staff
management, supplier procurement, customer insights and in-app marketing,
expense tracking, the operations toolkit, rider tracking, and cash-flow
forecasts. These features require an active trial or paid subscription period;
a plan label alone does not grant access. Rider tracking returns only a fresh,
rounded location for a merchant's active delivery and does not retain route
history. Multi-location subscriptions permit branch invitations only while
active and cap the business at three approved locations; larger rollouts need
an administrator-approved commercial arrangement. Merchants can review
standard plan prices, included features, their accepted offer terms, trial end
date, post-trial monthly amount, invoices, and submit weekly pilot feedback at
`/merchant/billing`. The standard options are Starter at KES 2,500/month,
Growth at KES 5,500/month, and Multi-location at KES 12,000/month for up to
three locations. Self-service subscriptions use these prices; an admin's
accepted pilot offer and issued invoices retain their own agreed terms.

## Audience-targeted platform updates

After applying `CUSTOMER_MESSAGING_MIGRATION.sql`, apply
`PLATFORM_UPDATES_MIGRATION.sql`. Admins with marketing permission can publish
role-specific updates, feature releases, and in-app offers at `/lord/updates`;
use **Feature release · changelog** to record a shipped feature, its audience,
and publication date. The admin view shows every audience and active/inactive
item, including who created it and who last changed it. The shared `/updates` page only
shows customers' public/customer items to customers, approved merchants' items
to verified merchant accounts and active merchant staff, and rider items to
active verified sessions authenticated with the rider token. Merchants have a
dedicated notification board at `/merchant/updates`; the workspace banner
shows the latest published merchant feature or announcement and links to the
full board. Customer offers
are shown only to signed-in customers who have both marketing and in-app
marketing consent; feature releases and non-promotional customer updates can be
read without those consents. Merchants can open Updates from their workspace
banner or visit the notification board directly, and customers and riders have
links in their app surfaces. Admins can
view all platform updates, feature releases, and offers. Deactivated and
expired items remain visible in the admin audit list, not in audience feeds.
If `PLATFORM_UPDATES_MIGRATION.sql` was already applied, rerun the updated
migration so the database also accepts the new `feature` content type.
This feature displays in-app information only; it does not send SMS, WhatsApp,
email, or push campaigns. Existing merchant billing offers, marketplace
offers, coupons, and customer campaigns remain managed in their respective
workspaces, linked from the admin updates page.
The merchant and public updates boards also include a role-filtered historical
feature archive reconstructed from the available repository history, which
starts on 26 August 2026. June–July release details are not present in that
history and are intentionally not invented; admins can publish verified older
release notes from `/lord/updates`.

## Checkout retry protection and operations metrics

Before deploying checkout retry protection, apply
`CHECKOUT_IDEMPOTENCY_MIGRATION.sql` in the Supabase SQL Editor. The checkout
browser reuses an idempotency key while an order is unresolved; matching retries
return the original order and do not initialize another payment prompt. Reusing
the key with changed checkout details is rejected. The migration is additive,
and existing orders remain unaffected.

The Admin **Cellar Pulse** panel reports orders in the last hour and paid online
orders and completed customer-notification attempts in the last 24 hours.
It also highlights online orders still pending after five minutes. This is a
stale-payment signal only; it does not query a payment provider or reconcile the
order. Notification metrics show as unavailable until
`CUSTOMER_NOTIFICATION_AUTOMATION_MIGRATION.sql` is installed.

The scheduled GitHub Actions **Payment reconciliation** workflow checks stale
PayHero and Daraja attempts every ten minutes. Configure the GitHub `production`
environment secrets `PRODUCTION_BASE_URL` and `PAYMENT_RECONCILIATION_SECRET`,
and set the same random secret (at least 32 characters) as
`PAYMENT_RECONCILIATION_SECRET` in the deployed app. The job checks PayHero
references, checkout IDs, status, exact whole-KSh amount, and currency before
settling. Daraja status queries can confirm failure, but a successful query
omits the receipt and payer metadata required for safe settlement; those
attempts remain unresolved for the callback or manual review. This workflow
does not issue payment prompts or settle Daraja successes from status alone.
Review GitHub Actions failures and the admin payment dashboard routinely.

For rollout, apply the migration in staging first, run
`npm run test:reliability` and the project's type/lint checks, then verify
callbacks and notification logs using sandbox orders. Release to a small pilot
before widening access. Production monitoring, a tested database restore, and a
merchant pilot require separate operational setup and confirmation.

## Split M-Pesa payments

Apply `DARAJA_CHECKOUT_MIGRATION.sql`, `PAYHERO_DRINK_ORDERS_MIGRATION.sql`, and
`CHECKOUT_IDEMPOTENCY_MIGRATION.sql`, then
`SPLIT_ORDER_PAYMENTS_MIGRATION.sql`, followed by
`PAYHERO_SPLIT_ORDER_PAYMENTS_MIGRATION.sql`. Split checkout is available when
either Safaricom Daraja or PayHero is the configured online provider. Checkout
creates a single order and a 15-minute share link; each contributor gets a
separate idempotent payment record, and in-flight amounts reserve the remaining
balance. Both provider callbacks verify each contribution before settlement.
The order is marked paid and released only after the sum of verified
contributions exactly matches its total.

Customers can view the shared balance and contributors at `/split-pay/<token>`.
Authorized admin users can review the last 30 days of adoption and contributor
names with masked phone numbers under **Finance → Split Payment Usage**. The
expiry is enforced when reserving each payment and when the share page is
accessed; there is no scheduled expiry worker. Partial-payment refunds are
never sent by OnBar. Apply `SPLIT_PAYMENT_REFUNDS_MIGRATION.sql` after the two
split-payment migrations to enable auditable refund cases in **Finance → Split
Payment Usage**. The app reserves requested amounts against each verified
contribution, prevents requests above the remaining contribution amount, and
records the provider reference and admin who confirmed an externally issued
refund. Configure an authorized finance/payout admin to issue the refund in the
provider or bank first; then record the actual provider reference. Test both
Daraja and PayHero sandbox callbacks and fulfillment in staging before enabling
this for customers.

The GitHub Actions **Staging split-payment smoke check** is a read-only check
for an already-created split-payment link. Add `STAGING_BASE_URL` and
`STAGING_SPLIT_PAYMENT_TOKEN` as secrets in the GitHub `staging` environment,
then run the workflow manually. The link token grants access to the order's
payment summary, so keep it private and update it before each run. This smoke
check verifies the deployed API, database-backed split-payment summary, and
balance totals; it does not send an M-Pesa prompt or replace Daraja/PayHero
sandbox transactions, callback verification, or fulfillment testing.

## Merchant staff roles and PINs

After applying `MERCHANT_OPERATIONS_MIGRATION.sql`,
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`, and the merchant onboarding
migrations, apply `MERCHANT_STAFF_ROLES_MIGRATION.sql` in the Supabase SQL
Editor. It backfills approved merchant owners and creates service-role-only
employee memberships and salted, rate-limited PIN verification.

Owners manage location-scoped staff from `/merchant/team`. Add the employee's
verified OnBar account email; employees sign in with their own account and set
their own six-digit terminal PIN. Owners can reset a PIN without learning it.
Cashiers are limited to order fulfillment and routine incident reporting;
managers can use merchant operational actions.
The PIN is required by the server for employee mutations and is locked for 15
minutes after five failed attempts. It is an additional terminal check, not a
replacement for verified account sign-in.

## Admin review of rider–merchant connections

After applying `MERCHANT_RIDER_CONNECTIONS_MIGRATION.sql`, apply
`MERCHANT_RIDER_ADMIN_REVIEW_MIGRATION.sql`. A merchant invite is first
accepted by the rider in Rider Terminal, then appears in **Delivery operations
→ Rider fleet** for an admin with rider-management permission to approve or
reject. The merchant and rider must still be approved/verified at review time.
Only admin-approved connections receive dispatch priority; existing accepted
connections remain active. Rejections require a reason and are visible to both
the merchant and rider. This is connection approval only, not a substitute for
order-level dispatch, availability, location, capacity, payment, or fulfillment
checks.

## Merchant expense ledger

Apply `MERCHANT_EXPENSE_LEDGER_MIGRATION.sql` to enable the owner-only expense
ledger at `/merchant/expenses`. It stores merchant-entered operating expenses
and exports them as CSV for accounting workflows. Expense categories include
payment fees, taxes, and refunds when the merchant records them. Reapply this
migration to update the category constraint on existing installations. The export is not a tax
submission or eTIMS-certified report; KRA/eTIMS integration requires a verified
provider connection and merchant tax configuration.

Growth and Multi-location merchants can use `/merchant/finance` for a 30-day
run-rate estimate based on location-traced delivered sales and recorded
expenses, plus a recorded operating-profit estimate when every sold unit has a
verified cost. Apply `MERCHANT_OPERATIONS_MIGRATION.sql`,
`MERCHANT_EXPENSE_LEDGER_MIGRATION.sql`,
`MERCHANT_PILOT_BILLING_MIGRATION.sql`, and
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`, and the documented
`MERCHANT_SUPPLIER_INVOICE_COSTS_MIGRATION.sql` prerequisites. Missing unit
costs withhold the operating-profit estimate. It is not audited net profit:
unrecorded costs, refunds, fees, tax, and future changes are excluded; stock
expense entries are excluded from operating profit to avoid double-counting
invoice-synced cost of goods.

Multi-location owners can open `/merchant/business/finance` to consolidate the
same 30-day recorded sales, costs, and expenses across approved branches. Apply
`MERCHANT_BUSINESS_BRANCHES_MIGRATION.sql` and
`MERCHANT_MULTI_LOCATION_CONTROLS_MIGRATION.sql` after the branch controls'
documented inventory, subscription, smart stock-alert, and supplier invoice
cost prerequisites. Transfers retain invoice-synced batch costs. Approved
shared price and stock-target controls update the matching offer and stock-alert
setting at currently approved branches; later branches need their own approval.
The consolidated view requires an
active Multi-location plan and does not present missing costs as profit.

## Admin accounting and product profitability

Apply `FINAL_ESTABLISHMENT_SQL.sql` and `ORDER_FINANCIAL_LEDGER_MIGRATION.sql`
first, then apply `FINANCE_ACCOUNTING_V1_MIGRATION.sql`. The finance migration
adds optional per-product cost/tax assumptions, checkout-time unit-cost
snapshots, an append-only double-entry journal, expense and externally confirmed
refund records, and manual settlement imports. The Admin and Lord **Finance**
pages use this data for per-product profitability scenarios, recorded P&L, and
an audit trail.

Enter and verify every product cost assumption before relying on its estimate.
The historical sales range uses up to six complete months of observed quantities
and is not a probability forecast. Order totals are not split into tax liability,
so these reports are not statutory/tax filings. A refund entry records a refund
already issued elsewhere; it does not initiate a payment. Settlement imports
must be matched manually to one completed order for the exact amount; provider
and bank feeds, split/net settlement allocation, and automatic reconciliation
are not connected. Apply and verify this migration in staging before deploying
the updated checkout or enabling finance data in production.

The pricing planner lets admins test another selling price or promotion discount
before changing a live product price. Its optional marketing-budget toggle
allocates the discount value to a scenario budget (discount per unit × planned
monthly units); it does not create an accounting transaction or double-deduct
the discount from modeled profit. Record actual advertising/promotion spending
as a `marketing` expense in Finance. A discounted order is currently journaled
at the amount charged to the customer, not reclassified automatically as a
marketing expense.

Apply `MERCHANT_OPERATIONS_TOOLKIT_MIGRATION.sql` for owner-only staff shift
scheduling and returnable crate/bottle/keg movement records at
`/merchant/operations`. Shift overlaps for the same staff email are rejected.
Container balances are a manual ledger and should be reconciled with supplier
statements; the app does not settle deposits or charge customers.

After that migration, apply `MERCHANT_STAFF_TASKS_MIGRATION.sql` to add
location-scoped opening, closing, and shift-handover checklists to
`/merchant/operations`. Owners can assign tasks and record completion; task
completion is associated with the verified account that marked it done.

## Supplier procurement

After `MERCHANT_OPERATIONS_MIGRATION.sql`, apply
`MERCHANT_SUPPLIER_PROCUREMENT_MIGRATION.sql`. Owners can create location-bound
purchase requests, compare itemized supplier quotes, award one, record supplier
acceptance and delivery, and retain invoice references from
`/merchant/procurement`. Supplier invitations are private bearer links; the
merchant must deliver them directly to the intended supplier. The app does not
send supplier email.

For private invoice capture and carefully verified product costs, first apply
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql` and the merchant billing
migrations in the order documented above, along with
`MERCHANT_OPERATIONS_MIGRATION.sql` and
`MERCHANT_SUPPLIER_PROCUREMENT_MIGRATION.sql`; then apply
`MERCHANT_SUPPLIER_INVOICE_COSTS_MIGRATION.sql`. This final migration adds a
private `merchant-supplier-invoices` storage bucket, merchant/location-specific
item costs, optional batch costs with their units, and append-only cost audit
records. The merchant must confirm an order as received before attaching one
PDF/JPEG/PNG/WebP invoice (maximum 10 MB) to it. Files are uploaded by the
authenticated server flow, are never public, and can only be opened using a
short-lived signed URL after the same account, location, and active Growth or
Multi-location entitlement checks.

Merchants manually match invoice lines to products in that location's approved
catalog and enter the printed per-unit amount and unit; invoice totals are
never divided or used to infer product costs. A separate confirmation updates
only that location's recorded product cost and, if selected, a matching
location/product stock lot. It does not change the global catalog product cost,
stock quantity, or invent unit conversions. The source invoice, matched lines,
actor, time, and before/after item and batch cost values are retained for audit.

## Merchant events and consented customer groups

Apply these migrations in order: `FINAL_ESTABLISHMENT_SQL.sql`,
`MERCHANT_OPERATIONS_MIGRATION.sql`, `OPERATIONAL_FEATURES_MIGRATION.sql`,
`CRM_CONSENT_MESSAGING_MIGRATION.sql`,
`MERCHANT_EVENTS_AUDIENCES_MIGRATION.sql`,
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`,
`MERCHANT_PILOT_BILLING_MIGRATION.sql`, then
`MERCHANT_PROMOTED_OFFERS_MIGRATION.sql`. If the offers migration previously
failed because `public.merchant_customer_groups` was missing, rerun the updated
offers migration; it now creates that table idempotently. Still apply the events
migration first so its audience-count and event-publishing functions are present.
In `/merchant/events`, Growth and
Multi-location owners with an active trial or a paid subscription period can
create groups based on completed order count, spend, and recency, then draft
events and offer messages for one location. Audience counts and in-app
notifications require both marketing consent and in-app marketing consent;
customers must also have completed an order at that location. Merchant users
see aggregate behavior only, never customer names or contact details. Repeat
customer and average-spend statistics are suppressed below five consenting
customers. Offer/event delivery is in-app only; external ad-network placements,
SMS, email, and WhatsApp campaigns are not provided.

After those prerequisites, apply `MERCHANT_RETENTION_ACTIONS_MIGRATION.sql`.
It adds lapsed (no completed order in 30-180 days) and repeat-buyer (at least
two completed orders) cohorts to the existing merchant group flow. Outreach
continues to require both marketing consent flags and a completed order at that
location. Offer outcome metrics count same-location orders placed after an
offer was published and are labeled as association, not causal lift. Aggregate
results are suppressed below five customers.

For exact campaign-code tracking, apply
`MERCHANT_OFFER_CODE_ATTRIBUTION_MIGRATION.sql` only after completing the
offer migration chain above, including `FINAL_ESTABLISHMENT_SQL.sql`,
`MERCHANT_OPERATIONS_MIGRATION.sql`, and `MERCHANT_PROMOTED_OFFERS_MIGRATION.sql`.
If its prerequisite check fails, the error now names the missing tables; apply
the corresponding prerequisite migrations, then rerun the attribution
migration. Customers can enter a merchant code separately from discount
coupons; the code does not change the price. Checkout records a code only when
the cart includes a product offered by that approved merchant. The merchant
dashboard counts matching delivered orders, suppresses results below five, and
labels code use as an attribution signal rather than proof that the offer
caused the order.

For editable email and WhatsApp offer previews, also apply
`MERCHANT_PROMOTED_OFFER_CREATIVE_MIGRATION.sql` after
`MERCHANT_PROMOTED_OFFERS_MIGRATION.sql`. Merchants can save subject/body copy,
emoji, and an HTTPS image URL in a draft and preview the email and WhatsApp
layouts. These previews do not send external messages; publishing continues to
send only the consent-gated in-app notification. Email requires a separate
merchant-scoped email opt-in and unsubscribe flow, while WhatsApp promotions
require an approved Meta marketing template and explicit WhatsApp marketing
consent before outbound delivery can be added.

## Merchant reliability and support

The merchant insights page reports recorded ETA and handoff signals from the
existing fulfillment and delivery ledgers. Missing ETA or delivery timestamps
are shown as not assessable, not as late. Apply the documented merchant
operations and `DELIVERY_ENGINE_AND_BUZZ_MIGRATION.sql` prerequisites for the
ETA fields and delivery lifecycle data.

For missing or wrong order items, merchants can submit a refund review request,
suggest a replacement that currently has enough recorded stock, or ask OnBar
to contact the customer. These requests are attached to the existing merchant
incident queue. They do not notify customers, reserve stock, alter orders, or
issue refunds; support/admin review is still required.

`/merchant/support` creates and tracks tickets in the existing
`support_tickets` table and shows basic catalog/order database checks. Apply
`FINAL_ESTABLISHMENT_SQL.sql` or `OPERATIONAL_FEATURES_MIGRATION.sql` for that
table and `MERCHANT_STAFF_ROLES_MIGRATION.sql` when staff accounts need access.
The status checks do not verify payment, messaging, or delivery-provider uptime.

## KRA/eTIMS readiness

`/merchant/tax` shows recorded sales and expenses and can export an internal
bookkeeping CSV. The export is explicitly not tax-ready, eTIMS-certified, or a
tax submission. Live eTIMS submission remains disabled until an authorized
provider, verified API specification, merchant tax identifiers, and credentials
are configured and tested.

## Growth calendar and publishing queue

If the Admin Growth Calendar reports that it cannot load the publishing queue,
apply `CONTENT_CALENDAR_QUEUE_MIGRATION.sql` in the Supabase SQL Editor. The
migration installs the content master, variants, social account, compliance
rule, and publishing queue tables used by the calendar and publishing engine.
Calendar reads and writes go through the protected admin API, so the migration
keeps direct browser access revoked. The API also reports an actionable setup
message until this migration has been applied.

## Game Night analytics

After `FINAL_ESTABLISHMENT_SQL.sql` and
`SECURITY_HARDENING_MIGRATION.sql` are installed, apply
`GAME_NIGHT_ANALYTICS_MIGRATION.sql` in the Supabase SQL Editor. It adds an
indexed, service-role-only aggregation function for page opens, game starts,
open-to-play conversion, mode selection, online-room activity, and gameplay
moves. The Admin dashboard is under **Growth → Game Night Analytics**.
Tracking uses the existing consent-gated analytics pipeline; visitors who
decline analytics are not counted, and player names and room invite codes are
not recorded.

## Email Command Center

After the core schema plus `OPERATIONAL_FEATURES_MIGRATION.sql`,
`CRM_CONSENT_MESSAGING_MIGRATION.sql`, and
`TICKETING_EMAIL_DELIVERY_MIGRATION.sql` are installed, apply
`CUSTOMER_NOTIFICATION_AUTOMATION_MIGRATION.sql`, then
`CUSTOMER_NOTIFICATION_CONFIRMATION_MIGRATION.sql`, then
`JMSURF_EMAIL_WEBHOOK_MIGRATION.sql`, then
`EMAIL_COMMAND_CENTER_MIGRATION.sql`. The sequence installs order-notification
history, provider event tracking, direct operational-email audit records, and
the bounce/complaint suppression list used by campaign sends. Configure the
JMSURF sender key/from address and signed webhook secret in Vercel; set the
provider callback URL to `/api/webhooks/jmsurf-mail`. The admin interface is
available under **Patrons → Email Command Center**. Marketing sends stay limited
to consented lists. Inbound email parsing requires a separate inbound provider
and is not included in this outbound setup.

## Multi-level member referrals

After applying `LOYALTY_POINTS_MIGRATION.sql`, run
`REFERRAL_CHAIN_POINTS_MIGRATION.sql` in the Supabase SQL Editor. It creates
the private referral relationship table and the server-only function used to
award the configured welcome bonus to a new member and exactly 3 points to
their inviter and every earlier inviter in that referral chain. Chain points
are applied only once per referral and referral activity plus referred
delivered turnover are available in the Admin customer directory.

## Product page food pairings

If the Admin product editor cannot save food-pairing suggestions or the customer
product page does not show them, run `PRODUCT_PAIRING_SUGGESTIONS_MIGRATION.sql`
in the Supabase SQL Editor. The Admin editor writes to
`products.pairing_suggestions`, and the storefront reads that same column.

## Order history product links

Apply `ORDER_ITEM_PRODUCT_RETENTION_MIGRATION.sql` to prevent catalog product
deletion from erasing the product link on historical order items. Products used
on orders must be hidden or marked unavailable instead of deleted. Existing
order items whose product link is already null are preserved for review; the
migration does not guess or rewrite their original products.

## Admin dashboard recovery

The analytics, finance, staff, and dispatch dashboards expect schema that may not
be present in older databases. Apply migrations in this order using the Supabase
SQL Editor:

1. `FINAL_ESTABLISHMENT_SQL.sql`
2. `MERCHANT_OPERATIONS_MIGRATION.sql`
3. `DISPATCH_MIGRATION.sql`
4. `COD_RIDER_DISPATCH_MIGRATION.sql`
5. `AUTH_SECURITY_MIGRATION.sql`
6. `ADMIN_DASHBOARD_RECOVERY_MIGRATION.sql`

The recovery migration adds the missing rider and staff fields, restores the
analytics RPC functions, and creates the legacy tax-ledger and reconciliation
staging tables expected by the finance widgets. It also creates the rider
wallet table if it is missing, so the dashboard recovery script can proceed
without a separate delivery migration. It is additive and idempotent;
it does not backfill financial/tax entries or mark reconciliation records as
matched. Those widgets will correctly report only the records that actually
exist after applying it.

The admin APIs use the server-side `SUPABASE_SERVICE_ROLE_KEY`. Keep that key
server-only; the recovery migration denies direct browser access to its finance
tables.

## Customer visit and order peak hours

After applying `FINAL_ESTABLISHMENT_SQL.sql`,
`MERCHANT_OPERATIONS_MIGRATION.sql`, `SECURITY_HARDENING_MIGRATION.sql`, and
`LIVE_CUSTOMER_JOURNEY_MIGRATION.sql`, apply
`CUSTOMER_TIME_ANALYTICS_MIGRATION.sql`. It adds a service-role-only analytics
function for the last 30 or 90 complete days. The Admin **Analytics → Peak
Hours** tab shows a weekday/hour heatmap, average hourly/weekday activity,
storefront-to-purchase funnel, recorded consented-session traffic sources, and
approved merchants' configured weekly schedules in Africa/Nairobi time.
Visitors are distinct, currently-consented sessions per local day/hour; sessions
whose analytics consent is false are excluded. Orders exclude cancelled/failed
statuses, and revenue includes only orders marked paid or delivered. The report
does not infer optimal email timing because email opens and clicks are not part
of this data source. Merchant hours are configured schedules, not proof that a
location is physically open. New source labels use campaign `utm_source` values
or the recorded referrer host; old generic “Direct” values are reported as
unattributed because their original referrer was not saved. Keep
`SUPABASE_SERVICE_ROLE_KEY` server-only. Traffic insights will be sparse when
customers have not opted in to analytics or the store has little visit/order
history.

## Consent-based live customer journeys

After applying `FINAL_ESTABLISHMENT_SQL.sql` and
`SECURITY_HARDENING_MIGRATION.sql`, apply
`LIVE_CUSTOMER_JOURNEY_MIGRATION.sql`. The Admin and Owner Live Activity pages
then load sessions and page journeys through the authenticated
`/api/admin/behavior/live` endpoint, which requires an admin or owner session and
returns only visitors who opted into analytics. The dashboards refresh every 10
seconds. Private routes and URL query strings are omitted from displayed paths;
customers who decline or revoke analytics consent are not included.

Keep `SUPABASE_SERVICE_ROLE_KEY` server-only. Existing sessions default to no
analytics consent and therefore stay hidden unless the visitor opts in again.

## Merchant order alerts

After applying `FINAL_ESTABLISHMENT_SQL.sql`, `MERCHANT_OPERATIONS_MIGRATION.sql`,
`DISPATCH_MIGRATION.sql`, and `MERCHANT_ORDER_ALERTS_MIGRATION.sql`, apply
`ORDER_DISPATCH_AUTOMATION_MIGRATION.sql`.
`MERCHANT_ORDER_ALERTS_MIGRATION.sql` creates private merchant contact/device/
delivery-log storage and atomic accept, decline, and timeout functions. The
dispatch automation migration adds the durable ready-order rider queue.

Configure the web application and the separate alert-worker service with
`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_BASE_URL`
(the deployed OnlineBar origin), `REDIS_URL`, `INTERNAL_API_SECRET`,
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`,
`TWILIO_ALERT_TOKEN_SECRET`, `WEB_PUSH_VAPID_PUBLIC_KEY`,
`WEB_PUSH_VAPID_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT`. Generate VAPID keys with
`npx web-push generate-vapid-keys`; keep private keys server-side. The worker
must run continuously as a separate process with `npm run worker:merchant-alerts`.
The web process schedules 20-second SMS, 45-second voice, and 60-second timeout
jobs in Redis; the worker sends the Twilio messages/calls, records provider
status callbacks, and invokes the authenticated internal dispatch endpoint to
alert newly allocated merchants after a timeout. It also polls the durable
ready-order dispatch queue and runs the existing rider eligibility, vendor
readiness, and road-distance checks before assigning a rider. Configure
`INTERNAL_API_BASE_URL` for the deployed app origin if `NEXT_PUBLIC_BASE_URL`
is not available to the worker. Dispatch retries every minute; after 20
unsuccessful attempts, the order is left for manual review. Configure adequate
Redis persistence and monitor the worker heartbeat in the merchant workspace.

Twilio credentials, an approved sender/number, Redis, VAPID keys, the migration,
and the continuously running worker are required for live delivery. The browser
health check cannot verify phone volume or battery-optimization settings.
The merchant terminal also has an optional in-tab new-order chime with adjustable
browser playback volume and a temporary visual alert; staff must enable sound
with a user gesture. Browser audio cannot override device mute/system volume or
guarantee playback while the browser is suspended, so it supplements rather than
replaces push, SMS, and voice escalation.

## Shared merchant stock catalog

After `MERCHANT_OPERATIONS_MIGRATION.sql`, apply
`MERCHANT_STOCK_COUNTS_MIGRATION.sql`. It adds an account-scoped merchant stock
count operation and an admin-only catalog summary over the existing batch and
movement ledger. Vendor count increases require the actual lot code, and
alcohol retailers must attest to excise stamps. Count decreases are recorded as
immutable adjustments and cannot consume stock already allocated to orders.
Stock updates include the count previously shown to the merchant; if another
device or an order changes availability first, the server rejects the stale
count so the merchant can refresh and recount. The merchant workspace writes
to this ledger; the Admin Traceability catalog re-reads it every 15 seconds.
Regular, food, and alcohol merchant workspaces all link to the same stock
editor. Merchants can record a daily stock confirmation; the Verified Stock
badge is shown only while no later stock movement invalidates that check.
Dispatch checks the same stock summary before offering a merchant for a new
order, while preserving merchants that already hold a reservation for that
order. The approved catalog is filtered to the merchant's business category.
Merchants can submit updated proposed prices for products already in their
approved catalog; these proposals are audited and remain non-customer-facing
until OnBar reviews them. No second stock table is created.
Web push uses the phone's normal notification behavior and cannot provide a
reliable looping lock-screen alarm; native Android alert support remains a
separate rollout step. Test on staging with real devices and provider accounts
before launch.

After the stock migration, apply `MERCHANT_CATALOG_PRICE_REVIEW_MIGRATION.sql`
to enable the merchant price-request and admin review flow. A merchant request
is stored as pending and does not change checkout. An authorized Admin inventory
manager must approve it; approval updates the shared `products.price` for a base
price request or the selected entry in `products.variant_prices` for a size
request. Both are used for future storefront reads and checkouts, while existing
order item prices remain unchanged. Rejecting a request leaves the catalog
price unchanged. Only one request per product can be pending at a time. Deploy
the application code and this migration together, then test base and size
requests, their pending display, approval/rejection, and a fresh storefront read
on staging.

## Merchant smart stock alerts

After applying `MERCHANT_OPERATIONS_MIGRATION.sql`,
`MERCHANT_STOCK_COUNTS_MIGRATION.sql`, and `MERCHANT_ORDER_ALERTS_MIGRATION.sql`,
apply `MERCHANT_SMART_STOCK_ALERTS_MIGRATION.sql`. It adds private per-product
threshold settings and atomic de-duplication, using the existing stock summary
and merchant push subscriptions. A merchant or manager can set a threshold in
the inventory workspace; `0` disables the reminder. Recipients need an active
push subscription configured in the merchant **Alerts** section.

The existing `npm run worker:merchant-alerts` process must be running with
`INTERNAL_API_SECRET`, `INTERNAL_API_BASE_URL` (or `NEXT_PUBLIC_BASE_URL`), and
the web-push VAPID settings documented above. It checks every 30 seconds and
sends a generic product/quantity reminder when available stock is at or below
the configured threshold. Duplicate pushes are throttled to one per product
per low-stock episode; failed sends retry no more often than every 10 minutes.
A successful reminder is sent again only after stock rises above and later
falls back to the threshold. Push delivery still depends on browser permission,
device connectivity, and a valid subscription.

## Dispatch fulfillment recovery

After `MERCHANT_OPERATIONS_MIGRATION.sql`, `DISPATCH_MIGRATION.sql`, and
`COD_RIDER_DISPATCH_MIGRATION.sql`, apply
`DISPATCH_FULFILLMENT_RECOVERY_MIGRATION.sql`. It adds an audited admin update
for verified merchant pickup coordinates, delivery radius, and saved landmark
directions. Admins can search the merchant's address or landmark, select a
matching map result, and fine-tune the pin by dragging or tapping the map. The
dispatch board shows saved directions for selected merchants. The migration also makes
allocation retries report every order line—including deleted/unlinked products
and products with no recorded sellable stock. A retry never guesses an item,
creates stock, or bypasses payment, merchant, location, or rider checks.

## Merchant business accounts and branches

After applying `MERCHANT_OPERATIONS_MIGRATION.sql`,
`MERCHANT_ONBOARDING_EXPERIENCE_MIGRATION.sql`,
`VENDOR_ONBOARDING_PIPELINE_MIGRATION.sql`, and
`ONBOARDING_INVITES_MIGRATION.sql`, apply
`MERCHANT_BUSINESS_BRANCHES_MIGRATION.sql`. A merchant signs in with a verified
account email that exactly matches an already-approved primary merchant
application, then opens `/merchant/business` to create the owner account.
Owners can generate single-use branch onboarding links; every branch completes
the normal goods, hours, location, and compliance flow and remains pending
review until approved. Owners can pause or resume orders for approved branches.

## Merchant daily closeout and weekly insights

After applying `MERCHANT_OPERATIONS_MIGRATION.sql`, apply
`MERCHANT_DAILY_CLOSEOUT_MIGRATION.sql`. It adds an owner-entered daily closeout
with an append-only change history and enables the existing operational issue
report to classify missing and wrong items. The merchant insights page reuses
the current stock-count, stock-movement, incident, and vendor-performance
records; it does not create duplicate inventory or issue ledgers.

Delivered item values are calculated from fulfillment events and the merchant's
existing order-item stock trace. The owner-entered cash, M-Pesa, refund, and fee
amounts are not independently verified against a payment provider, bank, or
OnBar payout. The collection gap is an operational review signal, not a
settlement or earnings claim. Stock adjustments are presented as counts and
units, not as an independently verified stock-accuracy percentage. Only the
verified owner account linked to an approved location can save closeouts.
The branch overview counts distinct orders with fulfillment events in the last
seven days; it does not calculate branch revenue or payout allocation.

The branch onboarding link is a bearer credential: share it only with the
intended branch manager and regenerate it if it is exposed. It expires after
seven days and can be used once. Location PINs, manager accounts, KRA data,
payout credentials, and revenue sharing are intentionally not part of this
release; do not treat the owner account as an accounting or settlement system.

## Rider assignment alerts

After applying `DISPATCH_MIGRATION.sql`, apply
`RIDER_ORDER_ALERTS_MIGRATION.sql`. Riders must enable push notifications in
Rider Command while signed in. On an automatic or admin-confirmed assignment,
the server sends a web push immediately, queues a Twilio SMS escalation after 20 seconds,
and escalates to voice at 45 seconds. If no approved merchant accepts within
60 seconds, the server redistributes the paid order and the admin dispatch
queue can take control of rider scheduling.
The existing `worker:merchant-alerts` process handles both merchant escalations
and rider SMS, and now also processes ready-order automatic dispatch jobs.
Redis, Twilio, VAPID keys, and an always-running worker are required for those
notification channels.

Automatic dispatch is queued only after the merchant records `ready`; every
allocated merchant must be ready, in-radius, and have valid stock before rider
assignment. Rider verification, fresh location, capacity, payment proof, and
road routing are still enforced. If no eligible rider is found after 20
one-minute retries, the order remains available for manual dispatch review.
Assignment notifications do not mean the rider accepted the mission; rider
delivery status and the existing secure handover checks remain authoritative.

## Rider verification onboarding

After applying `DISPATCH_MIGRATION.sql` and
`ADMIN_DASHBOARD_RECOVERY_MIGRATION.sql`, apply
`RIDER_ONBOARDING_SECURITY_MIGRATION.sql`. The public rider onboarding form
uploads verification photos and submits rider details through
`/api/rider/onboarding/verification`; it must not query or write
`rider_status` directly from the browser. The migration keeps that table and
the `rider-verifications` bucket private to the server service role.

## Rider battery telemetry and screen preview

Apply `RIDER_BATTERY_TELEMETRY_MIGRATION.sql` after `DISPATCH_MIGRATION.sql`.
It removes the misleading default battery reading and adds a timestamp for
device-reported battery samples. The rider web app reports battery only where
the browser exposes the Battery Status API; unsupported devices remain
“Not recorded.” Admin and Owner views show the reading age and only treat
samples up to five minutes old as current.

The rider device preview on an authorized rider profile renders the
read-only rider dashboard using the latest rider and active-order data. It is
available when the rider has no active order as well. This is not a remote
screen capture and cannot expose device-only state such as notifications,
browser permissions, or the physical phone display.

## Rider self-service sign-in PIN

After applying `SECURITY_HARDENING_MIGRATION.sql` and
`RIDER_ACCOUNT_PIN_RESET_MIGRATION.sql`, apply
`RIDER_SELF_SERVICE_PIN_MIGRATION.sql`. Riders can then change their four-digit
sign-in PIN from the Security section of the rider terminal. The API requires
the current rider session and current PIN, rate-limits attempts, and records
successful changes in `rider_account_security_events`. Temporary PINs set by
administrators cannot be used as a new PIN.

## Rider delivery PIN and ID check

After applying `DISPATCH_MIGRATION.sql` and
`DELIVERY_ENGINE_AND_BUZZ_MIGRATION.sql`, apply
`RIDER_DELIVERY_SAFETY_MIGRATION.sql`. It creates a six-digit PIN when a rider
is assigned, exposes it only to the customer through phone-verified delivery
tracking, and requires the rider to confirm the customer ID check and enter the
matching PIN before the delivery transition and commission are committed.
Apply this migration after legacy all-in-one or delivery migrations so the older
three-argument delivery RPC cannot bypass the handover checks.

## Rider doorstep handover and payments

After applying `RIDER_DELIVERY_SAFETY_MIGRATION.sql` and
`RIDER_TERMINAL_WORKFLOW_MIGRATION.sql`, apply
`RIDER_DOORSTEP_PAYMENT_MIGRATION.sql`. It adds a hashed, single-use four-digit
handover code that expires after ten minutes, attempt lockout, and audited
cash/M-Pesa/scan-to-pay records. Rider completion is atomic: the code, in-person
ID confirmation, payment, delivery status, and existing rider commission must
all pass server-side checks. The old assignment PIN is no longer returned by
customer tracking or delivery notifications.

Configure `RIDER_HANDOVER_CODE_SECRET` with a stable, private random secret and
create an approved Meta WhatsApp template named by
`WHATSAPP_DELIVERY_CODE_TEMPLATE_NAME`. The template must include four body
parameters in this order: customer name, order number, one-time code, and
tracking URL. The customer must have WhatsApp delivery notifications enabled.
Do not include the code in ordinary status notifications.

M-Pesa prompts use Safaricom Daraja STK Push and require
`MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_PASSKEY`,
`MPESA_SHORTCODE`, and `MPESA_ENVIRONMENT` (`sandbox` or `production`), plus
the public HTTPS origin in `NEXT_PUBLIC_BASE_URL`. A successful callback is
checked against the saved order, amount, phone, checkout request, and a
Safaricom STK query before it is recorded as paid. Scan-to-pay displays a QR
for a Paystack-hosted checkout link; Paystack must have its webhook configured
for `/api/paystack/webhook`. The checkout requires a customer email and offers
the payment channels enabled for the Paystack account. Cash is recorded as a
rider-confirmed physical collection; it is not provider-verified.

The customer checkout offers online payment or Cash on Delivery. Apply
`COD_RIDER_DISPATCH_MIGRATION.sql` after `DISPATCH_MIGRATION.sql` to make
confirmed COD orders available for assignment once merchant fulfillment is
verified. The order remains unpaid until its assigned verified rider presents
the available doorstep options after ID and one-time handover-code checks
(cash, M-Pesa prompt, or scan-to-pay). This keeps the customer order record
consistent while preserving an auditable payment method at the door.

Test all provider callbacks and receipt notifications in staging before
production. Do not mark an M-Pesa or QR attempt paid manually in the database.

## Owner order-flow timeline

After applying `FINAL_ESTABLISHMENT_SQL.sql` and `DISPATCH_MIGRATION.sql`, apply
`ORDER_FLOW_VISIBILITY_MIGRATION.sql`. The owner order workspace at
`/lord/orders` then shows a per-order status timeline and refreshes it every 15
seconds. New orders, payment updates, rider progress, and admin transitions are
recorded with timestamps and the actor where available. History begins at
migration time; earlier order steps cannot be reconstructed.

The migration also provides locked, atomic status-transition functions for
single and bulk admin updates and verified-rider assignment. The API does not
fall back to direct status writes if those functions are missing: apply the
migration rather than bypassing the state machine. Payment callbacks remain
the authority for online payment confirmation.

After merchant operations and dispatch are installed, apply
`ORDER_DISPATCH_AUTOMATION_MIGRATION.sql` to create the service-role-only
durable rider-dispatch queue. The database enqueues an order when a merchant
records it ready. The continuously running `worker:merchant-alerts` process
claims jobs with a lease, calls the protected automatic-dispatch route, and
retries transient unavailability. Dispatch still requires the order's verified
payment (or supported COD state), fully accepted and ready merchant allocations,
in-radius stock, and an eligible rider. Configure `INTERNAL_API_SECRET` and
`NEXT_PUBLIC_BASE_URL` or `INTERNAL_API_BASE_URL` on the worker; apply the
migration before expecting automatic assignment. Orders that exhaust 20 retries
are marked for manual review rather than silently discarded.

## Delivery merchant scorecard

After the merchant operations and dispatch migrations are installed, apply
`DELIVERY_VENDOR_SCORECARD_MIGRATION.sql`. It adds service-role-only reporting
views that calculate actual merchant accept/reject response times from order
creation, fulfilment totals, and exceptions. It also adds an audited admin RPC
for pausing or resuming new orders without changing a merchant's weekly hours.
The response-time metric is explicitly order-created-to-decision; it is not an
offer-delivery timestamp. No rating, preparation-time, or timeout figures are
invented where the current event ledger does not record them.

## Vendor categories and performance rankings

After applying `FINAL_ESTABLISHMENT_SQL.sql`,
`MERCHANT_OPERATIONS_MIGRATION.sql`, `DISPATCH_MIGRATION.sql`, and
`DELIVERY_VENDOR_SCORECARD_MIGRATION.sql`, apply
`DELIVERY_VENDOR_PERFORMANCE_MIGRATION.sql`. It adds retailer, wholesaler, and
street-food targets; preparation commitments; compliance reporting; and
type-separated town rankings. Existing business types map to categories:
bars to retailers, suppliers to wholesalers, and kitchens, restaurants, and
food vendors to street-food vendors. The onboarding API enforces that mapping
so alcohol-licence requirements continue to match the dispatch eligibility
checks. Alcohol licence expiry dates are required; businesses without a current
licence are paused, and the dispatch eligibility check also excludes expired
licences. Schedule `SELECT
public.pause_alcohol_vendors_without_current_licence();` daily in Supabase to
keep the merchant availability state in sync after a licence expires. The
merchant workspace and delivery scorecard read the same view.

The score uses recorded accept/reject, ready, delivery, rating, and formally
vendor-attributed complaint data. Response time is order-created-to-decision,
not routed-offer latency; the current workflow does not record offer timeouts.
Ratings and complaints are not populated until their customer feedback and
adjudication write paths are deployed. Apply this migration to staging first
and verify the existing document requirements and merchant data before
production.

## Vendor launch pipeline

Apply `VENDOR_ONBOARDING_PIPELINE_MIGRATION.sql` to staging first. It adds the
private, admin-only lead ledger, type-specific field checklists, visit
check-ins, activity history, and launch-gate functions. The Admin page is
`/lord/vendor-onboarding`. It tracks retailer, wholesaler, street-food, and
rider leads, requires a future scheduled visit and GPS check-in plus the
required checklist before visit verification, and requires one authorized
operator to record a passed test order before moving a lead to its internal
Live stage. A second-person review is not required.

On an existing project, run `VENDOR_ONBOARDING_SINGLE_REVIEW_MIGRATION.sql`
after `VENDOR_ONBOARDING_PIPELINE_MIGRATION.sql` to remove the second-person
launch gate.

This pipeline is an internal onboarding tracker. It does not create vendor or
rider accounts, upload private documents, send SMS/WhatsApp messages, provision
catalog items, or perform a real test order. Use the existing merchant and
dispatch review flows to activate partners; never use this lead status alone
to enable alcohol sales or rider dispatch. The scorecard reports stored lead
counts and recorded launch duration only; it does not invent order volume or
quality scores.

## Company-specific onboarding links

After applying `VENDOR_ONBOARDING_PIPELINE_MIGRATION.sql` and
`MERCHANT_OPERATIONS_MIGRATION.sql`, apply
`ONBOARDING_INVITES_MIGRATION.sql`. An authorized operator can issue a private
seven-day, single-use link for an individual retailer, wholesaler, or food
vendor from `/lord/vendor-onboarding`. The recipient sees only that company's
application flow; the invited business name and partner category are locked,
and submitting the application associates it with that exact lead. The raw
token is shown only when the link is issued; the database stores its SHA-256
hash. Reissuing a link invalidates the previous one.

The public onboarding route and its application APIs are allowed through the
public launch gate so invited companies can complete the form while the
storefront remains closed. The link does not grant access to the admin
pipeline, other companies, or uploaded documents. Rider leads do not receive
merchant-application links. Apply the migration to staging and test an
invitation through expiry, single-use submission, and admin review before
issuing production links.

## Seller application alerts and approvals

The two seller application forms use separate review queues:

- OnBar partners submit at `/merchant/onboarding`, appear in
  `merchant_applications`, and are reviewed at `/lord/merchants`. Approval
  emails the account-protected `/vendor` entry link.
- Market boutiques submit at `/merchant/register`, appear in
  `mm_merchant_applications`, and are reviewed at `/lord/market`. Approval
  creates the merchant and owner membership in the review transaction, then
  emails the seller dashboard link at `/merchant/dashboard`.

Both submissions send an admin email alert. Configure `ADMIN_EMAIL` or publish
the admin contact email in site settings, and configure a transactional sender
with `JMSURF_MAIL_KEY`/`JMSURF_FROM_EMAIL` or `RESEND_API_KEY`/
`RESEND_FROM_EMAIL`. If email delivery is unavailable, the application remains
saved, the applicant is told not to resubmit, and the admin sidebar continues
to show pending counts; it refreshes every minute and when a review page regains
focus. The queues order newest submissions first.

If the marketing dashboard reports that `marketing_campaigns.name` is missing,
run `ADMIN_DASHBOARD_LOG_FIX_MIGRATION.sql` in the Supabase SQL Editor. It adds
the column and fills existing campaign names from `title` when available.

## Ticketing release waves

For the Online Bar Admin Ticketing module, apply
`TICKETING_CORE_MIGRATION.sql`, `TICKETING_SERVICE_FEE_ADMIN_MIGRATION.sql`,
`TICKETING_SECURITY_MIGRATION.sql`, and
`TICKETING_LIVE_OPERATIONS_MIGRATION.sql` first, then apply
`TICKETING_WAVES_MIGRATION.sql`, `TICKETING_SCANNER_MIGRATION.sql`,
`TICKETING_COMMERCE_MIGRATION.sql`,
`TICKETING_PAYMENT_CURRENCY_FIX_MIGRATION.sql`,
`TICKETING_SALES_REPORT_MIGRATION.sql`,
`TICKETING_EVENT_PUBLISHING_MIGRATION.sql`,
`TICKETING_VENUE_LOCATION_MIGRATION.sql`,
`TICKETING_EVENT_DETAILS_MIGRATION.sql`,
`TICKETING_EMAIL_DELIVERY_MIGRATION.sql`,
`TICKETING_WHATSAPP_DELIVERY_MIGRATION.sql`,
`TICKETING_BUYER_EMAIL_THEME_MIGRATION.sql`,
`TICKETING_PROMOTIONS_MIGRATION.sql`, and finally
`PAYHERO_TICKETING_MIGRATION.sql`. The commerce migration creates the
Paystack-backed standard checkout; the promotions migration adds transactional
promo redemption handling and a promo-aware checkout. Paystack remains the
default ticket provider. Choose PayHero in Admin Settings → Integrations →
Ticket checkout payments and configure server-only `PAYHERO_AUTH_TOKEN` and
`PAYHERO_CHANNEL_ID`; `TICKETING_PAYMENT_PROVIDER` is used only before an admin
choice is saved. The PayHero migration installs regular and promo checkout RPCs
as well as callback processing. Existing databases must apply the promotions
migration before applying or re-running the PayHero migration. After the customer
messaging and ticketing email delivery migrations (including
`CUSTOMER_NOTIFICATION_AUTOMATION_MIGRATION.sql`) are installed, run
`JMSURF_EMAIL_WEBHOOK_MIGRATION.sql` to record signed JMSURF email events and
link them to transactional message records. The owner/admin-only
`/lord/ticketing/sales` report includes purchaser name and email, selected
ticket types and quantities, chosen ticket-email color, and the email send/provider status. Buyer email-color reporting and storage require
`TICKETING_BUYER_EMAIL_THEME_MIGRATION.sql`. Provider-
confirmed delivery requires this webhook migration and a configured signed
JMSURF webhook; a provider accepting a send is not proof that the message
reached the recipient's mail server or inbox. Point the provider webhook at
`/api/webhooks/jmsurf-mail` and configure the matching server-only
`JMSURF_WEBHOOK_SECRET`.
Wave I/II/III configuration, audited admin controls, transactional reservation
gates, and the server-side availability query support public event listings.
The publishing migration installs the owner-only event publish/pause RPC used
by OnBar Admin. It validates approved organizer status, future event dates,
venue details and an available active ticket wave before making an event public.
The venue-location migration adds the OnBar Admin map pin and public entrance,
parking, and transit guidance fields. Apply it before deploying code that reads
or writes those fields. The email-delivery migration installs a service-role-only
delivery ledger and lease-based claim/finish functions so payment callbacks and
the buyer's protected wallet can retry failed ticket emails without issuing
duplicate messages.
The event-details migration adds audited editing for event names, descriptions,
times, doors-open time, age limit, event capacity, cancellation policy, and
HTTPS cover-image URLs. Only the platform owner can edit a live listing; event
capacity cannot be reduced below its active ticket allocation.
The WhatsApp-delivery migration adds buyer phone and encrypted wallet-token
storage plus a private delivery ledger and claim/finish functions for retryable
WhatsApp template messages. Successfully delivered wallet links have their
encrypted token copy removed. Configure the approved Meta template and
server-only WhatsApp credentials before enabling customer purchases. The buyer
email-theme migration stores each checkout's chosen ticket email color on its
order so the automatic ticket email and attached PDF use the buyer's selection.
The email color is optional for payment: if this migration is not installed yet,
checkout continues and ticket email uses the configured default theme. Apply the
migration to enable saving individual buyer theme preferences.

## Demand Intelligence area contacts

For an existing database, run `DEMAND_INTELLIGENCE_CONTACT_NAMES_MIGRATION.sql`
after `DEMAND_INTELLIGENCE_MIGRATION.sql`. It adds the optional waitlist display
name used when an authorized admin opens an area row; the dashboard only shows
contacts who opted in to launch updates.

## Waitlist invitation delivery counts

Apply `WAITLIST_INVITATION_DELIVERIES_MIGRATION.sql` to record each waitlist
invitation delivery (sent or failed) by campaign, member, and opted-in channel.
The admin count reports successfully sent channel messages; it does not count
recipients without channel consent or failed deliveries.
The payment-currency fix adds the KES default required by the checkout RPC on
projects where the original commerce migration is already installed.
Payment verification and ticket issuance are implemented; complete the
documented production configuration and sandbox acceptance before accepting
customer payments.

## Merchant growth and customer care additions

For eligibility-first merchant onboarding, optional cross-device drafts,
consent-based funnel and campaign reporting, and privacy-threshold local
product demand, apply `MERCHANT_ONBOARDING_GROWTH_MIGRATION.sql` after
`FINAL_ESTABLISHMENT_SQL.sql`, `LIVE_CUSTOMER_JOURNEY_MIGRATION.sql`,
`MERCHANT_OPERATIONS_MIGRATION.sql`,
`MERCHANT_ONBOARDING_EXPERIENCE_MIGRATION.sql`, and
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`. Apply
`MERCHANT_PILOT_BILLING_MIGRATION.sql` as well for paid pilot/subscription
outcomes in the report. The migration adds no approval bypass: account
verification, licensing, compliance review and activation checks remain
required. Draft saving is opt-in and excludes uploaded files and alcohol
identity, licence, payment, signature and compliance-attestation details.
The optional local-demand snapshot counts only paid/delivered orders linked
to analytics-consented customer sessions, and suppresses each product below
five eligible sessions. General and alcohol-specific funnel stages and
campaign attribution are recorded only after optional onboarding-analytics
consent; events exclude application values, identity details, documents, and
compliance fields. Admins can view the funnel and campaign outcomes at
`/lord/merchant-onboarding-insights`; campaign and pricing comparisons are
directional reporting, not randomized experiments or proof of causal lift.

Apply `MERCHANT_EXPIRY_WASTE_MIGRATION.sql` after
`MERCHANT_OPERATIONS_MIGRATION.sql` and `MERCHANT_STOCK_COUNTS_MIGRATION.sql`.
The merchant expiry board shows batch age, recorded remaining stock, and
advisory markdown suggestions constrained by the recorded product cost. A
write-off adds an audited `wasted` inventory movement; it does not change order
prices or automatically discount products. Missing or invalid cost evidence
disables markdown suggestions.

For manual, merchant-scoped rewards, apply
`MIDNIGHT_MARKET_FOUNDATION.sql`, then
`MERCHANT_SCOPED_REWARDS_MIGRATION.sql`, then
`MERCHANT_REWARDS_INCENTIVES_MIGRATION.sql` after its documented order,
account-link, and financial-ledger prerequisites. Configure approved merchant
access through the existing account-link and staff-role migrations. Manual
reward awards require an owner or manager to record the customer, purchase
reference, and eligible amount; awards are not automatically inferred from
orders. The loyalty workspace can explicitly link one approved Merchant
Network order source owned by the same verified account; one order source
cannot be linked to multiple reward programs. Birthday, milestone, and
two-sided referral bonuses require merchant configuration, explicit customer
opt-in, a verified delivered single-merchant order, and complete
financial/item-cost evidence. Rider-confirmed delivery records the merchant
delivery event and attempts qualification without blocking delivery. Missing
margin evidence fails closed. This ledger does not modify global loyalty
points or settings.

For wholesale buyer accounts, apply
`MIDNIGHT_MARKET_FOUNDATION.sql`,
`MIDNIGHT_MARKET_MERCHANT_STUDIO_MIGRATION.sql`, then
`MIDNIGHT_MARKET_WHOLESALE_BUYERS_MIGRATION.sql`. Verified buyers can request
access to a merchant's private price list; merchants approve buyers, set
minimum quantities, and respond to quote requests at `/merchant/wholesale`.
Quote requests do not create orders, payment prompts, credit terms, or supplier
procurement records.

Approved Midnight Market merchants can open their existing public shop at
`/market/store/<slug>` from the wholesale workspace. The storefront now offers
a shareable URL and downloadable QR code for its real Market catalog. This
does not create a second catalog for the separate Merchant Network or add a new
checkout/payment flow.

For signed-in customer product-interest insights, apply
`MIDNIGHT_MARKET_CUSTOMER_INSIGHTS_MIGRATION.sql` after
`MIDNIGHT_MARKET_FOUNDATION.sql`,
`MIDNIGHT_MARKET_MERCHANT_STUDIO_MIGRATION.sql`, and
`CRM_CONSENT_MESSAGING_MIGRATION.sql`. Customers must separately allow
analytics and merchant product insights; promotional in-app offers additionally
require in-app marketing consent. Merchants see only product/category
aggregates for the last 30 days, with groups smaller than five suppressed.
Published offers target opted-in customers who recently viewed the selected
product or a product in its category and price band. This tracks product-page
views, scroll depth, active time and listed prices only; it does not report cart
abandonment or purchase conversion because Midnight Market checkout is not
enabled. Product-interest events expire after 90 days. When `pg_cron` is
available, the migration schedules daily cleanup; otherwise configure a daily
Supabase scheduled SQL job to run
`SELECT public.mm_purge_customer_product_visits();`.

After applying `MERCHANT_OPERATIONS_MIGRATION.sql`,
`MERCHANT_STOCK_COUNTS_MIGRATION.sql`,
`MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql`, and
`MERCHANT_STAFF_ROLES_MIGRATION.sql`, apply
`MERCHANT_SUBSTITUTIONS_MIGRATION.sql`. Owners and managers can propose a
same-price, currently stocked replacement for an account-linked active order
from `/merchant/substitutions`, and can configure preferred replacement rules.
Rules only preselect a currently stocked same-price option; customers must
still accept each replacement. Customers accept or decline from their inbox.
Guest orders are not eligible. Acceptance is recorded first and does not change
the order item; a merchant must explicitly apply the approved replacement while
approved, open, and online with sufficient stock. The item price is preserved.

Apply `CUSTOMER_ORDER_ISSUE_TRACKING_MIGRATION.sql` after
`MERCHANT_OPERATIONS_MIGRATION.sql` to add status and an append-only event
history for existing and new customer order complaints. Customers can review
progress at `/profile/order-issues`; merchants can respond to traced issues
from the **Substitutions & issues** workspace. The case shows whether the
merchant or customer acts next. A customer confirmation closes the issue; this
tracker does not automatically issue refunds or change orders.

After applying `MERCHANT_STAFF_ROLES_MIGRATION.sql` and
`ORDER_CHAT_MIGRATION.sql`, customers, merchant owners, and active merchant
staff can exchange bounded in-order messages and use role-specific quick
replies from customer order history and merchant order cards. Chat does not
alter payment, fulfillment, or delivery state. Admins
with order-evidence permissions can review the dispute evidence pack from the
order traceability screen; repeat-complaint signals count distinct orders,
require a complete history, and are review cues only—not proof of fault or
automatic penalties.
If `ORDER_CHAT_MIGRATION.sql` was applied before staff roles were enabled,
reapply its updated version to activate staff chat authorization and
notifications.

Run the focused merchant tests plus `npm run test:reliability`, TypeScript,
ESLint, and `git diff --check` after applying the migrations in a staging
database. The SQL migrations still require staging execution and production
configuration before these database-backed workflows are enabled.
