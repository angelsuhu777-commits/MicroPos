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
  normalizeRestaurantStaffPermissions,
  updateRestaurantStaffPermissions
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

test("staff permission update is organization-scoped, locks membership, saves allowlisted permissions and audits", async () => {
  const calls = [];
  let auditArgs;
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      if (/select role,permissions from organization_users/i.test(sql)) {
        return { rowCount: 1, rows: [{ role: "cashier", permissions: ["billing"] }] };
      }
      return { rowCount: 1, rows: [] };
    }
  };
  const result = await updateRestaurantStaffPermissions({
    client,
    orgId: "organization-a",
    targetUserId: "staff-a",
    permissions: ["reports", "tables", "billing"],
    writeAudit: async (before, after) => { auditArgs = { before, after }; }
  });
  assert.deepEqual(result, { permissions: ["billing", "tables", "reports"] });
  assert.match(calls[0].sql, /for update/i);
  assert.deepEqual(calls[0].values, ["organization-a"]);
  assert.match(calls[1].sql, /organization_id=\$1 and user_id=\$2 for update/i);
  assert.deepEqual(calls[1].values, ["organization-a", "staff-a"]);
  assert.match(calls[2].sql, /update organization_users set permissions=\$1::jsonb where organization_id=\$2 and user_id=\$3/i);
  assert.deepEqual(calls[2].values, ['["billing","tables","reports"]', "organization-a", "staff-a"]);
  assert.deepEqual(auditArgs, {
    before: { permissions: ["billing"] },
    after: { permissions: ["billing", "tables", "reports"] }
  });
});

test("staff permission update rejects Retail organizations and owner memberships", async () => {
  for (const scenario of [
    { mode: "retail", role: "cashier", code: "RESTAURANT_MODE_REQUIRED" },
    { mode: "restaurant", role: "owner", code: "OWNER_PERMISSIONS_IMMUTABLE" }
  ]) {
    const client = {
      async query(sql) {
        if (/select business_mode from organizations/i.test(sql)) {
          return { rowCount: 1, rows: [{ business_mode: scenario.mode }] };
        }
        if (/select role,permissions from organization_users/i.test(sql)) {
          return { rowCount: 1, rows: [{ role: scenario.role, permissions: [] }] };
        }
        throw new Error("Unexpected database write for rejected permission change.");
      }
    };
    await assert.rejects(
      updateRestaurantStaffPermissions({
        client, orgId: "organization-a", targetUserId: "member-a", permissions: ["tables"],
        writeAudit: async () => { throw new Error("Audit must not run"); }
      }),
      error => error.code === scenario.code
    );
  }
});

test("staff permission update rejects missing organizations and memberships", async () => {
  const noOrganization = {
    async query() { return { rowCount: 0, rows: [] }; }
  };
  await assert.rejects(
    updateRestaurantStaffPermissions({
      client: noOrganization, orgId: "organization-a", targetUserId: "staff-a",
      permissions: [], writeAudit: async () => {}
    }),
    error => error.code === "ORGANIZATION_NOT_FOUND"
  );
  const noMembership = {
    async query(sql) {
      if (/select business_mode from organizations/i.test(sql)) {
        return { rowCount: 1, rows: [{ business_mode: "restaurant" }] };
      }
      return { rowCount: 0, rows: [] };
    }
  };
  await assert.rejects(
    updateRestaurantStaffPermissions({
      client: noMembership, orgId: "organization-a", targetUserId: "staff-a",
      permissions: [], writeAudit: async () => {}
    }),
    error => error.code === "NOT_FOUND"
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
  const restaurantOnlyModules = ["tables", "orders", "kitchen", "token-display", "reservations", "restaurant-inventory", "menu", "restaurant-reports"];
  assert.deepEqual(BUSINESS_MODE_MODULES.restaurant, [
    ...retailModules,
    ...restaurantOnlyModules
  ]);
  for (const module of restaurantOnlyModules) {
    assert.equal(BUSINESS_MODE_MODULES.retail.includes(module), false, `Retail must not expose ${module}`);
    assert.equal(BUSINESS_MODE_MODULES.restaurant.includes(module), true);
  }
});

test("Restaurant inventory recipes module is hidden from Retail and requires inventory permission", () => {
  const modules = ["restaurant-inventory", "inventory"].map(id => ({ id }));
  const staff = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["inventory"]
  });
  assert.deepEqual(staff.map(module => module.id), ["restaurant-inventory", "inventory"]);
  const billingOnly = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["billing"]
  });
  assert.deepEqual(billingOnly, []);
  const retail = getVisibleModules({
    businessMode: "retail", modules, role: "owner", permissions: []
  });
  assert.deepEqual(retail.map(module => module.id), ["inventory"]);
});

test("Reservations module is Restaurant-only and visible to Tables-permission staff", () => {
  const modules = ["reservations", "tables", "token-display"].map(id => ({ id }));
  const staff = getVisibleModules({
    businessMode: "restaurant", modules, role: "cashier", permissions: ["tables"]
  });
  assert.deepEqual(staff.map(module => module.id), ["reservations", "tables"]);
  const retail = getVisibleModules({
    businessMode: "retail", modules, role: "owner", permissions: []
  });
  assert.deepEqual(retail, []);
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
