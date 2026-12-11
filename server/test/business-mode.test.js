import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  ALLOWED_BUSINESS_MODES as SERVER_ALLOWED_BUSINESS_MODES,
  canChangeBusinessMode,
  normalizeBusinessMode,
  validateBusinessModePayload,
  updateOrganizationBusinessMode
} from "../src/business-mode.js";
import {
  BUSINESS_MODE_MODULES,
  getVisibleModules
} from "../../src/business-mode.js";
import {
  RESTAURANT_STAFF_PERMISSIONS,
  validateRestaurantStaffPermissions,
  normalizeRestaurantStaffPermissions
} from "../src/staff-permissions.js";

function readAllowedModes(source, filename) {
  const declaration = source.match(
    /export const ALLOWED_BUSINESS_MODES = Object\.freeze\((\[[\s\S]*?\])\);/
  );
  assert.ok(declaration, `${filename} must declare ALLOWED_BUSINESS_MODES`);
  return JSON.parse(declaration[1]);
}

test("server and frontend allowed business-mode lists match in source files", async () => {
  const serverPath = new URL("../src/business-mode.js", import.meta.url);
  const frontendPath = new URL("../../src/business-mode.js", import.meta.url);
  const [serverSource, frontendSource] = await Promise.all([
    fs.readFile(serverPath, "utf8"),
    fs.readFile(frontendPath, "utf8")
  ]);

  const serverModes = readAllowedModes(serverSource, "server/src/business-mode.js");
  const frontendModes = readAllowedModes(frontendSource, "src/business-mode.js");

  assert.deepEqual(serverModes, ["retail", "restaurant"]);
  assert.deepEqual(frontendModes, serverModes);
  assert.deepEqual(SERVER_ALLOWED_BUSINESS_MODES, serverModes);
});

test("Restaurant staff permissions accept only unique allowlisted modules", () => {
  assert.deepEqual(RESTAURANT_STAFF_PERMISSIONS, [
    "billing","customers","inventory","tables","kitchen","reports"
  ]);
  assert.equal(validateRestaurantStaffPermissions(["billing","tables","kitchen"]), true);
  assert.equal(validateRestaurantStaffPermissions([]), true);
  assert.equal(validateRestaurantStaffPermissions(["unknown"]), false);
  assert.equal(validateRestaurantStaffPermissions(["tables","tables"]), false);
  assert.equal(validateRestaurantStaffPermissions("tables"), false);
  assert.deepEqual(
    normalizeRestaurantStaffPermissions(["reports","tables","invalid","tables"]),
    ["tables","reports"]
  );
});

test("missing and unknown organization modes safely default to retail", () => {
  assert.equal(normalizeBusinessMode(undefined), "retail");
  assert.equal(normalizeBusinessMode(null), "retail");
  assert.equal(normalizeBusinessMode("unknown"), "retail");
  assert.equal(normalizeBusinessMode("restaurant"), "restaurant");
});

test("only an organization owner may change business mode", () => {
  assert.equal(canChangeBusinessMode({ role: "owner" }), true);
  for (const role of ["admin", "manager", "cashier", "inventory", undefined]) {
    assert.equal(canChangeBusinessMode({ role }), false);
  }
});

test("invalid values and cross-organization payloads are rejected", () => {
  assert.equal(validateBusinessModePayload({ business_mode: "retail" }), true);
  assert.equal(validateBusinessModePayload({ business_mode: "restaurant" }), true);
  assert.equal(validateBusinessModePayload({ business_mode: "bakery" }), false);
  assert.equal(validateBusinessModePayload({ business_mode: "Retail" }), false);
  assert.equal(
    validateBusinessModePayload({
      business_mode: "restaurant",
      organization_id: "another-organization"
    }),
    false
  );
});

test("business-mode update locks and updates only the session organization and audits in one transaction", async () => {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (/SELECT business_mode FROM organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "retail" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {
      released = true;
    }
  };
  const pool = {
    async connect() {
      return client;
    }
  };

  const updatedMode = await updateOrganizationBusinessMode({
    pool,
    orgId: "session-organization",
    userId: "session-user",
    businessMode: "restaurant",
    ipAddress: "127.0.0.1",
    userAgent: "business-mode-test"
  });

  assert.equal(updatedMode, "restaurant");
  assert.equal(calls[0].sql, "BEGIN");
  assert.match(calls[1].sql, /FOR UPDATE/);
  assert.deepEqual(calls[1].params, ["session-organization"]);
  assert.deepEqual(calls[2].params, ["session-organization", "restaurant"]);
  assert.match(calls[3].sql, /INSERT INTO audit_logs/);
  assert.deepEqual(calls[3].params.slice(0, 3), [
    "session-organization",
    "session-user",
    "session-organization"
  ]);
  assert.equal(calls.at(-1).sql, "COMMIT");
  assert.equal(released, true);
});

test("Tables and Kitchen are present only in Restaurant; the Retail module list remains unchanged", () => {
  const retailModules = [
    "dashboard", "billing", "products", "inventory", "purchases",
    "customers", "suppliers", "reports", "returns", "settings"
  ];

  assert.deepEqual(BUSINESS_MODE_MODULES.retail, retailModules);
  const restaurantOnlyModules = ["tables", "orders", "kitchen", "menu", "restaurant-reports"];
  assert.deepEqual(BUSINESS_MODE_MODULES.restaurant, [
    ...retailModules,
    ...restaurantOnlyModules
  ]);
  for (const module of restaurantOnlyModules) {
    assert.equal(BUSINESS_MODE_MODULES.retail.includes(module), false, `Retail must not expose ${module}`);
    assert.equal(BUSINESS_MODE_MODULES.restaurant.includes(module), true);
  }
});

test("visible modules preserve the original role permissions and apply the mode filter", () => {
  const modules = [
    { id: "dashboard" },
    { id: "billing" },
    { id: "products" },
    { id: "inventory" },
    { id: "customers" },
    { id: "settings" }
  ];

  const cashierWithoutSettings = getVisibleModules({
    businessMode: "restaurant",
    modules,
    role: "cashier",
    permissions: ["billing", "inventory"]
  });
  assert.deepEqual(
    cashierWithoutSettings.map((module) => module.id),
    ["billing", "inventory"]
  );

  // The original main-branch rule displayed Settings to non-owners when
  // "settings" was explicitly included in their permissions.
  const cashierWithSettings = getVisibleModules({
    businessMode: "restaurant",
    modules,
    role: "cashier",
    permissions: ["billing", "inventory", "settings"]
  });
  assert.deepEqual(
    cashierWithSettings.map((module) => module.id),
    ["billing", "inventory", "settings"]
  );

  const ownerVisible = getVisibleModules({
    businessMode: "retail",
    modules,
    role: "owner",
    permissions: []
  });
  assert.deepEqual(
    ownerVisible.map((module) => module.id),
    modules.map((module) => module.id)
  );
});

test("the initial schema and additive migration both default organizations to Retail", async () => {
  const schemaPath = new URL("../../database/schema.sql", import.meta.url);
  const migrationPath = new URL("../migrations/0003_add_business_mode.sql", import.meta.url);
  const [schema, migration] = await Promise.all([
    fs.readFile(schemaPath, "utf8"),
    fs.readFile(migrationPath, "utf8")
  ]);

  assert.match(schema, /business_mode text not null default 'retail'/i);
  assert.match(schema, /organizations_business_mode_check/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS business_mode TEXT NOT NULL DEFAULT 'retail'/i);
  assert.match(migration, /organizations_business_mode_check/);
});

test("business-mode transaction rolls back and releases the client if auditing fails", async () => {
  const statements = [];
  let released = false;
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/INSERT INTO audit_logs/i.test(sql)) {
        throw new Error("audit unavailable");
      }
      if (/SELECT business_mode FROM organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "retail" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {
      released = true;
    }
  };
  const pool = { async connect() { return client; } };

  await assert.rejects(
    updateOrganizationBusinessMode({
      pool,
      orgId: "session-organization",
      userId: "session-user",
      businessMode: "restaurant"
    }),
    /audit unavailable/
  );

  assert.ok(statements.includes("ROLLBACK"));
  assert.equal(statements.includes("COMMIT"), false);
  assert.equal(released, true);
});


test("restaurant to retail mode switch is rejected while open or billed orders exist", async () => {
  const statements = [];
  let released = false;
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/SELECT business_mode FROM organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select count\(\*\)::int active_count from restaurant_orders/i.test(sql)) {
        return { rowCount: 1, rows: [{ active_count: 2 }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() { released = true; }
  };
  const pool = { async connect() { return client; } };
  await assert.rejects(
    updateOrganizationBusinessMode({
      pool, orgId: "session-organization", userId: "session-user", businessMode: "retail"
    }),
    (error) => error.code === "RESTAURANT_ORDERS_ACTIVE" && /open or billed/.test(error.message)
  );
  assert.ok(statements.some((sql) => /status in \('open','billed'\)/i.test(sql)));
  assert.equal(statements.some((sql) => /UPDATE organizations SET business_mode/i.test(sql)), false);
  assert.ok(statements.includes("ROLLBACK"));
  assert.equal(released, true);
});
