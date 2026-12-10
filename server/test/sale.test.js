import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { executeSaleTransaction } from "../src/sale.js";

const ORG_ID = "10000000-0000-4000-8000-000000000001";
const USER_ID = "10000000-0000-4000-8000-000000000002";
const STORE_ID = "10000000-0000-4000-8000-000000000003";
const PRODUCT_ID = "10000000-0000-4000-8000-000000000004";

function fixture(options = {}) {
  const state = {
    queries: [], invoiceParams: null, itemParams: [], paymentParams: [],
    stockUpdateParams: [], stockMovementParams: [], auditCalls: [],
    existingInvoice: options.existingInvoice || null, invoiceSequence: 0
  };
  const product = {
    id: PRODUCT_ID, name: "Test product",
    selling_price: options.sellingPrice ?? 100, purchase_price: 40,
    stock_tracking: Boolean(options.stockTracking),
    tax_rate: options.taxRate ?? 18, tax_components: []
  };
  const org = {
    id: ORG_ID, name: "Test organization", country_code: "IN",
    currency_code: "INR", gst_enabled: Boolean(options.gstEnabled),
    tax_registration_number: "TEST-GST"
  };
  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (/select \* from invoices where organization_id=\$1 and idempotency_key=\$2/i.test(sql)) {
        return state.existingInvoice ? { rowCount: 1, rows: [state.existingInvoice] } : { rowCount: 0, rows: [] };
      }
      if (/select \* from organizations where id=\$1/i.test(sql)) return { rowCount: 1, rows: [org] };
      if (/select \* from customers where id=\$1 and organization_id=\$2/i.test(sql)) {
        return options.customer ? { rowCount: 1, rows: [options.customer] } : { rowCount: 0, rows: [] };
      }
      if (/select tax_mode from business_settings/i.test(sql)) {
        return { rowCount: 1, rows: [{ tax_mode: options.taxMode || "exclusive" }] };
      }
      if (/select p\.\*,coalesce\(tp\.rate,0\) tax_rate/i.test(sql)) {
        return options.productMissing ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [product] };
      }
      if (/select quantity from stock_balances/i.test(sql)) {
        return options.stock === undefined ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [{ quantity: options.stock }] };
      }
      if (/select negative_stock_allowed from business_settings/i.test(sql)) {
        return { rowCount: 1, rows: [{ negative_stock_allowed: Boolean(options.negativeStockAllowed) }] };
      }
      if (/insert into invoices\(/i.test(sql)) {
        state.invoiceParams = params;
        state.invoiceSequence += 1;
        return { rowCount: 1, rows: [{
          id: "invoice-" + state.invoiceSequence, organization_id: params[0],
          invoice_number: params[3], status: params[4], subtotal: params[7],
          discount_total: params[8], taxable_total: params[9], tax_total: params[10],
          grand_total: params[11], paid_total: params[12],
          currency_code: params[6], tax_snapshot: JSON.parse(params[13])
        }] };
      }
      if (/insert into invoice_items/i.test(sql)) {
        state.itemParams.push(params);
        return { rowCount: 1, rows: [{ id: "invoice-item-" + state.itemParams.length }] };
      }
      if (/insert into payments/i.test(sql)) {
        state.paymentParams.push(params);
        return { rowCount: 1, rows: [{ id: "payment-" + state.paymentParams.length }] };
      }
      if (/insert into stock_balances/i.test(sql)) {
        state.stockUpdateParams.push(params);
        return { rowCount: 1, rows: [] };
      }
      if (/insert into stock_movements/i.test(sql)) {
        state.stockMovementParams.push(params);
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    }
  };
  const helpers = {
    async storeFor(client, orgId, storeId) {
      assert.equal(orgId, ORG_ID);
      const result = await client.query(
        "select id from stores where id=$1 and organization_id=$2 and is_active=true",
        [storeId, orgId]
      );
      assert.equal(result.rows[0]?.id ?? storeId, storeId);
      return storeId || STORE_ID;
    },
    async nextNumber(client, orgId) {
      // Match server.js nextNumber(): lock/read the invoice sequence before insert.
      const result = await client.query(
        "select invoice_prefix,invoice_next from business_settings where organization_id=$1 for update",
        [orgId]
      );
      const settings = result.rows[0];
      if (settings) {
        await client.query(
          "update business_settings set invoice_next=invoice_next+1,updated_at=now() where organization_id=$1",
          [orgId]
        );
      }
      return "INV-000001";
    },
    async audit(client, req, action, entityType, entityId, before, after) {
      state.auditCalls.push({ req, action, entityType, entityId, before, after });
      await client.query(
        "insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9)",
        [ORG_ID, USER_ID, action, entityType, entityId,
          before == null ? null : JSON.stringify(before),
          after == null ? null : JSON.stringify(after), req.ip, req.get("user-agent")]
      );
    },
    sbSafe() { return true; }
  };
  const req = {
    user: { orgId: ORG_ID, sub: USER_ID },
    ip: "127.0.0.1",
    get: () => "sale-characterization-test"
  };
  const d = {
    store_id: STORE_ID, customer_id: options.customer?.id || null,
    currency_code: "INR", discount_total: options.discountTotal ?? 0,
    payment_method: options.paymentMethod || "cash",
    payment_amount: options.paymentAmount,
    payment_reference: options.paymentReference || null,
    idempotency_key: options.idempotencyKey || "retail-sale-key-001",
    items: [{
      product_id: PRODUCT_ID, quantity: options.quantity ?? 1,
      unit_price: options.unitPrice, discount_amount: options.lineDiscount ?? 0
    }]
  };
  return { state, client, helpers, req, d };
}

function saleQueryOrder(state) {
  return state.queries.map(({ sql }) => {
    if (/select \* from invoices where organization_id=\$1 and idempotency_key=\$2/i.test(sql)) return "idempotency_lookup";
    if (/select \* from organizations where id=\$1/i.test(sql)) return "organization";
    if (/select id from stores where id=\$1 and organization_id=\$2 and is_active=true/i.test(sql)) return "store_lookup";
    if (/select tax_mode from business_settings/i.test(sql)) return "tax_settings";
    if (/select invoice_prefix,invoice_next from business_settings where organization_id=\$1 for update/i.test(sql)) return "invoice_number_lookup";
    if (/update business_settings set invoice_next=invoice_next\+1/i.test(sql)) return "invoice_number_update";
    if (/insert into audit_logs\(/i.test(sql)) return "audit";
    if (/select p\.\*,coalesce\(tp\.rate,0\) tax_rate/i.test(sql)) return "active_product";
    if (/select quantity from stock_balances/i.test(sql)) return "stock_balance";
    if (/select negative_stock_allowed from business_settings/i.test(sql)) return "negative_stock_setting";
    if (/insert into invoices\(/i.test(sql)) return "invoice_insert";
    if (/insert into invoice_items/i.test(sql)) return "invoice_item_insert";
    if (/insert into payments/i.test(sql)) return "payment_insert";
    if (/insert into stock_balances/i.test(sql)) return "stock_update";
    if (/insert into stock_movements/i.test(sql)) return "stock_movement";
    return "unexpected:" + sql.trim().replace(/\s+/g, " ").slice(0, 80);
  });
}
test("Retail GST enabled applies configured tax using exclusive pricing", async () => {
  const f = fixture({ gstEnabled: true, taxRate: 18, taxMode: "exclusive", sellingPrice: 100 });
  const result = await executeSaleTransaction(f.client, f.req, f.d, f.helpers);
  // The original /api/sales transaction treats an omitted payment_amount as full payment.
  assert.equal(f.d.payment_amount, undefined);
  assert.equal(f.state.invoiceParams[4], "paid");
  assert.equal(f.state.invoiceParams[9], 100);
  assert.equal(f.state.invoiceParams[10], 18);
  assert.equal(f.state.invoiceParams[11], 118);
  assert.equal(result.invoice.tax_snapshot.gst_enabled, true);
  assert.equal(f.state.paymentParams.length, 1);
  assert.equal(f.state.paymentParams[0][2], "cash");
  assert.equal(f.state.paymentParams[0][3], 118);
  assert.deepEqual(saleQueryOrder(f.state), [
    "idempotency_lookup", "store_lookup", "organization", "tax_settings", "active_product",
    "stock_balance", "invoice_number_lookup", "invoice_insert", "invoice_item_insert",
    "payment_insert", "audit"
  ]);
  assert.equal(f.state.auditCalls.length, 1);
});

test("Retail GST disabled does not add tax even when the product has a tax profile", async () => {
  const f = fixture({ gstEnabled: false, taxRate: 18, taxMode: "exclusive", sellingPrice: 100 });
  await executeSaleTransaction(f.client, f.req, f.d, f.helpers);
  assert.equal(f.state.invoiceParams[10], 0);
  assert.equal(f.state.invoiceParams[11], 100);
  assert.equal(JSON.parse(f.state.invoiceParams[13]).gst_enabled, false);
});

test("Retail inclusive pricing extracts GST from the inclusive unit price", async () => {
  const f = fixture({ gstEnabled: true, taxRate: 18, taxMode: "inclusive", sellingPrice: 118 });
  await executeSaleTransaction(f.client, f.req, f.d, f.helpers);
  assert.equal(f.state.invoiceParams[7], 118);
  // The legacy invoice header stores subtotal-discount (118); its line row stores net taxable (100).
  assert.equal(f.state.invoiceParams[9], 118);
  assert.equal(f.state.itemParams[0][6], 100);
  assert.equal(f.state.invoiceParams[10], 18);
  assert.equal(f.state.invoiceParams[11], 118);
  assert.equal(f.state.itemParams[0][8], 18);
  assert.equal(f.state.itemParams[0][9], 118);
});

test("Retail line and global discounts retain the current allocation and tax calculation", async () => {
  const f = fixture({
    gstEnabled: true, taxRate: 18, taxMode: "exclusive",
    sellingPrice: 100, lineDiscount: 10, discountTotal: 20
  });
  await executeSaleTransaction(f.client, f.req, f.d, f.helpers);
  assert.equal(f.state.invoiceParams[7], 100);
  assert.equal(f.state.invoiceParams[8], 30);
  assert.equal(f.state.invoiceParams[9], 70);
  assert.equal(f.state.invoiceParams[10], 12.6);
  assert.equal(f.state.invoiceParams[11], 82.6);
});

test("Retail sale rejects insufficient tracked stock before creating an invoice", async () => {
  const f = fixture({ stockTracking: true, stock: 1, quantity: 2, negativeStockAllowed: false });
  await assert.rejects(
    executeSaleTransaction(f.client, f.req, f.d, f.helpers),
    error => error.code === "INSUFFICIENT_STOCK" &&
      error.product === "Test product" && error.available === 1 && error.requested === 2
  );
  assert.equal(f.state.invoiceParams, null);
  assert.equal(f.state.itemParams.length, 0);
});

test("Retail idempotency replay returns the original invoice without repeating writes", async () => {
  const oldInvoice = { id: "existing-invoice", invoice_number: "INV-OLD" };
  const f = fixture({ existingInvoice: oldInvoice });
  const result = await executeSaleTransaction(f.client, f.req, f.d, f.helpers);
  assert.deepEqual(result, { invoice: oldInvoice, idempotent: true });
  assert.equal(f.state.invoiceParams, null);
  assert.equal(f.state.queries.length, 1);
  assert.equal(f.state.auditCalls.length, 0);
});

test("Retail partial payment preserves the current invoice balance and payment record", async () => {
  const f = fixture({
    gstEnabled: true, taxRate: 18, taxMode: "exclusive", sellingPrice: 100,
    paymentAmount: 50, paymentMethod: "upi", paymentReference: "UPI-REF-1"
  });
  await executeSaleTransaction(f.client, f.req, f.d, f.helpers);
  assert.equal(f.state.invoiceParams[4], "partially_paid");
  assert.equal(f.state.invoiceParams[11], 118);
  assert.equal(f.state.invoiceParams[12], 50);
  assert.equal(f.state.paymentParams.length, 1);
  assert.equal(f.state.paymentParams[0][2], "upi");
  assert.equal(f.state.paymentParams[0][3], 50);
  assert.equal(f.state.paymentParams[0][5], "UPI-REF-1");
});


test("POST /api/sales remains routed through the extracted Retail sale transaction", async () => {
  const serverSource = await fs.readFile(new URL("../src/server.js", import.meta.url), "utf8");
  const routeStart = serverSource.indexOf('app.post("/api/sales"');
  const routeEnd = serverSource.indexOf('\napp.get("/api/invoices"', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  const route = serverSource.slice(routeStart, routeEnd);
  assert.match(serverSource, /import \{ executeSaleTransaction \} from "\.\/sale\.js";/);
  assert.match(route, /return executeSaleTransaction\(client,req,d,\{storeFor,nextNumber,audit,sbSafe\}\);/);
  assert.doesNotMatch(route, /insert into invoices\(|let subtotal=0,discount=0,taxTotal=0/);
});
