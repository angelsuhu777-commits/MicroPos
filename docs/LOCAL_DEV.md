# Local development (GitHub Codespaces)

This guide runs PostgreSQL 16, the existing API, and the React/Vite frontend with a synthetic local owner. It does not use Puravigal Accounts SSO.

## Safety boundaries

- The database is puravigal_pos_local on localhost / 127.0.0.1 only.
- Both local CLI scripts refuse NODE_ENV=production; require LOCAL_DEV_AUTH=true, the exact local database name and host, and a generated local-only JWT_SECRET of at least 32 characters.
- The seed refuses to run when any application table contains data. Only schema-owned baseline rows in role_permissions, plans, and global units are ignored by the emptiness check.
- The synthetic users.accounts_user_id is not a real Puravigal Accounts identity. No external request is made to Puravigal Accounts, Render, or Supabase.
- No production authentication code or runtime endpoint is modified. The API still checks JWT signature, issuer, session row, and active organization membership.
- Never commit real credentials. Keep the generated local secret in ignored server/.env only.

## 1. Install dependencies

This repository intentionally has no lockfiles. Install without generating them:

~~~bash
npm install --no-package-lock
cd server
npm install --no-package-lock
cd ..
~~~

Do not use npm ci; do not commit package-lock.json or server/package-lock.json.

## 2. Start PostgreSQL 16

From the repository root:

~~~bash
docker compose up -d postgres
docker compose ps
~~~

Wait until the service is healthy. The database port is published only on 127.0.0.1:5432, and data is stored in the disposable puravigal-pos-local-data Compose volume.

## 3. Configure the local API

~~~bash
cp server/.env.local.example server/.env
node --input-type=module -e 'import fs from "node:fs"; import crypto from "node:crypto"; const file="server/.env"; const env=fs.readFileSync(file,"utf8"); fs.writeFileSync(file, env.replace(/^JWT_SECRET=.*$/m, "JWT_SECRET=" + crypto.randomBytes(32).toString("hex")));'
~~~

Keep NODE_ENV=development, LOCAL_DEV_AUTH=true, and the provided localhost-only DATABASE_URL. The command writes a new secret into the ignored file without printing it. Do not copy production .env values here.

## 4. Apply schema and migrations

~~~bash
cd server
npm run local:db:setup
~~~

This guarded local-only command applies database/schema.sql, followed by numbered files under server/migrations/ in sequence. It is separate from the Phase 4A.2 runner and does not enable migrate:up.

## 5. Seed local data and owner

~~~bash
npm run local:seed
~~~

It creates Puravigal Local Test, the owner owner@puravigal.local, a main store, business settings, a no-tax local profile, three sample products, two customers, two suppliers, one sample purchase, one paid invoice, a payment, stock balances/movements, and local auth session tokens. There is no password login. The command prints a one-line browser snippet containing only the local access and refresh tokens (never the JWT secret).

## 6. Start API and frontend

Use two terminals.

Terminal 1 (API):

~~~bash
cd server
npm run dev
~~~

Terminal 2 (frontend, repository root):

~~~bash
npx vite --config vite.config.local.js
~~~

The local Vite config extends the existing vite.config.js, listens on 0.0.0.0, and proxies /api to http://127.0.0.1:4000. Open only the Vite frontend on port 5173 in Codespaces. Do not forward API port 4000 or database port 5432; remove an auto-forwarded API port entry if Codespaces detects it.

No second forwarded port, VITE_API_URL, or CORS_ORIGIN is needed. With VITE_API_URL unset, src/api.js uses window.location.origin; browser calls are same-origin to Vite, which proxies them to the API.

## 7. Bootstrap the local session in the browser

1. In the Codespaces browser, open /favicon.svg on the frontend's port 5173 origin. This exact static file exists at public/favicon.svg and loads without starting the React application.
2. Open that tab's DevTools Console and paste the one-line snippet printed by npm run local:seed.
3. After the static asset reloads, navigate to / on the same frontend origin.

The React app reads puravi_access from localStorage before redirecting to Puravigal Accounts. The local access token uses the expected issuer and claim shape, and references the seeded local session. After its 15-minute expiry, the existing refresh flow works because the test user has a synthetic accounts_user_id and the matching refresh-token hash is stored in sessions.

Use this snippet only with the disposable local database and local frontend. Do not share or reuse these tokens elsewhere.

## 8. Reset local data

~~~bash
docker compose down --volumes --remove-orphans
docker compose up -d postgres
cd server
npm run local:db:setup
npm run local:seed
~~~

docker compose down --volumes permanently deletes the local PostgreSQL volume and its test data only.

## Known limitations and verification

server/src/server.js currently calls app.listen(port) without a host setting. The harness leaves server code unchanged; keep API port 4000 unforwarded and let the local Vite proxy reach it over loopback.

Docker Compose and SQL were not executed while preparing this change. PostgreSQL 16 startup, schema/migration execution, seed constraints, API /api/me, refresh after 15 minutes, and Codespaces proxy behavior still require an actual Codespace run.


## 9. Restaurant Phase 1A click-through

The local seed creates T1, T2, T3 and Family-1 but deliberately keeps the organization in **Retail** mode.

1. Sign in as the seeded local owner and open **Settings**.
2. Change Business Mode to **Restaurant** and save. The workspace should reload with the Restaurant-only **Tables** module visible.
3. Open **Tables** and select T1 to start or reopen its active session.
4. Add an existing Demo product, edit its unsent quantity, and remove an unsent line. Return to the floor and reopen the same table to confirm its order remains active.
5. Select **Send KOT**. The first ticket is numbered 001. Add another product and send again to see 002. Select a sent item, enter a cancellation reason, and print its cancellation KOT.
6. Use **View / Print** to open a saved ticket and print using a configured 58mm or 80mm receipt printer.

Restaurant-to-Retail switching is blocked while an order is open or billed. Complete the Phase 1B bill and full-payment steps in section 10 to close the order and release the table.


## 10. Restaurant Phase 1B billing and payment click-through

Continue from the Restaurant Phase 1A walkthrough with an organization in **Restaurant** mode.

1. Open a sample table and add existing products. Send every item quantity to the kitchen with **Send KOT**; the **Bill** action stays disabled while any unsent quantity remains.
2. Once all items have been sent, select **Bill**. The invoice is created from the saved table-order price snapshots and the existing Retail tax, stock, invoice-numbering and audit transaction. The invoice preview opens from the existing invoice component.
3. Close the preview and confirm the table shows **billed** with the invoice total, amount paid and remaining balance.
4. Record a partial payment using a method and amount. The billed table stays occupied and the remaining balance is displayed. Record another payment for the remaining balance.
5. After the invoice is fully paid, the order closes and the table returns to **Available** on the floor.
6. Try an amount greater than the balance to confirm the API rejects overpayment. A retried payment request with the same idempotency key must not create a second payment.

The local seed stays in Retail mode by default. Change it to Restaurant mode through Settings before this walkthrough. The existing Retail Billing module and `POST /api/sales` remain the control path for Retail transactions.


## 11. Restaurant Kitchen Display click-through

Continue with the local owner after changing the organization to **Restaurant** mode.

1. Open **Tables**, choose T1, open the order and add products from the existing menu.
2. Select **Send KOT**. Open **Kitchen** from the Restaurant navigation. The ticket should appear in **New** with the table, KOT number and item quantities.
3. Select **Start preparing**. The ticket moves to **Preparing** and receives its preparing timestamp.
4. Select **Mark ready**. It moves to **Ready** and the T1 floor card shows **Ready to serve**.
5. Select **Mark served** to dismiss it from the active kitchen queue. The ready badge disappears on the next floor refresh.
6. Send another KOT, then cancel a sent quantity from the table order with a reason. Its cancellation KOT appears in Kitchen and follows the same New → Preparing → Ready → Served flow.
7. Leave Kitchen open and verify it refreshes every five seconds. Switch to another browser tab and confirm polling pauses until Kitchen becomes visible again.

Kitchen is restaurant-only. Staff can see Kitchen with the kitchen permission; Tables remains restricted to the tables permission. Owners can access both. Retail navigation remains unchanged.


## 12. Restaurant menu variants and add-ons click-through

Continue with the local owner after changing the organization to **Restaurant** mode.

1. Open **Menu options** and select **Demo Tea 250 g**. The local seed includes Half and Full variants plus an Extras group with Extra milk and Extra sugar.
2. Change a variant price or add another option group. Set the group's minimum and maximum selections, then select **Save menu options**. A stale editor version is rejected instead of overwriting a newer save.
3. Open **Tables**, select T1, and open the table order.
4. Select **Demo Tea 250 g**. Choose Half or Full and any permitted extras, then add it. Repeat with another selection; each different selection appears as its own order line.
5. Verify the line price is the chosen variant price plus selected add-ons. Send a KOT and confirm variant and add-on names appear on the Kitchen display and printable KOT.
6. Bill the table. The invoice line descriptions include the saved variant and add-on choices, while restaurant billing passes the snapshot unit price to the unchanged shared sale transaction.
7. Edit the menu options again and confirm already-open order lines and existing invoice descriptions keep their original snapshots.

The menu editor is owner-only. Table staff can read active option configuration for order entry, but cannot create or change menu options. The feature is Restaurant-only; the Retail module list and POST /api/sales remain unchanged.


## 13. Takeaway and delivery click-through

1. Change the local organization to **Restaurant** mode.
2. Open **Takeaway & delivery**. The local seed includes sample Takeaway and Delivery orders with daily tokens.
3. Create a takeaway order with customer name and phone. Confirm the active store assigns the next daily token.
4. Create a delivery order and confirm the address is required. Try status, order type, date range and customer/phone/token filters.
5. Open an order, add menu items and optional variants/add-ons, then send its KOT.
6. Confirm the Kitchen display shows order type and token instead of a table number.
7. Bill the order and record payment through the existing restaurant bill/payment flow. Confirm no delivery fee is added.
8. Switch to Retail mode and confirm the Orders module is absent and server-side restaurant-mode checks still reject direct requests.

No delivery charge or aggregator integration is included.


## 14. Restaurant Phase 1C — move and merge table orders

1. In Restaurant mode, open T1 and add an item. Send a KOT so the source order has a kitchen-history snapshot.
2. Select **Move table** and choose the available **T4-MOVE** table. Confirm the order appears on T4-MOVE and the original KOT still shows its original table label.
3. Open T1 and T2 separately, add items to both, and send KOTs. On the source order, choose **Merge order** and select the other open table.
4. Confirm all source items appear in the destination order and the source table becomes available. Its earlier KOT history remains attached to the closed source order.
5. Try a stale browser tab/version and confirm the operation is rejected with a refresh message. Try an occupied move destination and confirm it is rejected.
6. Confirm the audit log records source and destination order/table changes. No invoice, payment, or shared POST /api/sales code is changed.

The local seed adds T4-MOVE and T5-MERGE as empty walkthrough tables. These operations require open dine-in orders in the same store.


## 15. Restaurant Phase 1D — bill discounts and receipt

1. Change the seeded organization to **Restaurant** mode and open T1.
2. Add products, send every quantity to the kitchen, then choose a **Fixed amount** discount or **Percentage** discount. A percentage must be 100% or less; a fixed amount cannot exceed the bill subtotal.
3. Optionally enter a discount reason, then select **Bill**. Confirm the invoice records the discount and the reason without changing the shared Retail sale endpoint.
4. Record two payments against the billed order using different methods, for example cash and UPI. Open **View invoice** and confirm the payment breakdown lists each method and its collected amount.
5. Open **View invoice**. Confirm the saved discount reason appears on the invoice and the payment breakdown groups collected amounts by method (for example, cash and UPI).
6. Select **58mm** or **80mm** receipt width and choose **Print bill**. In the browser print dialog, choose the matching thermal printer/paper size if it is configured.
7. Confirm a partial payment keeps the table occupied; after the remaining balance is collected, the table is released. Retail invoice preview and A4 print behavior remain unchanged.

## 16. Restaurant Phase 1E — reporting

Stage 5 adds a Restaurant-mode reporting view backed by the organization-scoped restaurant order and invoice records. Use a date range to review billed sales, order counts and average bill value; compare dine-in, takeaway and delivery; review payment methods and item sales. Open and unbilled orders are operational activity, not completed sales. Reports are read-only and do not alter invoices, payments, inventory, or the shared Retail reporting endpoint.

## 17. Restaurant Phase 1F — staff permissions

1. Sign in as the organization owner while the organization is in Restaurant mode and open **Settings → Users & roles**.
2. Select a non-owner staff member. The Modules column shows separate Billing, Customers, Inventory, Tables, Kitchen and Reports permissions. Owner rows remain full-access and cannot be edited through the staff permission editor.
3. Enable only the modules required for that staff member and select **Save permissions**. Confirm the updated permissions appear after refresh.
4. Verify staff without Tables permission receive a forbidden response from Restaurant table/order endpoints; staff with Kitchen permission can access kitchen KOT routes. Reports require the Reports permission.
5. Try saving an unknown permission, duplicate permission, changing your own permissions, or editing an owner. The server rejects the request.
6. Switch to Retail mode. The Restaurant permission editor is hidden; existing Retail user role/permission behavior remains unchanged.

Permission updates are organization-scoped, owner-only, validated against the server allowlist, saved transactionally and recorded in the audit log. No schema migration is required because membership permissions already use the organization_users JSONB column.

## 18. Restaurant Phase 1G — customer token display

1. Set the local organization to **Restaurant** mode and open **Takeaway & delivery**. Create a takeaway order and a delivery order, then add menu items and send their KOTs.
2. Open **Kitchen** and move one KOT to Preparing, then Ready. Open **Token display** in another browser tab or screen. Confirm the matching token appears in the corresponding status column without showing customer names, phone numbers or delivery addresses.
3. Create another service order without sending its KOT. Its token appears as Received. After the KOT moves to Preparing or Ready, the token display reflects the latest status on its next refresh.
4. Mark every KOT for an order Served. Confirm the token is Completed. Close and settle an order to confirm it remains Completed for today's token history.
5. Confirm today's tokens are ordered by token number and limited to the active store and organization-local business date. Cancelled orders are excluded.
6. Sign in as Kitchen-permission staff and confirm Token display is available. A staff member without Kitchen permission cannot open the endpoint. Switch to Retail mode and confirm the module disappears and direct requests are rejected.
7. Confirm the display refreshes every five seconds and pauses polling when its browser tab is hidden.

The token display is read-only and shows token number, order type and preparation status only. It uses existing restaurant orders and KOT status history; no migration is required. The Retail navigation and shared sales endpoint remain unchanged.

## 19. Restaurant Phase 1H — reservations

1. Set the local organization to **Restaurant** mode and open **Reservations**. Owners and staff with the Tables permission can use this module; Retail organizations and staff without Tables permission cannot.
2. Create a reservation with guest name, phone, date, start/end time, party size and optional notes. Optionally assign an active table. Leave the table unassigned when seating will be decided later.
3. Confirm the server rejects dates/times in the past, end times not later than start times, parties above the selected table capacity, inactive or cross-store tables, and overlapping reservations for the same table. Two reservations may use the same table when their time ranges do not overlap.
4. Use the date and status filters to review the active store's schedule. The list is scoped to the authenticated organization and active store.
5. Mark a confirmed reservation **Seated**, then **Complete**. A confirmed reservation can also be cancelled or marked No-show. Completed, cancelled and No-show reservations are terminal.
6. Open a second session and try changing a reservation with an old version. Confirm the stale update is rejected and the current schedule can be refreshed.
7. Retry a create request with the same idempotency key and identical details; it returns the original reservation. Reusing that key with different details is rejected.
8. Switch to Retail mode and confirm the Reservations module is hidden and the API rejects direct access. Existing Retail tables, invoices and shared `POST /api/sales` remain unchanged.

Reservations use the organization's configured timezone for future-date validation, retain an audit record for creation and status changes, and use additive migration `0011_restaurant_reservations.sql`, mirrored in `database/schema.sql`. No customer is automatically seated and no sales or billing records are created when a reservation is booked.

## 20. Restaurant Phase 1I — raw materials and product recipes

1. Set the local organization to **Restaurant** mode and open **Recipes & raw materials**. Owners and staff with the Inventory permission can access it; staff without Inventory permission and Retail organizations cannot.
2. Create raw materials such as rice (kg), milk (ml), flour (g), oil (l), or disposables (pcs). Set a low-stock threshold for each.
3. Use **Stock in** to receive a quantity and enter a reason. Confirm the active-store balance increases and the receipt is recorded as a raw-material movement.
4. Select a menu product and add its ingredients with the quantity used for one sold product. Save the recipe, refresh, and confirm the saved recipe and version are retained.
5. Open a Restaurant table, add the menu product, send its KOT and bill it. Confirm the recipe ingredient quantities are deducted from raw-material stock and each deduction is recorded against the invoice.
6. Try billing when an ingredient balance is insufficient. Confirm the bill, invoice, Retail product stock changes and ingredient movements all roll back together; no partial deduction is retained.
7. Add the same product more than once or add multiple products using the same ingredient. Confirm ingredient requirements are aggregated and each material balance is locked before any deduction.
8. Retry a successfully billed order. Confirm the existing invoice is returned and ingredient stock is not deducted a second time. Edit a recipe in a second session and confirm stale versions are rejected.
9. Confirm low-stock status appears at or below the configured threshold. Switch to Retail mode and confirm the module disappears and direct Restaurant inventory requests are rejected.

Raw materials have independent per-store balances and do not reuse Retail product stock. Recipe deductions occur only during Restaurant billing, after the shared sale transaction succeeds and within that same database transaction. No changes are made to shared `server/src/sale.js` or `POST /api/sales`.
