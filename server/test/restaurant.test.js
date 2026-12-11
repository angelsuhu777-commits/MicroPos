import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  assertItemRemovable, buildKotSnapshot, buildTokenDisplayStatus, createRestaurantAccessMiddleware,
  createRestaurantService, deductRestaurantRecipeMaterials, nextKotNumber,
  resolveMenuSelection, unsentQuantity, validateEditableQuantity
} from "../src/restaurant.js";
import { BUSINESS_MODE_MODULES, getVisibleModules } from "../../src/business-mode.js";

const orgId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const tableId = "10000000-0000-4000-8000-000000000003";
const orderId = "10000000-0000-4000-8000-000000000004";
const itemId = "10000000-0000-4000-8000-000000000005";
const productId = "10000000-0000-4000-8000-000000000006";
const req = () => ({ user: { orgId, sub: userId }, ip: "127.0.0.1", get: () => "node-test" });

async function checkAccess(mode, user, requiredPermissions = ["tables"]) {
  let passed = false, failure = null, queryCount = 0;
  const middleware = createRestaurantAccessMiddleware({
    requiredPermissions,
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

test("Restaurant inventory routes require inventory permission", async () => {
  const allowed=await checkAccess("restaurant",{orgId,role:"inventory",permissions:["inventory"]},["inventory"]);
  const denied=await checkAccess("restaurant",{orgId,role:"cashier",permissions:["tables"]},["inventory"]);
  const retail=await checkAccess("retail",{orgId,role:"owner",permissions:[]},["inventory"]);
  assert.equal(allowed.passed,true);
  assert.equal(denied.passed,false);
  assert.equal(denied.failure.code,"FORBIDDEN");
  assert.equal(retail.passed,false);
  assert.equal(retail.failure.code,"RESTAURANT_MODE_REQUIRED");
});

test("migration 0012 adds raw material balances, movements, recipes and idempotency", async () => {
  const migration=await fs.readFile(new URL("../migrations/0012_restaurant_inventory_recipes.sql",import.meta.url),"utf8");
  const schema=await fs.readFile(new URL("../../database/schema.sql",import.meta.url),"utf8");
  for(const table of ["restaurant_raw_materials","restaurant_raw_material_balances","restaurant_raw_material_movements","restaurant_product_recipes","restaurant_product_recipe_items","restaurant_inventory_requests"]){
    assert.match(migration,new RegExp("create table if not exists "+table,"i"));
  }
  assert.match(migration,/quantity_per_product numeric\(19,4\) not null check \(quantity_per_product > 0\)/i);
  assert.match(migration,/movement_type text not null check \(movement_type in \('stock_in','recipe_deduction','adjustment'\)\)/i);
  assert.match(migration,/unique \(organization_id,product_id\)/i);
  assert.match(migration,/unique \(organization_id,idempotency_key\)/i);
  assert.match(migration,/references products\(organization_id,id\)/i);
  assert.match(migration,/references stores\(organization_id,id\)/i);
  assert.ok(schema.includes(migration.trim()));
});

test("restaurant reports are available only in Restaurant mode", () => {
  const restaurant = getVisibleModules({
    businessMode: "restaurant",
    modules: ["reports","restaurant-reports","tables","billing"].map(id=>({id})),
    role: "owner",
    permissions: []
  }).map(module=>module.id);
  const retail = getVisibleModules({
    businessMode: "retail",
    modules: ["reports","restaurant-reports","tables","billing"].map(id=>({id})),
    role: "owner",
    permissions: []
  }).map(module=>module.id);
  assert.ok(restaurant.includes("restaurant-reports"));
  assert.ok(restaurant.includes("reports"));
  const staffReports = getVisibleModules({
    businessMode: "restaurant",
    modules: ["reports","restaurant-reports","tables"].map(id=>({id})),
    role: "cashier",
    permissions: ["reports"]
  }).map(module=>module.id);
  assert.deepEqual(staffReports, ["reports","restaurant-reports"]);
  const staffTablesOnly = getVisibleModules({
    businessMode: "restaurant",
    modules: ["reports","restaurant-reports","tables"].map(id=>({id})),
    role: "cashier",
    permissions: ["tables"]
  }).map(module=>module.id);
  assert.ok(!staffTablesOnly.includes("restaurant-reports"));
  assert.ok(!retail.includes("restaurant-reports"));
  assert.ok(retail.includes("reports"));
});

test("restaurant report access requires the reports permission", async () => {
  let failure = null;
  const middleware = createRestaurantAccessMiddleware({
    requiredPermissions: ["reports"],
    pool: { async query() { return { rowCount: 1, rows: [{ business_mode: "restaurant" }] }; } },
    fail(_res, status, code) { failure = { status, code }; }
  });
  let allowed = false;
  await middleware({ user: { orgId, role: "cashier", permissions: ["tables"] } }, {}, () => { allowed = true; });
  assert.equal(allowed, false);
  assert.deepEqual(failure, { status: 403, code: "FORBIDDEN" });
  failure = null;
  await middleware({ user: { orgId, role: "cashier", permissions: ["reports"] } }, {}, () => { allowed = true; });
  assert.equal(allowed, true);
  assert.equal(failure, null);
});

test("restaurantReports scopes all read-only report queries to organization and selected dates", async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    if (/select count\(\*\)::int order_count/i.test(sql)) return { rowCount: 1, rows: [{ order_count: 2, sales_total: "150.0000", paid_total: "100.0000", average_bill: "75.0000" }] };
    if (/group by o.order_type/i.test(sql)) return { rowCount: 2, rows: [{ order_type: "dine_in", order_count: 1, sales_total: "100.0000" }, { order_type: "takeaway", order_count: 1, sales_total: "50.0000" }] };
    if (/group by p.method/i.test(sql)) return { rowCount: 2, rows: [{ method: "cash", payment_count: 1, amount: "70.0000" }, { method: "upi", payment_count: 1, amount: "30.0000" }] };
    if (/from invoice_items ii/i.test(sql)) return { rowCount: 1, rows: [{ product_id: productId, product_name: "Tea", quantity: "3.0000", sales_total: "75.0000" }] };
    throw new Error("Unexpected report query: " + sql);
  }};
  const result = await createRestaurantService({ pool }).restaurantReports({
    orgId, filters: { from_date: "2026-12-01", to_date: "2026-12-11", order_type: "dine_in" }
  });
  assert.equal(calls.length, 4);
  for (const call of calls) {
    assert.match(call.sql, /o\.organization_id=\$1/);
    assert.match(call.sql, /o\.created_at >= \$2::date/);
    assert.match(call.sql, /o\.created_at < \(\$3::date \+ interval '1 day'\)/);
    assert.deepEqual(call.values, [orgId, "2026-12-01", "2026-12-11", "dine_in"]);
    assert.doesNotMatch(call.sql, /^\s*(insert|update|delete|alter|drop)\b/i);
  }
  assert.equal(result.summary.order_count, 2);
  assert.equal(result.channels.length, 2);
  assert.equal(result.payments.length, 2);
  assert.equal(result.items[0].product_name, "Tea");
  assert.equal(result.from_date, "2026-12-01");
});

test("reservation migration is additive and mirrored exactly in database/schema.sql", async () => {
  const migration = await fs.readFile(
    new URL("../migrations/0011_restaurant_reservations.sql", import.meta.url), "utf8"
  );
  const schema = await fs.readFile(
    new URL("../../database/schema.sql", import.meta.url), "utf8"
  );
  assert.ok(schema.includes(migration.trim()));
  assert.match(migration, /create table if not exists restaurant_reservations/i);
  assert.match(migration, /unique \(organization_id,idempotency_key\)/i);
  assert.match(migration, /foreign key \(organization_id,store_id,table_id\)/i);
  assert.match(migration, /check \(ends_at > starts_at\)/i);
  assert.match(migration, /status in \('confirmed','seated','completed','cancelled','no_show'\)/i);
});

test("reservation access is Restaurant-only and requires Tables permission", async () => {
  const denied = await checkAccess("retail", { orgId, role: "owner", permissions: [] });
  assert.equal(denied.passed, false);
  assert.equal(denied.failure.code, "RESTAURANT_MODE_REQUIRED");
  let failure = null;
  const middleware = createRestaurantAccessMiddleware({
    requiredPermissions: ["tables"],
    pool: { async query() { return { rowCount: 1, rows: [{ business_mode: "restaurant" }] }; } },
    fail(_res, status, code) { failure = { status, code }; }
  });
  let allowed = false;
  await middleware({ user: { orgId, role: "cashier", permissions: ["kitchen"] } }, {}, () => { allowed = true; });
  assert.equal(allowed, false);
  assert.deepEqual(failure, { status: 403, code: "FORBIDDEN" });
  failure = null;
  await middleware({ user: { orgId, role: "cashier", permissions: ["tables"] } }, {}, () => { allowed = true; });
  assert.equal(allowed, true);
  assert.equal(failure, null);
});

test("createReservation validates future time, table capacity, overlap, idempotency and audit", async () => {
  const calls = [];
  const reservation = { id: "reservation-a", status: "confirmed", version: 1 };
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (/select business_mode from organizations/i.test(sql)) return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      if (/select id from stores where organization_id=\$1 and is_active=true/i.test(sql)) return { rowCount: 1, rows: [{ id: "store-a" }] };
      if (/select \(now\(\) at time zone/i.test(sql)) return { rowCount: 1, rows: [{ today: "2026-12-11", current_time: "10:00:00" }] };
      if (/from restaurant_reservations[\s\S]*idempotency_key/i.test(sql)) return { rowCount: 0, rows: [] };
      if (/from restaurant_tables[\s\S]*for update/i.test(sql)) return { rowCount: 1, rows: [{ id: tableId, capacity: 4 }] };
      if (/from restaurant_reservations[\s\S]*starts_at < \$6/i.test(sql)) return { rowCount: 0, rows: [] };
      if (/insert into restaurant_reservations/i.test(sql)) return { rowCount: 1, rows: [reservation] };
      if (/insert into audit_logs/i.test(sql)) return { rowCount: 1, rows: [] };
      throw new Error("Unexpected reservation query: " + sql);
    },
    release() {}
  };
  const result = await createRestaurantService({ pool: { connect: async () => client } }).createReservation({
    orgId, userId, req: req(),
    body: {
      table_id: tableId, customer_name: "Guest", customer_phone: "9876543210",
      reservation_date: "2026-12-11", starts_at: "18:00", ends_at: "19:00",
      party_size: 3, notes: "Window seat", idempotency_key: "reservation-create-01"
    }
  });
  assert.equal(result.reservation.id, "reservation-a");
  assert.equal(result.idempotent, false);
  assert.ok(calls.some(call => /for update/i.test(call.sql) && /restaurant_tables/i.test(call.sql)));
  assert.ok(calls.some(call => /starts_at < \$6::time and ends_at > \$5::time/i.test(call.sql)));
  assert.ok(calls.some(call => /insert into audit_logs/i.test(call.sql)));
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("createReservation rejects past dates, table capacity and overlapping reservations", async () => {
  const makeClient = ({ capacity = 4, overlap = false } = {}) => ({
    async query(sql) {
      if (sql === "BEGIN" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (/select business_mode from organizations/i.test(sql)) return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      if (/select id from stores where organization_id=\$1 and is_active=true/i.test(sql)) return { rowCount: 1, rows: [{ id: "store-a" }] };
      if (/select \(now\(\) at time zone/i.test(sql)) return { rowCount: 1, rows: [{ today: "2026-12-11", current_time: "10:00:00" }] };
      if (/from restaurant_reservations[\s\S]*idempotency_key/i.test(sql)) return { rowCount: 0, rows: [] };
      if (/from restaurant_tables[\s\S]*for update/i.test(sql)) return { rowCount: 1, rows: [{ id: tableId, capacity }] };
      if (/from restaurant_reservations[\s\S]*starts_at < \$6/i.test(sql)) return { rowCount: overlap ? 1 : 0, rows: overlap ? [{ id: "existing" }] : [] };
      throw new Error("Unexpected query: " + sql);
    },
    release() {}
  });
  const makeBody = overrides => ({
    table_id: tableId, customer_name: "Guest", customer_phone: "9876543210",
    reservation_date: "2026-12-11", starts_at: "18:00", ends_at: "19:00",
    party_size: 3, idempotency_key: "reservation-create-02", ...overrides
  });
  await assert.rejects(
    createRestaurantService({ pool: { connect: async () => makeClient() } }).createReservation({
      orgId, userId, req: req(), body: makeBody({ reservation_date: "2026-12-10" })
    }),
    error => error.code === "RESERVATION_IN_PAST"
  );
  await assert.rejects(
    createRestaurantService({ pool: { connect: async () => makeClient({ capacity: 2 }) } }).createReservation({
      orgId, userId, req: req(), body: makeBody({})
    }),
    error => error.code === "TABLE_CAPACITY_EXCEEDED"
  );
  await assert.rejects(
    createRestaurantService({ pool: { connect: async () => makeClient({ overlap: true }) } }).createReservation({
      orgId, userId, req: req(), body: makeBody({})
    }),
    error => error.code === "RESERVATION_CONFLICT"
  );
});

test("reservation status transitions require current version and valid progression", async () => {
  const calls = [];
  const before = { id: "reservation-a", status: "confirmed", version: 2 };
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (/select business_mode from organizations/i.test(sql)) return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      if (/from restaurant_reservations[\s\S]*for update/i.test(sql)) return { rowCount: 1, rows: [before] };
      if (/update restaurant_reservations/i.test(sql)) return { rowCount: 1, rows: [{ ...before, status: "seated", version: 3 }] };
      if (/insert into audit_logs/i.test(sql)) return { rowCount: 1, rows: [] };
      throw new Error("Unexpected status query: " + sql);
    },
    release() {}
  };
  const result = await createRestaurantService({ pool: { connect: async () => client } }).updateReservationStatus({
    orgId, reservationId: "reservation-a", body: { status: "seated", version: 2 }, req: req()
  });
  assert.equal(result.reservation.status, "seated");
  assert.equal(result.reservation.version, 3);
  assert.ok(calls.some(call => /where organization_id=\$1 and id=\$2 and version=\$4 returning/i.test(call.sql)));
  assert.ok(calls.some(call => /insert into audit_logs/i.test(call.sql)));
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("reservation status update rejects stale versions and invalid terminal transitions", async () => {
  const before = { id: "reservation-a", status: "confirmed", version: 3 };
  const client = {
    async query(sql) {
      if (sql === "BEGIN" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (/select business_mode from organizations/i.test(sql)) return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      if (/from restaurant_reservations[\s\S]*for update/i.test(sql)) return { rowCount: 1, rows: [before] };
      throw new Error("No write expected for a rejected status transition.");
    },
    release() {}
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  await assert.rejects(
    service.updateReservationStatus({
      orgId, reservationId: "reservation-a", body: { status: "seated", version: 2 }, req: req()
    }),
    error => error.code === "VERSION_CONFLICT"
  );
  const terminalClient = {
    async query(sql) {
      if (sql === "BEGIN" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (/select business_mode from organizations/i.test(sql)) return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      if (/from restaurant_reservations[\s\S]*for update/i.test(sql)) return { rowCount: 1, rows: [{ ...before, status: "completed" }] };
      throw new Error("No write expected for a terminal reservation.");
    },
    release() {}
  };
  await assert.rejects(
    createRestaurantService({ pool: { connect: async () => terminalClient } }).updateReservationStatus({
      orgId, reservationId: "reservation-a", body: { status: "seated", version: 3 }, req: req()
    }),
    error => error.code === "RESERVATION_STATUS_INVALID"
  );
});

test("reservation listing is organization-scoped and accepts only validated filters", async () => {
  let captured;
  const pool = { async query(sql, values) {
    captured = { sql, values };
    return { rowCount: 1, rows: [{ id: "reservation-a", status: "confirmed" }] };
  }};
  const result = await createRestaurantService({ pool }).listReservations({
    orgId, filters: { reservation_date: "2026-12-11", status: "confirmed" }
  });
  assert.deepEqual(captured.values, [orgId, "2026-12-11", "confirmed"]);
  assert.match(captured.sql, /r\.organization_id=\$1/);
  assert.match(captured.sql, /r\.reservation_date=\$2::date/);
  assert.match(captured.sql, /r\.status=\$3/);
  assert.equal(result.items[0].id, "reservation-a");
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
  assert.equal(snapshot.items[0].variant, null);
  assert.deepEqual(snapshot.items[0].addons, []);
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
  const inserted = { id: itemId, order_id: orderId, product_id: productId, product_name_snapshot: "Tea", unit_price_snapshot: "42.5000", quantity: "2", sent_quantity: "0", cancelled_quantity: "0" };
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
  assert.equal(result.item.unit_price_snapshot, "42.5000");
});


test("menu selection adds add-on prices to the chosen variant with exact decimal arithmetic", () => {
  const variant = { id: "10000000-0000-4000-8000-000000000011", name: "Full", price: "80.0000" };
  const group = { id: "10000000-0000-4000-8000-000000000012", name: "Extras", min_selections: 1, max_selections: 2 };
  const addon = { id: "10000000-0000-4000-8000-000000000013", addon_group_id: group.id, group_name: "Extras", name: "Extra cheese", price: "12.5000" };
  const selected = resolveMenuSelection({
    product: { selling_price: "50.0000" },
    variants: [variant], addonGroups: [group], addons: [addon],
    variantId: variant.id, addonIds: [addon.id]
  });
  assert.equal(selected.unitPrice, "92.5000");
  assert.equal(selected.variantSnapshot.name, "Full");
  assert.equal(selected.addonsSnapshot[0].name, "Extra cheese");
  assert.throws(() => resolveMenuSelection({
    product: { selling_price: "50.0000" }, variants: [variant], addonGroups: [group],
    addons: [], variantId: null, addonIds: []
  }), error => error.code === "VARIANT_REQUIRED");
  assert.throws(() => resolveMenuSelection({
    product: { selling_price: "50.0000" }, addonGroups: [group],
    addons: [], addonIds: []
  }), error => error.code === "ADDON_SELECTION_INVALID");
});

test("addItem stores variant and add-on snapshots as a separately priced order line", async () => {
  const variantId = "10000000-0000-4000-8000-000000000014";
  const groupId = "10000000-0000-4000-8000-000000000015";
  const addonId = "10000000-0000-4000-8000-000000000016";
  const calls = [];
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_order_items where organization_id=\$1 and idempotency_key=\$2/i.test(sql)) {
        return { rowCount: 0, rows: [] };
      }
      if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql)) {
        return { rowCount: 1, rows: [{ id: orderId, status: "open" }] };
      }
      if (/select id,name,selling_price from products/i.test(sql)) {
        return { rowCount: 1, rows: [{ id: productId, name: "Tea", selling_price: "50.0000" }] };
      }
      if (/select id from restaurant_product_option_sets/i.test(sql)) {
        return { rowCount: 1, rows: [{ id: "option-set-id" }] };
      }
      if (/from restaurant_product_variants/i.test(sql)) {
        return { rowCount: 1, rows: [{ id: variantId, name: "Full", price: "80.0000" }] };
      }
      if (/from restaurant_product_addon_groups/i.test(sql)) {
        return { rowCount: 1, rows: [{ id: groupId, name: "Extras", min_selections: 1, max_selections: 1 }] };
      }
      if (/from restaurant_product_addons a/i.test(sql)) {
        return { rowCount: 1, rows: [{
          id: addonId, addon_group_id: groupId, group_name: "Extras",
          name: "Extra cheese", price: "12.5000"
        }] };
      }
      if (/insert into restaurant_order_items/i.test(sql)) {
        return { rowCount: 1, rows: [{
          id: itemId, order_id: orderId, product_id: productId,
          unit_price_snapshot: params[4], variant_id: params[7],
          variant_snapshot: JSON.parse(params[8]), addons_snapshot: JSON.parse(params[9])
        }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const service = createRestaurantService({ pool: { connect: async () => client } });
  const result = await service.addItem({
    orgId, userId, orderId,
    body: { product_id: productId, quantity: 1, variant_id: variantId, addon_ids: [addonId], idempotency_key: "variant-order-key-1" },
    req: req()
  });
  assert.equal(result.item.unit_price_snapshot, "92.5000");
  assert.equal(result.item.variant_id, variantId);
  assert.equal(result.item.variant_snapshot.name, "Full");
  assert.equal(result.item.addons_snapshot[0].name, "Extra cheese");
  assert.ok(calls.some(call => /update restaurant_orders set version=version\+1/i.test(call.sql)));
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


const invoiceId = "10000000-0000-4000-8000-000000000007";

function billingQueryOrder(state) {
  return state.queries.map(({ sql }) => {
    const query = sql.trim();
    if (query === "BEGIN") return "begin";
    if (query === "COMMIT") return "commit";
    if (query === "ROLLBACK") return "rollback";
    if (/select business_mode from organizations where id=\$1 for update/i.test(query)) return "organization_lock";
    if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(query)) return "order_lock";
    if (/select \* from restaurant_order_items where organization_id=\$1 and order_id=\$2 order by created_at,id for update/i.test(query)) return "order_items_lock";
    if (/select id from invoices where organization_id=\$1 and idempotency_key=\$2 for update/i.test(query)) return "bill_idempotency_check";
    if (/from restaurant_product_recipe_items ri/i.test(query)) return "recipe_lookup";
    if (/select \* from invoices where organization_id=\$1 and id=\$2 for update/i.test(query)) return "invoice_lock";
    if (/select \* from invoices where organization_id=\$1 and id=\$2/i.test(query)) return "invoice_by_id";
    if (/select currency_code from organizations where id=\$1/i.test(query)) return "organization_currency";
    if (/update invoices\s+set restaurant_discount_type=\$3/i.test(query)) return "invoice_restaurant_discount";
    if (/select \* from payments where organization_id=\$1 and idempotency_key=\$2 for update/i.test(query)) return "payment_idempotency_check";
    if (/select greatest\(0::numeric, i\.grand_total/i.test(query)) return "replay_balance";
    if (/select i\.grand_total - greatest\(i\.paid_total/i.test(query)) return "outstanding_balance";
    if (/insert into payments\(/i.test(query)) return "payment_insert";
    if (/update invoices set paid_total=/i.test(query)) return "invoice_update";
    if (/update restaurant_orders set invoice_id=/i.test(query)) return "order_billed";
    if (/update restaurant_orders set status='closed'/i.test(query)) return "order_closed";
    if (/update restaurant_orders set version=/i.test(query)) return "order_version";
    if (/insert into audit_logs\(/i.test(query)) return "audit";
    if (/select id,product_id,quantity,unit_price\s+from invoice_items/i.test(query)) return "invoice_line_match";
    if (/select id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total from invoice_items/i.test(query)) return "invoice_items";
    return "unexpected:" + query.replace(/\s+/g, " ").slice(0, 90);
  });
}

function billingFixture(options = {}) {
  const state = {
    order: {
      id: orderId, organization_id: orgId, store_id: "store-id",
      table_id: tableId, customer_id: null, status: "open",
      invoice_id: null, version: 3, ...(options.order || {})
    },
    items: options.items || [],
    invoice: options.invoice || null,
    outstanding: options.outstanding ?? "100.0000",
    effectivePaid: options.effectivePaid ?? "0.0000",
    payments: [],
    paymentInserts: [],
    orderUpdates: [],
    invoiceUpdates: [],
    queries: [],
    invoiceLines: options.invoiceLines || (options.items || []).map((item, index) => {
      const quantity = Number(item.quantity) - Number(item.cancelled_quantity || 0);
      if (quantity <= 0) return null;
      return {
        id: `invoice-item-${index + 1}`,
        product_id: item.product_id,
        description: item.product_name_snapshot,
        quantity: quantity.toFixed(4),
        unit_price: item.unit_price_snapshot
      };
    }).filter(Boolean),
    descriptionUpdates: []
  };

  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (/select business_mode from organizations where id=\$1 for update/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql)) {
        return { rowCount: 1, rows: [{ ...state.order }] };
      }
      if (/select \* from restaurant_order_items where organization_id=\$1 and order_id=\$2 order by created_at,id for update/i.test(sql)) {
        return { rowCount: state.items.length, rows: state.items.map(item => ({ ...item })) };
      }
      if (/select id from invoices where organization_id=\$1 and idempotency_key=\$2 for update/i.test(sql)) {
        return { rowCount: 0, rows: [] };
      }
      if (/from restaurant_product_recipe_items ri/i.test(sql)) {
        return { rowCount: 0, rows: [] };
      }
      if (/select currency_code from organizations where id=\$1/i.test(sql)) {
        return { rowCount: 1, rows: [{ currency_code: "INR" }] };
      }
      if (/select \* from invoices where organization_id=\$1 and id=\$2/i.test(sql)) {
        return state.invoice ? { rowCount: 1, rows: [{ ...state.invoice }] } : { rowCount: 0, rows: [] };
      }
      if (/select id,product_id,quantity,unit_price\s+from invoice_items/i.test(sql)) {
        return { rowCount: state.invoiceLines.length, rows: state.invoiceLines.map(line => ({ ...line })) };
      }
      if (/update invoices\s+set restaurant_discount_type=\$3/i.test(sql)) {
        state.invoice = { ...state.invoice, restaurant_discount_type: params[2], restaurant_discount_value: params[3], restaurant_discount_reason: params[4] };
        return { rowCount: 1, rows: [] };
      }
      if (/update invoice_items set description=\$2 where id=\$1/i.test(sql)) {
        state.descriptionUpdates.push({ id: params[0], description: params[1] });
        const line = state.invoiceLines.find(item => item.id === params[0]);
        if (line) line.description = params[1];
        return { rowCount: 1, rows: [] };
      }
      if (/select id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total from invoice_items/i.test(sql)) {
        return {
          rowCount: state.invoiceLines.length,
          rows: state.invoiceLines.map(line => ({
            ...line, discount_amount: "0.0000", taxable_amount: "0.0000",
            tax_rate: "0.0000", tax_amount: "0.0000", line_total: "0.0000"
          }))
        };
      }
      if (/select \* from payments where organization_id=\$1 and idempotency_key=\$2 for update/i.test(sql)) {
        const previous = state.payments.find(payment => payment.idempotency_key === params[1]);
        return previous ? { rowCount: 1, rows: [{ ...previous }] } : { rowCount: 0, rows: [] };
      }
      if (/select greatest\(0::numeric, i\.grand_total/i.test(sql)) {
        return { rowCount: 1, rows: [{ outstanding: state.outstanding }] };
      }
      if (/select i\.grand_total - greatest\(i\.paid_total/i.test(sql)) {
        return { rowCount: 1, rows: [{ outstanding: state.outstanding, effective_paid: state.effectivePaid }] };
      }
      if (/insert into payments\(organization_id,invoice_id,method,amount,currency_code,status,reference,created_by,idempotency_key\)/i.test(sql)) {
        const payment = {
          id: "payment-" + (state.paymentInserts.length + 1),
          organization_id: params[0], invoice_id: params[1], method: params[2],
          amount: params[3], currency_code: params[4], status: "paid",
          reference: params[5], created_by: params[6], idempotency_key: params[7]
        };
        state.paymentInserts.push(payment);
        state.payments.push(payment);
        const units = (Number(state.outstanding) - Number(params[3])).toFixed(4);
        state.outstanding = units;
        state.effectivePaid = (Number(state.effectivePaid) + Number(params[3])).toFixed(4);
        return { rowCount: 1, rows: [payment] };
      }
      if (/update invoices set paid_total=\$3::numeric,status=\$4/i.test(sql)) {
        state.invoice = { ...state.invoice, paid_total: params[2], status: params[3] };
        state.invoiceUpdates.push({ sql, params });
        return { rowCount: 1, rows: [{ ...state.invoice }] };
      }
      if (/update restaurant_orders set invoice_id=\$3/i.test(sql)) {
        state.order = {
          ...state.order,
          invoice_id: params[2],
          status: /status='closed'/i.test(sql) ? "closed" : "billed",
          billed_at: new Date(),
          closed_at: /status='closed'/i.test(sql) ? new Date() : undefined,
          version: Number(params[3]) + 1
        };
        state.orderUpdates.push({ sql, params });
        return { rowCount: 1, rows: [{ ...state.order }] };
      }
      if (/update restaurant_orders set status='closed'/i.test(sql)) {
        state.order = { ...state.order, status: "closed", closed_at: new Date(), version: Number(params[2]) + 1 };
        state.orderUpdates.push({ sql, params });
        return { rowCount: 1, rows: [{ ...state.order }] };
      }
      if (/update restaurant_orders set version=version\+1,updated_at=now\(\) where organization_id=\$1 and id=\$2 and version=\$3/i.test(sql)) {
        state.order = { ...state.order, status: "billed", version: Number(params[2]) + 1 };
        state.orderUpdates.push({ sql, params });
        return { rowCount: 1, rows: [{ ...state.order }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  return { state, client, pool: { connect: async () => client } };
}

test("Restaurant inventory material creation and stock-in are organization-scoped, audited and idempotent", async () => {
  const calls=[];
  const material={id:"material-a",name:"Rice",unit_code:"kg",low_stock_threshold:"2.0000",version:1,is_active:true};
  let quantity=0;
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return {rowCount:0,rows:[]};
      if(/select business_mode from organizations/i.test(sql))return {rowCount:1,rows:[{business_mode:"restaurant"}]};
      if(/from restaurant_inventory_requests/i.test(sql))return {rowCount:0,rows:[]};
      if(/insert into restaurant_raw_materials/i.test(sql))return {rowCount:1,rows:[material]};
      if(/select id from stores/i.test(sql))return {rowCount:1,rows:[{id:"store-a"}]};
      if(/select id from restaurant_raw_materials[\s\S]*lower\(trim\(name\)\)/i.test(sql))return {rowCount:0,rows:[]};
      if(/insert into restaurant_raw_material_balances/i.test(sql)&&/on conflict/i.test(sql)){
        quantity=sql.includes("values($1,$2,$3,0)")?0:Number(params[3]);
        return {rowCount:1,rows:[]};
      }
      if(/insert into restaurant_raw_material_balances/i.test(sql))return {rowCount:1,rows:[]};
      if(/insert into restaurant_inventory_requests/i.test(sql))return {rowCount:1,rows:[]};
      if(/from restaurant_raw_materials where organization_id=\$1 and id=\$2/i.test(sql))return {rowCount:1,rows:[material]};
      if(/select quantity from restaurant_raw_material_balances/i.test(sql))return {rowCount:1,rows:[{quantity:String(quantity)}]};
      if(/insert into restaurant_raw_material_balances/i.test(sql)) {quantity=Number(params[3]);return {rowCount:1,rows:[]};}
      if(/insert into restaurant_raw_material_movements/i.test(sql))return {rowCount:1,rows:[{id:"movement-a",quantity:params[3]}]};
      if(/insert into audit_logs/i.test(sql))return {rowCount:1,rows:[]};
      throw new Error("Unexpected SQL: "+sql);
    },release(){}
  };
  const service=createRestaurantService({pool:{connect:async()=>client}});
  const created=await service.createRawMaterial({orgId,userId,body:{
    name:"Rice",unit_code:"kg",low_stock_threshold:2,idempotency_key:"material-create-1"
  },req:req()});
  assert.equal(created.material.id,"material-a");
  const stock=await service.stockInRawMaterial({orgId,userId,materialId:"material-a",body:{
    quantity:10,reason:"Supplier delivery",idempotency_key:"material-stock-in-1"
  },req:req()});
  assert.equal(stock.quantity,10);
  assert.ok(calls.some(call=>/insert into restaurant_raw_material_movements/.test(call.sql)));
  assert.ok(calls.some(call=>/insert into audit_logs/.test(call.sql)));
  assert.equal(calls.at(-1).sql,"COMMIT");
});

test("Restaurant recipe save validates active organization materials and uses optimistic versioning", async () => {
  const calls=[];
  const recipeId="10000000-0000-4000-8000-000000000011";
  const materialId="10000000-0000-4000-8000-000000000012";
  let recipeVersion=0;
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return {rowCount:0,rows:[]};
      if(/select business_mode from organizations/i.test(sql))return {rowCount:1,rows:[{business_mode:"restaurant"}]};
      if(/from restaurant_inventory_requests/i.test(sql))return {rowCount:0,rows:[]};
      if(/from products where organization_id=\$1 and id=\$2/i.test(sql))return {rowCount:1,rows:[{id:productId}]};
      if(/from restaurant_product_recipes where organization_id=\$1 and product_id=\$2 for update/i.test(sql))return recipeVersion?{rowCount:1,rows:[{id:recipeId,version:recipeVersion}]}:{rowCount:0,rows:[]};
      if(/from restaurant_raw_materials/.test(sql))return {rowCount:1,rows:[{id:materialId}]};
      if(/insert into restaurant_product_recipes/.test(sql))return {rowCount:1,rows:[{id:recipeId}]};
      if(/insert into restaurant_product_recipe_items/.test(sql))return {rowCount:1,rows:[]};
      if(/insert into restaurant_inventory_requests/.test(sql))return {rowCount:1,rows:[]};
      if(/insert into audit_logs/.test(sql))return {rowCount:1,rows:[]};
      throw new Error("Unexpected SQL: "+sql);
    },release(){}
  };
  const service=createRestaurantService({pool:{connect:async()=>client}});
  const result=await service.saveProductRecipe({orgId,userId,productId,body:{
    version:0,idempotency_key:"recipe-save-0001",
    items:[{raw_material_id:materialId,quantity_per_product:0.25}]
  },req:req()});
  assert.equal(result.recipe.version,1);
  assert.equal(result.recipe.items[0].quantity_per_product,0.25);
  assert.ok(calls.some(call=>/for update/.test(call.sql)));
  assert.ok(calls.some(call=>/insert into audit_logs/.test(call.sql)));
});

test("Restaurant recipe deductions aggregate per product, lock balances and record stock movements", async () => {
  const materialId="10000000-0000-4000-8000-000000000013";
  const materialRow={raw_material_id:materialId,material_name:"Rice",unit_code:"kg",quantity_per_product:"0.2500",product_id:productId};
  const calls=[];
  let quantity=2;
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(/from restaurant_product_recipe_items ri/.test(sql))return {rowCount:1,rows:[materialRow]};
      if(/from restaurant_raw_material_balances/.test(sql))return {rowCount:1,rows:[{raw_material_id:materialId,quantity:String(quantity)}]};
      if(/insert into restaurant_raw_material_balances/.test(sql)){quantity=Number(params[3]);return {rowCount:1,rows:[]};}
      if(/insert into restaurant_raw_material_movements/.test(sql))return {rowCount:1,rows:[{id:"movement-recipe"}]};
      if(/insert into audit_logs/.test(sql))return {rowCount:1,rows:[]};
      throw new Error("Unexpected SQL: "+sql);
    }
  };
  const result=await deductRestaurantRecipeMaterials(client,{
    orgId,storeId:"store-a",billableItems:[
      {product_id:productId,quantity:2},{product_id:productId,quantity:1}
    ],invoiceId,userId,req:req()
  });
  assert.equal(result[0].quantity,0.75);
  assert.equal(quantity,1.25);
  assert.ok(calls.some(call=>/order by b\.raw_material_id for update/i.test(call.sql)));
  assert.ok(calls.some(call=>/movement_type,quantity[\s\S]*'recipe_deduction'/i.test(call.sql)));
  assert.equal(calls.filter(call=>/insert into audit_logs/.test(call.sql)).length,1);
});

test("Restaurant recipe deductions reject insufficient raw material before any stock write", async () => {
  const materialId="10000000-0000-4000-8000-000000000013";
  const calls=[];
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(/from restaurant_product_recipe_items ri/.test(sql))return {rowCount:1,rows:[{
        raw_material_id:materialId,material_name:"Rice",unit_code:"kg",
        quantity_per_product:"0.2500",product_id:productId
      }]};
      if(/from restaurant_raw_material_balances/.test(sql))return {rowCount:1,rows:[{raw_material_id:materialId,quantity:"0.4000"}]};
      throw new Error("Unexpected SQL: "+sql);
    }
  };
  await assert.rejects(
    deductRestaurantRecipeMaterials(client,{
      orgId,storeId:"store-a",billableItems:[{product_id:productId,quantity:2}],
      invoiceId,userId,req:req()
    }),
    error=>error.code==="INSUFFICIENT_RAW_MATERIAL"&&error.details.available===0.4
  );
  assert.equal(calls.some(call=>/insert into restaurant_raw_material_balances|insert into restaurant_raw_material_movements|insert into audit_logs/.test(call.sql)),false);
});

test("billOrder rejects unsent quantities and tells the caller to send KOT first", async () => {
  const { state, pool } = billingFixture({
    items: [{
      id: itemId, product_id: productId, product_name_snapshot: "Tea",
      quantity: 3, sent_quantity: 2, cancelled_quantity: 0, unit_price_snapshot: "25.0000"
    }]
  });
  let saleCalls = 0;
  const service = createRestaurantService({ pool, executeSale: async () => { saleCalls++; }, saleHelpers: {} });
  await assert.rejects(
    service.billOrder({
      orgId, orderId, body: { version: 3, idempotency_key: "restaurant-bill-unsent-1" }, req: req()
    }),
    error => error.code === "UNSENT_ITEMS_REMAIN" && /Send KOT first/.test(error.message)
  );
  assert.equal(saleCalls, 0);
  assert.equal(state.order.status, "open");
  assert.equal(state.orderUpdates.length, 0);
});

test("billOrder reuses the shared sale transaction with snapshot prices and cancelled quantities removed", async () => {
  const { state, client, pool } = billingFixture({
    items: [{
      id: itemId, product_id: productId, product_name_snapshot: "Tea",
      quantity: 4, sent_quantity: 4, cancelled_quantity: 1, unit_price_snapshot: "25.0000"
    }]
  });
  const calls = [];
  const invoice = {
    id: invoiceId, invoice_number: "INV-000010", status: "issued",
    currency_code: "INR", subtotal: "75.0000", discount_total: "0.0000",
    tax_total: "0.0000", grand_total: "75.0000", paid_total: "0.0000",
    tax_snapshot: { gst_enabled: false, tax_mode: "exclusive" }
  };
  const service = createRestaurantService({
    pool,
    executeSale: async (tx, request, payload, helpers) => {
      calls.push({ tx, request, payload, helpers });
      state.invoice = invoice;
      return { invoice, idempotent: false };
    },
    saleHelpers: { expected: "helper-bag" }
  });
  const result = await service.billOrder({
    orgId, orderId, body: { version: 3, idempotency_key: "restaurant-bill-snapshot-2" }, req: req()
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tx, client);
  assert.equal(calls[0].payload.store_id, "store-id");
  assert.equal(calls[0].payload.customer_id, null);
  assert.equal(calls[0].payload.payment_amount, 0);
  assert.deepEqual(calls[0].payload.items, [{
    product_id: productId, quantity: 3, unit_price: 25, discount_amount: 0
  }]);
  assert.equal(result.invoice.id, invoiceId);
  assert.equal(result.order.status, "billed");
  assert.equal(state.order.invoice_id, invoiceId);
  assert.ok(state.order.billed_at);
  assert.deepEqual(billingQueryOrder(state), [
    "begin", "organization_lock", "order_lock", "order_items_lock",
    "bill_idempotency_check", "organization_currency", "recipe_lookup", "invoice_restaurant_discount", "invoice_line_match",
    "order_billed", "audit", "invoice_items", "commit"
  ]);
});

test("billOrder applies percentage discount and persists its reason without changing the shared sale path", async () => {
  const { state, client, pool } = billingFixture({
    items: [{
      id: itemId, product_id: productId, product_name_snapshot: "Tea",
      quantity: 4, sent_quantity: 4, cancelled_quantity: 1, unit_price_snapshot: "25.0000"
    }]
  });
  const invoice = {
    id: invoiceId, invoice_number: "INV-DISCOUNT", idempotency_key: "restaurant-percent-discount", status: "issued",
    currency_code: "INR", subtotal: "75.0000", discount_total: "18.7500",
    tax_total: "0.0000", grand_total: "56.2500", paid_total: "0.0000",
    tax_snapshot: { gst_enabled: false, tax_mode: "exclusive" }
  };
  let salePayload;
  const result = await createRestaurantService({
    pool,
    executeSale: async (tx, request, payload) => {
      assert.equal(tx, client);
      salePayload = payload;
      state.invoice = invoice;
      return { invoice, idempotent: false };
    },
    saleHelpers: {}
  }).billOrder({
    orgId, orderId,
    body: {
      version: 3, discount_type: "percent", discount_value: 25,
      discount_reason: "Lunch promotion", idempotency_key: "restaurant-percent-discount"
    },
    req: req()
  });
  assert.equal(salePayload.discount_total, "18.7500");
  assert.equal(state.invoice.restaurant_discount_type, "percent");
  assert.equal(state.invoice.restaurant_discount_value, "25.0000");
  assert.equal(state.invoice.restaurant_discount_reason, "Lunch promotion");
  assert.equal(result.order.status, "billed");
});

test("billOrder rejects a fixed discount greater than the item subtotal before creating an invoice", async () => {
  const { state, pool } = billingFixture({
    items: [{
      id: itemId, product_id: productId, product_name_snapshot: "Tea",
      quantity: 3, sent_quantity: 3, cancelled_quantity: 0, unit_price_snapshot: "25.0000"
    }]
  });
  let saleCalls = 0;
  await assert.rejects(
    createRestaurantService({ pool, executeSale: async () => { saleCalls++; }, saleHelpers: {} })
      .billOrder({
        orgId, orderId,
        body: { version: 3, discount_type: "fixed", discount_value: 75.01, idempotency_key: "restaurant-discount-too-large" },
        req: req()
      }),
    error => error.code === "DISCOUNT_EXCEEDS_SUBTOTAL"
  );
  assert.equal(saleCalls, 0);
  assert.equal(state.order.status, "open");
});

test("orderInvoice returns payment breakdown grouped by method", async () => {
  const invoice = { id: invoiceId, restaurant_discount_reason: "Lunch promotion" };
  const pool = {
    async query(sql) {
      if (/join invoices/i.test(sql)) return { rowCount: 1, rows: [invoice] };
      if (/from invoice_items/i.test(sql)) return { rowCount: 0, rows: [] };
      if (/from payments/i.test(sql)) return { rowCount: 3, rows: [
        { method: "cash", amount: "20.0000" },
        { method: "upi", amount: "30.0000" },
        { method: "cash", amount: "5.0000" }
      ] };
      throw new Error("Unexpected invoice query: " + sql);
    }
  };
  const result = await createRestaurantService({ pool }).orderInvoice({ orgId, orderId });
  assert.equal(result.invoice.restaurant_discount_reason, "Lunch promotion");
  assert.deepEqual(result.payment_breakdown, [
    { method: "cash", amount: "25.0000", count: 2 },
    { method: "upi", amount: "30.0000", count: 1 }
  ]);
});

test("billOrder matches invoice financial lines as a multiset and labels identical lines deterministically", async () => {
  const cases = [
    {
      name: "one plain item",
      items: [{
        id: "item-plain", product_id: productId, product_name_snapshot: "Tea",
        quantity: 1, sent_quantity: 1, cancelled_quantity: 0, unit_price_snapshot: "25.0000"
      }],
      invoiceLines: [{
        id: "line-plain", product_id: productId, quantity: "1.0000", unit_price: "25.0000",
        description: "Tea"
      }],
      expectedDescriptions: []
    },
    {
      name: "same product with different variant prices",
      items: [
        {
          id: "item-half", product_id: productId, product_name_snapshot: "Tea",
          variant_snapshot: { name: "Half" }, quantity: 1, sent_quantity: 1,
          cancelled_quantity: 0, unit_price_snapshot: "20.0000"
        },
        {
          id: "item-full", product_id: productId, product_name_snapshot: "Tea",
          variant_snapshot: { name: "Full" }, quantity: 1, sent_quantity: 1,
          cancelled_quantity: 0, unit_price_snapshot: "40.0000"
        }
      ],
      invoiceLines: [
        { id: "line-full", product_id: productId, quantity: "1.0000", unit_price: "40.0000", description: "Tea" },
        { id: "line-half", product_id: productId, quantity: "1.0000", unit_price: "20.0000", description: "Tea" }
      ],
      expectedDescriptions: [
        { id: "line-full", description: "Tea — Full" },
        { id: "line-half", description: "Tea — Half" }
      ]
    },
    {
      name: "same product with identical financial values",
      items: [
        {
          id: "item-a", product_id: productId, product_name_snapshot: "Tea",
          variant_snapshot: { name: "Regular" }, quantity: 1, sent_quantity: 1,
          cancelled_quantity: 0, unit_price_snapshot: "25.0000"
        },
        {
          id: "item-b", product_id: productId, product_name_snapshot: "Tea",
          variant_snapshot: { name: "Large" }, quantity: 1, sent_quantity: 1,
          cancelled_quantity: 0, unit_price_snapshot: "25.0000"
        }
      ],
      invoiceLines: [
        { id: "line-b", product_id: productId, quantity: "1.0000", unit_price: "25.0000", description: "Tea" },
        { id: "line-a", product_id: productId, quantity: "1.0000", unit_price: "25.0000", description: "Tea" }
      ],
      expectedDescriptions: [
        { id: "line-a", description: "Tea — Regular" },
        { id: "line-b", description: "Tea — Large" }
      ]
    }
  ];

  for (const scenario of cases) {
    const { state, pool } = billingFixture({
      items: scenario.items,
      invoiceLines: scenario.invoiceLines
    });
    const invoice = {
      id: invoiceId, invoice_number: "INV-MULTISET", status: "issued",
      currency_code: "INR", subtotal: scenario.items.reduce((sum, item) =>
        sum + (Number(item.quantity) - Number(item.cancelled_quantity)) * Number(item.unit_price_snapshot), 0
      ).toFixed(4), discount_total: "0.0000",
      tax_total: "0.0000", grand_total: scenario.items.reduce((sum, item) =>
        sum + (Number(item.quantity) - Number(item.cancelled_quantity)) * Number(item.unit_price_snapshot), 0
      ).toFixed(4), paid_total: "0.0000",
      tax_snapshot: { gst_enabled: false, tax_mode: "exclusive" }
    };
    const service = createRestaurantService({
      pool,
      executeSale: async () => { state.invoice = invoice; return { invoice, idempotent: false }; },
      saleHelpers: {}
    });
    const result = await service.billOrder({
      orgId, orderId, body: { version: 3, idempotency_key: "bill-multiset-" + scenario.name.replace(/\\s+/g, "-") }, req: req()
    });
    assert.equal(result.invoice.id, invoiceId, scenario.name);
    assert.equal(result.order.status, "billed", scenario.name);
    assert.deepEqual(
      state.descriptionUpdates.sort((a, b) => a.id.localeCompare(b.id)),
      scenario.expectedDescriptions,
      scenario.name
    );
  }
});

test("billOrder propagates stock shortage from the shared sale transaction without billing the order", async () => {
  const { state, pool } = billingFixture({
    items: [{
      id: itemId, product_id: productId, product_name_snapshot: "Tea",
      quantity: 2, sent_quantity: 2, cancelled_quantity: 0, unit_price_snapshot: "25.0000"
    }]
  });
  const service = createRestaurantService({
    pool,
    executeSale: async () => {
      throw Object.assign(new Error("Insufficient stock"), {
        code: "INSUFFICIENT_STOCK", product: "Tea", available: 1, requested: 2
      });
    },
    saleHelpers: {}
  });
  await assert.rejects(
    service.billOrder({
      orgId, orderId, body: { version: 3, idempotency_key: "restaurant-bill-stock-3" }, req: req()
    }),
    error => error.code === "INSUFFICIENT_STOCK"
  );
  assert.equal(state.order.status, "open");
  assert.equal(state.orderUpdates.length, 0);
});

test("billOrder rejects already-billed orders and stale optimistic versions", async () => {
  const billed = billingFixture({
    order: { status: "billed", invoice_id: invoiceId, version: 4 }
  });
  const invoice = { id: invoiceId, idempotency_key: "other-bill-key", invoice_number: "INV-1" };
  billed.state.invoice = invoice;
  await assert.rejects(
    createRestaurantService({ pool: billed.pool, executeSale: async () => ({}), saleHelpers: {} })
      .billOrder({ orgId, orderId, body: { version: 4, idempotency_key: "new-bill-key" }, req: req() }),
    error => error.code === "ORDER_ALREADY_BILLED"
  );
  const stale = billingFixture({ order: { version: 4 } });
  await assert.rejects(
    createRestaurantService({ pool: stale.pool, executeSale: async () => ({}), saleHelpers: {} })
      .billOrder({ orgId, orderId, body: { version: 3, idempotency_key: "stale-bill-key" }, req: req() }),
    error => error.code === "VERSION_CONFLICT"
  );
});

test("billOrder idempotent retry returns the linked invoice without a second sale", async () => {
  const invoice = { id: invoiceId, idempotency_key: "bill-replay-key", invoice_number: "INV-000010" };
  const { pool } = billingFixture({ order: { status: "billed", invoice_id: invoiceId, version: 4 }, invoice });
  let saleCalls = 0;
  const service = createRestaurantService({
    pool,
    executeSale: async () => { saleCalls++; throw new Error("must not execute another sale"); },
    saleHelpers: {}
  });
  const result = await service.billOrder({
    orgId, orderId, body: { version: 3, idempotency_key: "bill-replay-key" }, req: req()
  });
  assert.equal(result.idempotent, true);
  assert.equal(result.invoice.id, invoiceId);
  assert.equal(saleCalls, 0);
});

test("partial then full payment keeps the table billed until the final payment", async () => {
  const invoice = {
    id: invoiceId, organization_id: orgId, status: "issued", currency_code: "INR",
    grand_total: "100.0000", paid_total: "0.0000"
  };
  const { state, pool } = billingFixture({
    order: { status: "billed", invoice_id: invoiceId, version: 1 },
    invoice, outstanding: "100.0000", effectivePaid: "0.0000"
  });
  const service = createRestaurantService({ pool });
  const partial = await service.recordOrderPayment({
    orgId, orderId,
    body: { version: 1, amount: "40.0000", method: "cash", idempotency_key: "payment-partial-40" },
    req: req()
  });
  assert.equal(partial.balance, "60.0000");
  assert.equal(partial.order.status, "billed");
  assert.equal(partial.invoice.status, "partially_paid");
  assert.equal(state.order.closed_at, undefined);
  assert.equal(state.order.version, 2);
  const final = await service.recordOrderPayment({
    orgId, orderId,
    body: { version: 2, amount: "60.0000", method: "upi", idempotency_key: "payment-final-60" },
    req: req()
  });
  assert.equal(final.balance, "0.0000");
  assert.equal(final.invoice.status, "paid");
  assert.equal(final.order.status, "closed");
  assert.ok(final.order.closed_at);
  assert.ok(state.orderUpdates.some(entry => /status='closed'/.test(entry.sql)));
  assert.deepEqual(billingQueryOrder(state), [
    "begin", "organization_lock", "order_lock", "invoice_lock",
    "payment_idempotency_check", "outstanding_balance", "payment_insert",
    "invoice_update", "order_version", "audit", "audit", "commit",
    "begin", "organization_lock", "order_lock", "invoice_lock",
    "payment_idempotency_check", "outstanding_balance", "payment_insert",
    "invoice_update", "order_closed", "audit", "audit", "commit"
  ]);
});

test("duplicate payment retry with the same idempotency key does not insert twice", async () => {
  const invoice = {
    id: invoiceId, organization_id: orgId, status: "partially_paid", currency_code: "INR",
    grand_total: "100.0000", paid_total: "25.0000"
  };
  const { state, pool } = billingFixture({
    order: { status: "billed", invoice_id: invoiceId, version: 2 },
    invoice, outstanding: "75.0000", effectivePaid: "25.0000"
  });
  const service = createRestaurantService({ pool });
  const body = {
    version: 2, amount: "25.0000", method: "upi", reference: "TX-25",
    idempotency_key: "payment-replay-key"
  };
  const first = await service.recordOrderPayment({ orgId, orderId, body, req: req() });
  const replay = await service.recordOrderPayment({ orgId, orderId, body, req: req() });
  assert.equal(first.idempotent, false);
  assert.equal(replay.idempotent, true);
  assert.equal(state.paymentInserts.length, 1);
  assert.equal(replay.payment.id, first.payment.id);
});

test("payment rejects overpayment before inserting a payment", async () => {
  const invoice = {
    id: invoiceId, organization_id: orgId, status: "partially_paid", currency_code: "INR",
    grand_total: "100.0000", paid_total: "60.0000"
  };
  const { state, pool } = billingFixture({
    order: { status: "billed", invoice_id: invoiceId, version: 3 },
    invoice, outstanding: "40.0000", effectivePaid: "60.0000"
  });
  const service = createRestaurantService({ pool });
  await assert.rejects(
    service.recordOrderPayment({
      orgId, orderId,
      body: { version: 3, amount: "40.0001", method: "card", idempotency_key: "payment-overpay" },
      req: req()
    }),
    error => error.code === "OVERPAYMENT" && /outstanding balance/.test(error.message)
  );
  assert.equal(state.paymentInserts.length, 0);
  assert.equal(state.order.status, "billed");
});

test("restaurant migration 0005 adds an org-scoped partial payment idempotency index", async () => {
  const sql = await fs.readFile(new URL("../migrations/0005_restaurant_payment_idempotency.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table payments add column if not exists idempotency_key text/i);
  assert.match(sql, /create unique index if not exists ux_payments_org_idempotency/i);
  assert.match(sql, /on payments\(organization_id,idempotency_key\)/i);
  assert.match(sql, /where idempotency_key is not null/i);
});


test("a zero-total invoice is immediately closed and frees the table", async () => {
  const { state, pool } = billingFixture({
    items: [{
      id: itemId, product_id: productId, product_name_snapshot: "Complimentary item",
      quantity: 1, sent_quantity: 1, cancelled_quantity: 0, unit_price_snapshot: "0.0000"
    }]
  });
  const invoice = {
    id: invoiceId, invoice_number: "INV-ZERO", status: "paid",
    currency_code: "INR", subtotal: "0.0000", discount_total: "0.0000",
    tax_total: "0.0000", grand_total: "0.0000", paid_total: "0.0000",
    tax_snapshot: { gst_enabled: false, tax_mode: "exclusive" }
  };
  const result = await createRestaurantService({
    pool,
    executeSale: async () => { state.invoice = invoice; return { invoice, idempotent: false }; },
    saleHelpers: {},
    ensureSaleSchema: async () => {}
  }).billOrder({
    orgId, orderId, body: { version: 3, idempotency_key: "zero-total-bill-key" }, req: req()
  });
  assert.equal(result.invoice.status, "paid");
  assert.equal(result.order.status, "closed");
  assert.ok(result.order.closed_at);
});


test("Kitchen module is restaurant-only and Retail module list remains unchanged", () => {
  assert.deepEqual(BUSINESS_MODE_MODULES.retail, [
    "dashboard", "billing", "products", "inventory", "purchases",
    "customers", "suppliers", "reports", "returns", "settings"
  ]);
  assert.equal(BUSINESS_MODE_MODULES.retail.includes("kitchen"), false);
  assert.equal(BUSINESS_MODE_MODULES.restaurant.includes("kitchen"), true);
  assert.equal(BUSINESS_MODE_MODULES.retail.includes("menu"), false);
  assert.equal(BUSINESS_MODE_MODULES.restaurant.includes("menu"), true);
  const modules = BUSINESS_MODE_MODULES.restaurant.map((id) => ({ id }));
  const kitchenStaff = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["kitchen"]
  });
  const tablesStaff = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["tables"]
  });
  const retailKitchenStaff = getVisibleModules({
    businessMode: "retail", modules, role: "cashier", permissions: ["kitchen"]
  });
  assert.deepEqual(kitchenStaff.map((module) => module.id), ["kitchen", "token-display"]);
  assert.deepEqual(tablesStaff.map((module) => module.id), ["tables", "kitchen", "reservations"]);
  assert.deepEqual(retailKitchenStaff, []);
});

test("Kitchen permission admits KDS staff but not Tables routes; owners bypass both grants", async () => {
  const kitchenOnly = await checkAccess("restaurant",
    { orgId, role: "cashier", permissions: ["kitchen"] }, ["tables", "kitchen"]);
  const kitchenOnlyOnTablesRoute = await checkAccess("restaurant",
    { orgId, role: "cashier", permissions: ["kitchen"] }, ["tables"]);
  const tablesOnlyOnKitchenRoute = await checkAccess("restaurant",
    { orgId, role: "cashier", permissions: ["tables"] }, ["tables", "kitchen"]);
  const owner = await checkAccess("restaurant",
    { orgId, role: "owner", permissions: [] }, ["tables", "kitchen"]);
  const retailOwner = await checkAccess("retail",
    { orgId, role: "owner", permissions: [] }, ["tables", "kitchen"]);
  assert.equal(kitchenOnly.passed, true);
  assert.equal(kitchenOnlyOnTablesRoute.passed, false);
  assert.equal(tablesOnlyOnKitchenRoute.passed, true);
  assert.equal(owner.passed, true);
  assert.equal(retailOwner.passed, false);
  assert.equal(retailOwner.failure.code, "RESTAURANT_MODE_REQUIRED");
});

function kitchenFixture({ status = "new", kotType = "items" } = {}) {
  const state = {
    kot: {
      id: "10000000-0000-4000-8000-000000000007",
      organization_id: orgId, order_id: orderId, table_id: tableId,
      kot_number: 2, kot_type: kotType, status, version: 1,
      snapshot: { items: [{ name: "Tea", quantity: 2 }] },
      created_at: new Date("2026-12-10T08:00:00.000Z"),
      preparing_at: null, ready_at: null, served_at: null
    },
    queries: [], updates: 0, audits: 0
  };
  const client = {
    async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (/select business_mode from organizations where id=\$1 for update/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select k\.\*[\s\S]*from restaurant_kots k[\s\S]*for update of k/i.test(sql)) {
        return { rowCount: 1, rows: [{ ...state.kot }] };
      }
      if (/update restaurant_kots[\s\S]*set status=\$3/i.test(sql)) {
        state.updates++;
        const next = params[2];
        state.kot = {
          ...state.kot,
          status: next,
          preparing_at: next === "preparing" ? (state.kot.preparing_at || new Date()) : state.kot.preparing_at,
          ready_at: next === "ready" ? (state.kot.ready_at || new Date()) : state.kot.ready_at,
          served_at: next === "served" ? (state.kot.served_at || new Date()) : state.kot.served_at,
          version: state.kot.version + 1
        };
        return { rowCount: 1, rows: [{ ...state.kot }] };
      }
      if (/insert into audit_logs/i.test(sql)) {
        state.audits++;
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const pool = {
    connect: async () => client,
    async query(sql, params = []) {
      state.queries.push({ sql, params });
      if (/from restaurant_kots k[\s\S]*where k\.organization_id=\$1/i.test(sql)) {
        return { rowCount: 1, rows: [{
          ...state.kot, kind: state.kot.kot_type, table_number: "T1",
          area: "Main", items: state.kot.snapshot.items
        }] };
      }
      return { rowCount: 0, rows: [] };
    }
  };
  return { state, pool };
}

test("Kitchen KOT list returns active-store tickets oldest-first and includes cancellation kind", async () => {
  const { state, pool } = kitchenFixture({ status: "new", kotType: "cancellation" });
  const result = await createRestaurantService({ pool }).listKitchenKots(orgId);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].table_number, "T1");
  assert.equal(result.items[0].kind, "cancellation");
  assert.deepEqual(result.items[0].items, [{ name: "Tea", quantity: 2 }]);
  assert.match(state.queries[0].sql, /s\.is_active=true/);
  assert.match(state.queries[0].sql, /k\.status in \('new','preparing','ready'\)/);
  assert.match(state.queries[0].sql, /order by k\.created_at asc,k\.kot_number asc/i);
});

test("Kitchen KOT status moves New to Preparing to Ready to Served and sets timestamps", async () => {
  const { state, pool } = kitchenFixture();
  const service = createRestaurantService({ pool });
  const preparing = await service.updateKotStatus({ orgId, kotId: state.kot.id, status: "preparing", req: req() });
  assert.equal(preparing.kot.status, "preparing");
  assert.ok(preparing.kot.preparing_at);
  const ready = await service.updateKotStatus({ orgId, kotId: state.kot.id, status: "ready", req: req() });
  assert.equal(ready.kot.status, "ready");
  assert.ok(ready.kot.ready_at);
  const served = await service.updateKotStatus({ orgId, kotId: state.kot.id, status: "served", req: req() });
  assert.equal(served.kot.status, "served");
  assert.ok(served.kot.served_at);
  assert.equal(state.updates, 3);
  assert.equal(state.audits, 3);
  assert.ok(state.queries.some(query => query.sql === "BEGIN"));
});

test("Kitchen invalid transition returns a conflict and does not update the KOT", async () => {
  const { state, pool } = kitchenFixture({ status: "new" });
  await assert.rejects(
    createRestaurantService({ pool }).updateKotStatus({
      orgId, kotId: state.kot.id, status: "ready", req: req()
    }),
    error => error.code === "KOT_STATUS_TRANSITION_INVALID"
  );
  assert.equal(state.updates, 0);
  assert.ok(state.queries.some(query => query.sql === "ROLLBACK"));
});

test("Kitchen repeating the current status is idempotent", async () => {
  const { state, pool } = kitchenFixture({ status: "preparing" });
  const result = await createRestaurantService({ pool }).updateKotStatus({
    orgId, kotId: state.kot.id, status: "preparing", req: req()
  });
  assert.equal(result.idempotent, true);
  assert.equal(result.kot.status, "preparing");
  assert.equal(state.updates, 0);
});

test("Cancellation KOTs remain visible and can be served to dismiss them", async () => {
  const { state, pool } = kitchenFixture({ status: "ready", kotType: "cancellation" });
  const service = createRestaurantService({ pool });
  const listed = await service.listKitchenKots(orgId);
  assert.equal(listed.items[0].kind, "cancellation");
  const served = await service.updateKotStatus({
    orgId, kotId: state.kot.id, status: "served", req: req()
  });
  assert.equal(served.kot.kot_type, "cancellation");
  assert.equal(served.kot.status, "served");
  assert.ok(served.kot.served_at);
});

test("migration 0006 adds KOT status lifecycle and mirrors the database schema", async () => {
  const migration = await fs.readFile(new URL("../migrations/0006_restaurant_kitchen_display.sql", import.meta.url), "utf8");
  const schema = await fs.readFile(new URL("../../database/schema.sql", import.meta.url), "utf8");
  assert.match(migration, /add column if not exists status text not null default 'new'/i);
  assert.match(migration, /restaurant_kots_status_check/);
  assert.match(migration, /check \(status in \('new', 'preparing', 'ready', 'served'\)\)/i);
  assert.match(migration, /add column if not exists preparing_at timestamptz/i);
  assert.match(migration, /add column if not exists ready_at timestamptz/i);
  assert.match(migration, /add column if not exists served_at timestamptz/i);
  assert.ok(schema.includes(migration.trim()));
});

test("migration 0007 adds menu option structures and mirrors database/schema.sql", async () => {
  const migration = await fs.readFile(new URL("../migrations/0007_restaurant_menu_variants_addons.sql", import.meta.url), "utf8");
  const schema = await fs.readFile(new URL("../../database/schema.sql", import.meta.url), "utf8");
  assert.match(migration, /create table if not exists restaurant_product_option_sets/i);
  assert.match(migration, /create table if not exists restaurant_product_variants/i);
  assert.match(migration, /create table if not exists restaurant_product_addon_groups/i);
  assert.match(migration, /create table if not exists restaurant_product_addons/i);
  assert.match(migration, /create table if not exists restaurant_product_option_requests/i);
  assert.match(migration, /add column if not exists variant_snapshot jsonb/i);
  assert.match(migration, /add column if not exists addons_snapshot jsonb/i);
  assert.ok(schema.includes(migration.trim()));
});

test("migration 0008 permits tokenized no-table orders and mirrors database schema", async () => {
  const migration = await fs.readFile(new URL("../migrations/0008_restaurant_takeaway_delivery_orders.sql", import.meta.url), "utf8");
  const schema = await fs.readFile(new URL("../../database/schema.sql", import.meta.url), "utf8");
  assert.match(migration, /alter column table_id drop not null/i);
  assert.match(migration, /restaurant_daily_tokens/);
  assert.match(migration, /ux_restaurant_orders_store_daily_token/);
  assert.ok(schema.includes(migration.trim()));
});

test("Restaurant navigation exposes service orders without changing Retail modules", () => {
  assert.ok(BUSINESS_MODE_MODULES.restaurant.includes("orders"));
  assert.ok(!BUSINESS_MODE_MODULES.retail.includes("orders"));
});

test("takeaway and delivery token allocation is transactional and idempotent", async () => {
  const calls=[];
  const order={id:orderId,order_type:"takeaway",customer_name:"Asha",customer_phone:"9000000000",token_number:7,status:"open"};
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return {rowCount:0,rows:[]};
      if(/select business_mode from organizations where id=\$1 for update/i.test(sql))return {rowCount:1,rows:[{business_mode:"restaurant"}]};
      if(/select \* from restaurant_orders where organization_id=\$1 and idempotency_key=\$2/i.test(sql))return {rowCount:0,rows:[]};
      if(/select id from stores/i.test(sql))return {rowCount:1,rows:[{id:"store-1"}]};
      if(/insert into restaurant_daily_tokens/i.test(sql))return {rowCount:1,rows:[{last_token:7}]};
      if(/select \(now\(\) at time zone/i.test(sql))return {rowCount:1,rows:[{token_date:"2026-12-11"}]};
      if(/insert into restaurant_orders/i.test(sql))return {rowCount:1,rows:[order]};
      if(/insert into audit_logs/i.test(sql))return {rowCount:1,rows:[]};
      throw new Error("Unexpected SQL: "+sql);
    },
    release(){}
  };
  const result=await createRestaurantService({pool:{connect:async()=>client}}).createServiceOrder({
    orgId,userId,body:{order_type:"takeaway",customer_name:"Asha",customer_phone:"9000000000",idempotency_key:"takeaway-0007"},req:req()
  });
  assert.equal(result.order.token_number,7);
  assert.ok(calls.some(call=>/restaurant_daily_tokens/.test(call.sql)));
  assert.ok(calls.some(call=>/for update/.test(call.sql)));
  assert.ok(calls.some(call=>/insert into audit_logs/.test(call.sql)));
  assert.equal(calls.at(-1).sql,"COMMIT");
});

test("token display maps KOT and order states to customer-facing progress", () => {
  assert.equal(buildTokenDisplayStatus({ orderStatus: "open", kotStatuses: [] }), "received");
  assert.equal(buildTokenDisplayStatus({ orderStatus: "open", kotStatuses: ["new"] }), "received");
  assert.equal(buildTokenDisplayStatus({ orderStatus: "open", kotStatuses: ["new", "preparing"] }), "preparing");
  assert.equal(buildTokenDisplayStatus({ orderStatus: "open", kotStatuses: ["preparing", "ready"] }), "ready");
  assert.equal(buildTokenDisplayStatus({ orderStatus: "open", kotStatuses: ["served"] }), "completed");
  assert.equal(buildTokenDisplayStatus({ orderStatus: "closed", kotStatuses: ["ready"] }), "completed");
});

test("token display lists today's active-store service tokens without customer details", async () => {
  let captured;
  const pool = {
    async query(sql, params) {
      captured = { sql, params };
      return { rowCount: 2, rows: [
        { id: "order-a", token_date: "2026-12-11", token_number: 4, order_type: "takeaway", order_status: "open", created_at: "2026-12-11T09:00:00Z", kot_statuses: ["preparing"] },
        { id: "order-b", token_date: "2026-12-11", token_number: 5, order_type: "delivery", order_status: "open", created_at: "2026-12-11T09:05:00Z", kot_statuses: ["ready"] }
      ] };
    }
  };
  const result = await createRestaurantService({ pool }).listTokenDisplay(orgId);
  assert.deepEqual(captured.params, [orgId]);
  assert.match(captured.sql, /o\.organization_id=\$1/);
  assert.match(captured.sql, /o\.token_date=/);
  assert.match(captured.sql, /o\.order_type in \('takeaway','delivery'\)/);
  assert.match(captured.sql, /o\.status<>'cancelled'/);
  assert.match(captured.sql, /s\.is_active=true/);
  assert.match(captured.sql, /order by o\.token_number asc/);
  assert.deepEqual(result.items.map(item => [item.token_number, item.order_type, item.status]), [
    [4, "takeaway", "preparing"], [5, "delivery", "ready"]
  ]);
  assert.equal(Object.hasOwn(result.items[0], "customer_name"), false);
  assert.equal(Object.hasOwn(result.items[0], "customer_phone"), false);
});

test("token display is visible only in Restaurant mode to Kitchen-permission staff", () => {
  const modules = [
    { id: "token-display" },
    { id: "kitchen" },
    { id: "tables" }
  ];
  const kitchenStaff = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["kitchen"]
  });
  const tablesOnly = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["tables"]
  });
  const retail = getVisibleModules({
    businessMode: "retail", modules, role: "owner", permissions: []
  });
  assert.deepEqual(kitchenStaff.map(item => item.id), ["token-display", "kitchen"]);
  assert.deepEqual(tablesOnly.map(item => item.id), ["kitchen", "tables"]);
  assert.deepEqual(retail, []);
});

test("service order list is organization scoped and uses parameterized filters", async () => {
  let captured;
  const pool={async query(sql,params){captured={sql,params};return {rowCount:0,rows:[]};}};
  await createRestaurantService({pool}).listOrders({orgId,filters:{status:"open",order_type:"delivery",search:"Asha"}});
  assert.match(captured.sql,/o.organization_id=\$1/);
  assert.match(captured.sql,/o.status=\$2/);
  assert.match(captured.sql,/o.order_type=\$3/);
  assert.match(captured.sql,/ilike \$4/);
  assert.deepEqual(captured.params,[orgId,"open","delivery","%Asha%"]);
});


const moveTargetTableId = "10000000-0000-4000-8000-000000000007";
const mergeSourceOrderId = "10000000-0000-4000-8000-000000000008";
const mergeTargetOrderId = "10000000-0000-4000-8000-000000000009";

test("moveOpenOrder checks versions, locks both tables, and preserves KOT rows", async () => {
  const calls=[];
  const sourceTable={id:tableId,store_id:"store-a",version:2,table_number:"T1"};
  const targetTable={id:moveTargetTableId,store_id:"store-a",version:3,table_number:"T2"};
  const sourceOrder={id:orderId,table_id:tableId,order_type:"dine_in",status:"open",version:4};
  const movedOrder={...sourceOrder,table_id:moveTargetTableId,version:5};
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return {rowCount:0,rows:[]};
      if(/select business_mode from organizations/i.test(sql))return {rowCount:1,rows:[{business_mode:"restaurant"}]};
      if(/from restaurant_table_operation_requests/i.test(sql))return {rowCount:0,rows:[]};
      if(/select \* from restaurant_orders where organization_id=\$1 and id=\$2 for update/i.test(sql))return {rowCount:1,rows:[sourceOrder]};
      if(/select \* from restaurant_orders where organization_id=\$1 and id=\$2$/i.test(sql))return {rowCount:1,rows:[sourceOrder]};
      if(/select \* from restaurant_tables/i.test(sql))return {rowCount:2,rows:[sourceTable,targetTable]};
      if(/select id from restaurant_orders/i.test(sql))return {rowCount:0,rows:[]};
      if(/update restaurant_orders/i.test(sql))return {rowCount:1,rows:[movedOrder]};
      if(/update restaurant_tables/i.test(sql))return {rowCount:2,rows:[{...sourceTable,version:3},{...targetTable,version:4}]};
      if(/insert into restaurant_table_operation_requests|insert into audit_logs/i.test(sql))return {rowCount:1,rows:[]};
      throw new Error("Unexpected query: "+sql);
    },
    release(){}
  };
  const service=createRestaurantService({pool:{connect:async()=>client}});
  const result=await service.moveOpenOrder({orgId,orderId,body:{
    target_table_id:moveTargetTableId,order_version:4,source_table_version:2,
    target_table_version:3,idempotency_key:"move-table-0001"
  },req:req()});
  assert.equal(result.order.table_id,moveTargetTableId);
  assert.equal(result.order.version,5);
  assert.ok(calls.some(call=>/order by id for update/i.test(call.sql)));
  assert.ok(calls.some(call=>/insert into audit_logs/i.test(call.sql)));
  assert.equal(calls.some(call=>/update restaurant_kots|delete from restaurant_kots/i.test(call.sql)),false);
  assert.equal(calls.at(-1).sql,"COMMIT");
});

test("mergeOpenOrders transfers items, closes the source, and retains KOT history", async () => {
  const calls=[];
  const sourceTable={id:tableId,store_id:"store-a",version:2,table_number:"T1"};
  const targetTable={id:moveTargetTableId,store_id:"store-a",version:3,table_number:"T2"};
  const source={id:mergeSourceOrderId,table_id:tableId,order_type:"dine_in",status:"open",version:4};
  const target={id:mergeTargetOrderId,table_id:moveTargetTableId,order_type:"dine_in",status:"open",version:6};
  const client={
    async query(sql,params=[]){
      calls.push({sql,params});
      if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return {rowCount:0,rows:[]};
      if(/select business_mode from organizations/i.test(sql))return {rowCount:1,rows:[{business_mode:"restaurant"}]};
      if(/from restaurant_table_operation_requests/i.test(sql))return {rowCount:0,rows:[]};
      if(/select \* from restaurant_orders where organization_id=\$1 and id=any/i.test(sql))return {rowCount:2,rows:[source,target]};
      if(/select \* from restaurant_tables/i.test(sql))return {rowCount:2,rows:[sourceTable,targetTable]};
      if(/update restaurant_order_items/i.test(sql))return {rowCount:2,rows:[{id:itemId,order_id:mergeTargetOrderId}]};
      if(/update restaurant_orders/i.test(sql)&&/status='closed'/i.test(sql))return {rowCount:1,rows:[{...source,status:"closed",version:5}]};
      if(/update restaurant_orders/i.test(sql))return {rowCount:1,rows:[{...target,version:7}]};
      if(/update restaurant_tables/i.test(sql))return {rowCount:2,rows:[{...sourceTable,version:3},{...targetTable,version:4}]};
      if(/insert into restaurant_table_operation_requests|insert into audit_logs/i.test(sql))return {rowCount:1,rows:[]};
      throw new Error("Unexpected query: "+sql);
    },
    release(){}
  };
  const service=createRestaurantService({pool:{connect:async()=>client}});
  const result=await service.mergeOpenOrders({orgId,sourceOrderId:mergeSourceOrderId,body:{
    target_order_id:mergeTargetOrderId,source_order_version:4,target_order_version:6,
    source_table_version:2,target_table_version:3,idempotency_key:"merge-table-0001"
  },req:req()});
  assert.equal(result.source_order.status,"closed");
  assert.equal(result.target_order.version,7);
  assert.equal(result.moved_item_count,2);
  assert.equal(result.kot_history_order_id,mergeSourceOrderId);
  assert.ok(calls.some(call=>/update restaurant_order_items[\s\S]*order_id=\$3/i.test(call.sql)));
  assert.equal(calls.some(call=>/update restaurant_kots|delete from restaurant_kots/i.test(call.sql)),false);
  assert.equal(calls.filter(call=>/insert into audit_logs/i.test(call.sql)).length,4);
  assert.equal(calls.at(-1).sql,"COMMIT");
});

test("moveOpenOrder rejects stale table versions before changing order state", async () => {
  const sourceTable={id:tableId,store_id:"store-a",version:9,table_number:"T1"};
  const targetTable={id:moveTargetTableId,store_id:"store-a",version:3,table_number:"T2"};
  const sourceOrder={id:orderId,table_id:tableId,order_type:"dine_in",status:"open",version:4};
  const client={
    async query(sql){
      if(sql==="BEGIN"||sql==="ROLLBACK")return {rowCount:0,rows:[]};
      if(/select business_mode from organizations/i.test(sql))return {rowCount:1,rows:[{business_mode:"restaurant"}]};
      if(/from restaurant_table_operation_requests/i.test(sql))return {rowCount:0,rows:[]};
      if(/select \* from restaurant_orders where organization_id=\$1 and id=\$2$/i.test(sql))return {rowCount:1,rows:[sourceOrder]};
      if(/select \* from restaurant_tables/i.test(sql))return {rowCount:2,rows:[sourceTable,targetTable]};
      throw new Error("Unexpected query: "+sql);
    },
    release(){}
  };
  const service=createRestaurantService({pool:{connect:async()=>client}});
  await assert.rejects(service.moveOpenOrder({orgId,orderId,body:{
    target_table_id:moveTargetTableId,order_version:4,source_table_version:2,
    target_table_version:3,idempotency_key:"move-stale-0001"
  },req:req()}),error=>error.code==="VERSION_CONFLICT");
});
