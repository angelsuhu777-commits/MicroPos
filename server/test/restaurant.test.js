import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  assertItemRemovable, buildKotSnapshot, createRestaurantAccessMiddleware,
  createRestaurantService, nextKotNumber, unsentQuantity, validateEditableQuantity
} from "../src/restaurant.js";

const orgId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const tableId = "10000000-0000-4000-8000-000000000003";
const orderId = "10000000-0000-4000-8000-000000000004";
const itemId = "10000000-0000-4000-8000-000000000005";
const productId = "10000000-0000-4000-8000-000000000006";
const req = () => ({ user: { orgId, sub: userId }, ip: "127.0.0.1", get: () => "node-test" });

async function checkAccess(mode, user) {
  let passed = false, failure = null, queryCount = 0;
  const middleware = createRestaurantAccessMiddleware({
    pool: { async query(sql, params) {
      queryCount++;
      assert.match(sql, /select business_mode from organizations/i);
      assert.deepEqual(params, [orgId]);
      return { rowCount: 1, rows: [{ business_mode: mode }] };
    }},
    fail(_res, status, code, message) { failure = { status, code, message }; }
  });
  await middleware({ user }, {}, () => { passed = true; });
  return { passed, failure, queryCount };
}

test("each Tables request checks database mode and rejects Retail including owners", async () => {
  const result = await checkAccess("retail", { orgId, role: "owner", permissions: [] });
  assert.equal(result.queryCount, 1);
  assert.equal(result.passed, false);
  assert.equal(result.failure.status, 403);
  assert.equal(result.failure.code, "RESTAURANT_MODE_REQUIRED");
});

test("Restaurant grants owners automatically and staff only with tables permission", async () => {
  const owner = await checkAccess("restaurant", { orgId, role: "owner", permissions: [] });
  const granted = await checkAccess("restaurant", { orgId, role: "cashier", permissions: ["tables"] });
  const denied = await checkAccess("restaurant", { orgId, role: "cashier", permissions: ["billing"] });
  assert.equal(owner.passed, true);
  assert.equal(granted.passed, true);
  assert.equal(denied.passed, false);
  assert.equal(denied.failure.status, 403);
  assert.equal(denied.failure.code, "FORBIDDEN");
});

test("unsent quantity, editable total and sent-item removal rules are consistent", () => {
  assert.equal(unsentQuantity({ quantity: 6, sent_quantity: 2, cancelled_quantity: 1 }), 4);
  assert.equal(validateEditableQuantity({ quantity: 5, sent_quantity: 2 }, 3), 3);
  assert.throws(() => validateEditableQuantity({ quantity: 5, sent_quantity: 2 }, 1), e => e.code === "SENT_ITEM_QUANTITY_LOCKED");
  assert.doesNotThrow(() => assertItemRemovable({ sent_quantity: 0, cancelled_quantity: 0 }));
  assert.throws(() => assertItemRemovable({ sent_quantity: 1, cancelled_quantity: 0 }), e => e.code === "SENT_ITEM_CANNOT_BE_REMOVED");
});

test("KOT number sequence and JSON snapshot quantities are correct", () => {
  assert.equal(nextKotNumber([]), 1);
  assert.equal(nextKotNumber([{ kot_number: 1 }, { kot_number: 2 }]), 3);
  const snapshot = buildKotSnapshot({
    kotNumber: 2, order: { id: orderId }, table: { table_number: "T1", area: "Main" },
    items: [{ id: itemId, product_id: productId, product_name_snapshot: "Tea", quantity: 3, note: "No sugar" }]
  });
  assert.equal(snapshot.kot_number, "002");
  assert.equal(snapshot.items[0].quantity, 3);
  assert.equal(snapshot.items[0].note, "No sugar");
});

test("cancellation KOT snapshot contains the required cancellation note", () => {
  const snapshot = buildKotSnapshot({
    kotNumber: 2, kotType: "cancellation", order: { id: orderId },
    table: { table_number: "T1", area: "Main" }, reason: "Customer changed order",
    items: [{ id: itemId, product_id: productId, product_name_snapshot: "Tea", quantity: 1, note: "CANCEL: Customer changed order" }]
  });
  assert.equal(snapshot.kot_type, "cancellation");
  assert.equal(snapshot.cancellation_reason, "Customer changed order");
  assert.match(snapshot.items[0].note, /CANCEL: Customer changed order/);
});

test("migration declares the one-active-order partial index, invoice fields, and no payments change", async () => {
  const sql = await fs.readFile(new URL("../migrations/0004_restaurant_tables_orders_kots.sql", import.meta.url), "utf8");
  assert.match(sql, /create unique index if not exists ux_restaurant_orders_active_table/i);
  assert.match(sql, /on restaurant_orders\(organization_id,table_id\)/i);
  assert.match(sql, /where status in \('open','billed'\)/i);
  assert.match(sql, /invoice_id uuid,/i);
  assert.match(sql, /billed_at timestamptz,/i);
  assert.match(sql, /closed_at timestamptz,/i);
  assert.doesNotMatch(sql, /alter table payments|create table if not exists payments/i);
});

test("openTable reuses an existing open order instead of inserting another", async () => {
  const existing = { id: orderId, organization_id: orgId, table_id: tableId, status: "open" };
  const statements = [];
  let released = false;
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_tables/i.test(sql)) return { rowCount: 1, rows: [{ id: tableId, store_id: "store-id", is_active: true }] };
      if (/select \* from restaurant_orders where organization_id=\$1 and table_id=\$2/i.test(sql)) return { rowCount: 1, rows: [existing] };
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  const result = await service.openTable({ orgId, userId, tableId, body: {}, req: req() });
  assert.equal(result.existing, true);
  assert.equal(result.order.id, orderId);
  assert.equal(statements.some(sql => /insert into restaurant_orders/i.test(sql)), false);
  assert.equal(released, true);
});

test("addItem snapshots product name and price at add time", async () => {
  const inserted = { id: itemId, order_id: orderId, product_id: productId, product_name_snapshot: "Tea", unit_price_snapshot: "42.50", quantity: "2", sent_quantity: "0", cancelled_quantity: "0" };
  const client = {
    async query(sql) {
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql)) return { rowCount: 1, rows: [{ id: orderId, status: "open" }] };
      if (/select id,name,selling_price from products/i.test(sql)) return { rowCount: 1, rows: [{ id: productId, name: "Tea", selling_price: "42.50" }] };
      if (/insert into restaurant_order_items/i.test(sql)) return { rowCount: 1, rows: [inserted] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  const result = await service.addItem({ orgId, userId, orderId, body: { product_id: productId, quantity: 2 }, req: req() });
  assert.equal(result.item.product_name_snapshot, "Tea");
  assert.equal(result.item.unit_price_snapshot, "42.50");
});

test("updateItem edits total quantity and removeItem deletes only unsent items", async () => {
  const before = { id: itemId, quantity: "4", sent_quantity: "0", cancelled_quantity: "0", note: null };
  const after = { ...before, quantity: 3, version: 2 };
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql)) return { rowCount: 1, rows: [{ id: orderId, status: "open" }] };
      if (/select \* from restaurant_order_items/i.test(sql)) return { rowCount: 1, rows: [before] };
      if (/update restaurant_order_items/i.test(sql)) return { rowCount: 1, rows: [after] };
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  const updated = await service.updateItem({ orgId, orderId, itemId, body: { quantity: 3 }, req: req() });
  assert.equal(updated.quantity, 3);
  await service.removeItem({ orgId, orderId, itemId, req: req() });
  assert.ok(statements.some(sql => /delete from restaurant_order_items/i.test(sql)));
});

test("sendKot stores only unsent quantity, assigns KOT 002 and replays idempotently", async () => {
  const item = { id: itemId, product_id: productId, product_name_snapshot: "Tea", quantity: 5, sent_quantity: 2, cancelled_quantity: 0, note: null };
  const state = { saved: null, snapshot: null, inserts: 0, sent: 0 };
  const client = {
    async query(sql, params = []) {
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_kots where organization_id=\$1 and idempotency_key/i.test(sql)) return state.saved ? { rowCount: 1, rows: [state.saved] } : { rowCount: 0, rows: [] };
      if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql)) return { rowCount: 1, rows: [{ id: orderId, table_id: tableId, status: "open" }] };
      if (/select table_number,area from restaurant_tables/i.test(sql)) return { rowCount: 1, rows: [{ table_number: "T1", area: "Main" }] };
      if (/select \* from restaurant_order_items/i.test(sql)) return { rowCount: 1, rows: [{ ...item }] };
      if (/select coalesce\(max\(kot_number\),0\)\+1 next_number/i.test(sql)) return { rowCount: 1, rows: [{ next_number: 2 }] };
      if (/update restaurant_order_items set sent_quantity/i.test(sql)) { state.sent += Number(params[3]); return { rowCount: 1, rows: [] }; }
      if (/insert into restaurant_kots/i.test(sql)) { state.inserts++; state.snapshot = JSON.parse(params[4]); state.saved = { id: "kot-2", order_id: orderId, snapshot: state.snapshot, kot_number: params[3] }; return { rowCount: 1, rows: [state.saved] }; }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  const body = { idempotency_key: "second-kot-request-key" };
  const first = await service.sendKot({ orgId, userId, orderId, body, req: req() });
  assert.equal(first.kot.snapshot.kot_number, "002");
  assert.deepEqual(first.kot.snapshot.items.map(line => line.quantity), [3]);
  assert.equal(state.sent, 3);
  const replay = await service.sendKot({ orgId, userId, orderId, body, req: req() });
  assert.equal(replay.idempotent, true);
  assert.equal(state.inserts, 1);
});

test("cancelSentItem creates a numbered cancellation KOT containing the reason", async () => {
  const item = { id: itemId, product_id: productId, product_name_snapshot: "Tea", quantity: 2, sent_quantity: 2, cancelled_quantity: 0, note: null };
  let snapshot = null;
  const client = {
    async query(sql, params = []) {
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_kots where organization_id=\$1 and idempotency_key/i.test(sql)) return { rowCount: 0, rows: [] };
      if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql)) return { rowCount: 1, rows: [{ id: orderId, table_id: tableId, status: "open" }] };
      if (/select table_number,area from restaurant_tables/i.test(sql)) return { rowCount: 1, rows: [{ table_number: "T1", area: "Main" }] };
      if (/select \* from restaurant_order_items/i.test(sql)) return { rowCount: 1, rows: [item] };
      if (/select coalesce\(max\(kot_number\),0\)\+1 next_number/i.test(sql)) return { rowCount: 1, rows: [{ next_number: 2 }] };
      if (/insert into restaurant_kots/i.test(sql)) { snapshot = JSON.parse(params[4]); return { rowCount: 1, rows: [{ id: "cancel-kot", snapshot, kot_number: 2 }] }; }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  await service.cancelSentItem({
    orgId, userId, orderId, itemId,
    body: { reason: "Customer changed order", idempotency_key: "cancellation-request-key" },
    req: req()
  });
  assert.equal(snapshot.kot_number, "002");
  assert.equal(snapshot.kot_type, "cancellation");
  assert.equal(snapshot.cancellation_reason, "Customer changed order");
  assert.match(snapshot.items[0].note, /CANCEL: Customer changed order/);
});
