import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { discoverMigrations } from "../src/migration-discovery.js";
import { spawnSync } from "node:child_process";

const runner = new URL("../src/migration-runner.js", import.meta.url);
const discoveryModule = new URL("../src/migration-discovery.js", import.meta.url);
const invalidDatabaseEnvironment = {
  ...process.env,
  DATABASE_URL: "postgres://invalid:invalid@127.0.0.1:1/test",
};

function runCommand(command, runnerPath = runner.pathname) {
  return spawnSync(process.execPath, [runnerPath, command], {
    encoding: "utf8",
    env: invalidDatabaseEnvironment,
  });
}

async function createMigrationFixture() {
  const temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "phase4a2-runner-")
  );
  const serverDirectory = path.join(temporaryDirectory, "server");
  const sourceDirectory = path.join(serverDirectory, "src");
  const migrationsDirectory = path.join(serverDirectory, "migrations");

  await fs.mkdir(sourceDirectory, { recursive: true });
  await fs.mkdir(migrationsDirectory);
  await fs.writeFile(
    path.join(serverDirectory, "package.json"),
    JSON.stringify({ type: "module" })
  );
  const fixtureRunner = path.join(sourceDirectory, "migration-runner.js");
  await fs.copyFile(fileURLToPath(runner), fixtureRunner);
  await fs.copyFile(
    fileURLToPath(discoveryModule),
    path.join(sourceDirectory, "migration-discovery.js")
  );

  return {
    runnerPath: fixtureRunner,
    migrationsDirectory,
    cleanup: () => fs.rm(temporaryDirectory, { recursive: true, force: true }),
  };
}

test("up remains blocked before PostgreSQL client construction or database access", () => {
  const result = runCommand("up");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Database execution is disabled in Phase 4A\.2/);
  assert.match(result.stderr, /no PostgreSQL client was created/);
});

test("status is explicitly repository-only and reports the uninspected baseline", async () => {
  const result = runCommand("status");
  const migration = await fs.readFile(
    new URL("../migrations/0001_create_supplier_payments.sql", import.meta.url),
    "utf8"
  );
  const checksum = createHash("sha256").update(migration, "utf8").digest("hex");
  const customerMigration = await fs.readFile(
    new URL("../migrations/0002_create_customer_payments.sql", import.meta.url),
    "utf8"
  );
  const customerChecksum = createHash("sha256").update(customerMigration, "utf8").digest("hex");
  const businessModeMigration = await fs.readFile(
    new URL("../migrations/0003_add_business_mode.sql", import.meta.url),
    "utf8"
  );
  const businessModeChecksum = createHash("sha256").update(businessModeMigration, "utf8").digest("hex");
  const restaurantMigration = await fs.readFile(
    new URL("../migrations/0004_restaurant_tables_orders_kots.sql", import.meta.url),
    "utf8"
  );
  const restaurantChecksum = createHash("sha256").update(restaurantMigration, "utf8").digest("hex");
  const paymentMigration = await fs.readFile(
    new URL("../migrations/0005_restaurant_payment_idempotency.sql", import.meta.url),
    "utf8"
  );
  const paymentChecksum = createHash("sha256").update(paymentMigration, "utf8").digest("hex");
  const kitchenMigration = await fs.readFile(
    new URL("../migrations/0006_restaurant_kitchen_display.sql", import.meta.url),
    "utf8"
  );
  const kitchenChecksum = createHash("sha256").update(kitchenMigration, "utf8").digest("hex");
  const menuOptionsMigration = await fs.readFile(
    new URL("../migrations/0007_restaurant_menu_variants_addons.sql", import.meta.url),
    "utf8"
  );
  const menuOptionsChecksum = createHash("sha256").update(menuOptionsMigration, "utf8").digest("hex");
  const takeawayMigration = await fs.readFile(
    new URL("../migrations/0008_restaurant_takeaway_delivery_orders.sql", import.meta.url),
    "utf8"
  );
  const takeawayChecksum = createHash("sha256").update(takeawayMigration, "utf8").digest("hex");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Migration directory: present/);
  const tableOperationsMigration = await fs.readFile(
    new URL("../migrations/0009_restaurant_table_move_merge.sql", import.meta.url),
    "utf8"
  );
  const tableOperationsChecksum = createHash("sha256").update(tableOperationsMigration, "utf8").digest("hex");
  assert.match(result.stdout, /Discovered repository migration files: 12/);
  assert.ok(result.stdout.includes(`1: 0001_create_supplier_payments.sql ${checksum}`));
  assert.ok(result.stdout.includes(`2: 0002_create_customer_payments.sql ${customerChecksum}`));
  assert.ok(result.stdout.includes(`3: 0003_add_business_mode.sql ${businessModeChecksum}`));
  assert.ok(result.stdout.includes(`4: 0004_restaurant_tables_orders_kots.sql ${restaurantChecksum}`));
  assert.ok(result.stdout.includes(`5: 0005_restaurant_payment_idempotency.sql ${paymentChecksum}`));
  assert.ok(result.stdout.includes(`6: 0006_restaurant_kitchen_display.sql ${kitchenChecksum}`));
  assert.ok(result.stdout.includes(`7: 0007_restaurant_menu_variants_addons.sql ${menuOptionsChecksum}`));
  assert.ok(result.stdout.includes(`8: 0008_restaurant_takeaway_delivery_orders.sql ${takeawayChecksum}`));
  assert.ok(result.stdout.includes(`9: 0009_restaurant_table_move_merge.sql ${tableOperationsChecksum}`));
  const billOptionsMigration = await fs.readFile(
    new URL("../migrations/0010_restaurant_bill_options.sql", import.meta.url),
    "utf8"
  );
  const billOptionsChecksum = createHash("sha256").update(billOptionsMigration, "utf8").digest("hex");
  assert.ok(result.stdout.includes(`10: 0010_restaurant_bill_options.sql ${billOptionsChecksum}`));
  const reservationsMigration = await fs.readFile(
    new URL("../migrations/0011_restaurant_reservations.sql", import.meta.url),
    "utf8"
  );
  const reservationsChecksum = createHash("sha256").update(reservationsMigration, "utf8").digest("hex");
  assert.match(result.stdout, /Discovered repository migration files: 12/);
  assert.ok(result.stdout.includes(`11: 0011_restaurant_reservations.sql ${reservationsChecksum}`));
  const inventoryMigration = await fs.readFile(
    new URL("../migrations/0012_restaurant_inventory_recipes.sql", import.meta.url), "utf8"
  );
  const inventoryChecksum = createHash("sha256").update(inventoryMigration, "utf8").digest("hex");
  assert.ok(result.stdout.includes(`12: 0012_restaurant_inventory_recipes.sql ${inventoryChecksum}`));
  assert.match(result.stdout, /Database state: NOT INSPECTED — baseline UNCLASSIFIED/);
  assert.match(result.stdout, /no PostgreSQL client, connection, migration-history query, or SQL execution/);
  assert.match(result.stdout, /does not imply that the database is fresh or uninitialized/);
  assert.doesNotMatch(result.stdout, /\b\d+ applied\b|\b\d+ pending\b/i);
});

test("plan lists repository candidates only and does not infer pending migrations", () => {
  const result = runCommand("plan");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Candidate migration order \(repository files only; not a database execution plan\)/);
  assert.match(result.stdout, /Discovered repository migration files: 12/);
  assert.match(result.stdout, /1: 0001_create_supplier_payments\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /2: 0002_create_customer_payments\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /3: 0003_add_business_mode\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /4: 0004_restaurant_tables_orders_kots\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /5: 0005_restaurant_payment_idempotency\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /6: 0006_restaurant_kitchen_display\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /7: 0007_restaurant_menu_variants_addons\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /8: 0008_restaurant_takeaway_delivery_orders\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /9: 0009_restaurant_table_move_merge\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /10: 0010_restaurant_bill_options\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /11: 0011_restaurant_reservations\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /12: 0012_restaurant_inventory_recipes\.sql [a-f0-9]{64}/);
  assert.match(result.stdout, /Discovered repository migration files: 12/);
  assert.match(result.stdout, /Database state: NOT INSPECTED — baseline UNCLASSIFIED/);
  assert.doesNotMatch(result.stdout, /\b\d+ pending\b/i);
});

test("read-only runner has no PostgreSQL, executor, history, SQL, or query dependency", async () => {
  const source = await fs.readFile(runner, "utf8");
  assert.doesNotMatch(
    source,
    /(?:from\s+|import\s*\()\s*["'][^"']*(?:migration-executor|migration-history|pg)[^"']*["']/
  );
  assert.doesNotMatch(source, /\.query\s*\(|CREATE\s+TABLE|pg_try_advisory_lock/i);
});


test("plan displays candidate filenames and checksums in repository order", async () => {
  const fixture = await createMigrationFixture();
  const firstSql = "SELECT 1;\n";
  const secondSql = "SELECT 2;\n";
  const firstPath = path.join(fixture.migrationsDirectory, "0001_first_step.sql");
  const secondPath = path.join(fixture.migrationsDirectory, "0002_second_step.sql");

  try {
    await fs.writeFile(secondPath, secondSql);
    await fs.writeFile(firstPath, firstSql);

    const result = runCommand("plan", fixture.runnerPath);
    assert.equal(result.status, 0, result.stderr);
    const firstLine = `1: 0001_first_step.sql ${createHash("sha256").update(firstSql, "utf8").digest("hex")}`;
    const secondLine = `2: 0002_second_step.sql ${createHash("sha256").update(secondSql, "utf8").digest("hex")}`;
    assert.ok(result.stdout.indexOf(firstLine) < result.stdout.indexOf(secondLine));
    assert.match(result.stdout, /NOT INSPECTED — baseline UNCLASSIFIED/);
    assert.doesNotMatch(result.stdout, /\b\d+ pending\b/i);
  } finally {
    await fixture.cleanup();
  }
});

test("business mode, restaurant, payment, kitchen, menu, takeaway, table-operation, bill-option, reservation and inventory recipe migrations are discovered as versions 3 through 12", async () => {
  const migrationsDirectory = fileURLToPath(
    new URL("../migrations/", import.meta.url)
  );
  const migrations = await discoverMigrations(migrationsDirectory);
  const businessModeMigration = migrations.find(
    (migration) => migration.filename === "0003_add_business_mode.sql"
  );

  assert.equal(businessModeMigration?.version, 3);
  const restaurantMigration = migrations.find(
    (migration) => migration.filename === "0004_restaurant_tables_orders_kots.sql"
  );
  assert.equal(restaurantMigration?.version, 4);
  const paymentMigration = migrations.find(
    (migration) => migration.filename === "0005_restaurant_payment_idempotency.sql"
  );
  assert.equal(paymentMigration?.version, 5);
  const kitchenMigration = migrations.find(
    (migration) => migration.filename === "0006_restaurant_kitchen_display.sql"
  );
  assert.equal(kitchenMigration?.version, 6);
  const menuOptionsMigration = migrations.find(
    (migration) => migration.filename === "0007_restaurant_menu_variants_addons.sql"
  );
  assert.equal(menuOptionsMigration?.version, 7);
  const takeawayMigration = migrations.find(
    (migration) => migration.filename === "0008_restaurant_takeaway_delivery_orders.sql"
  );
  assert.equal(takeawayMigration?.version, 8);
  const tableOperationsMigration = migrations.find(
    (migration) => migration.filename === "0009_restaurant_table_move_merge.sql"
  );
  assert.equal(tableOperationsMigration?.version, 9);
  const tableOperationsSql = await fs.readFile(
    new URL("../migrations/0009_restaurant_table_move_merge.sql", import.meta.url),
    "utf8"
  );
  const tableOperationsChecksum = createHash("sha256")
    .update(tableOperationsSql, "utf8")
    .digest("hex");
  assert.equal(tableOperationsMigration?.checksum, tableOperationsChecksum);
  const billOptionsMigration = migrations.find(
    (migration) => migration.filename === "0010_restaurant_bill_options.sql"
  );
  assert.equal(billOptionsMigration?.version, 10);
  const billOptionsSql = await fs.readFile(
    new URL("../migrations/0010_restaurant_bill_options.sql", import.meta.url),
    "utf8"
  );
  const billOptionsChecksum = createHash("sha256").update(billOptionsSql, "utf8").digest("hex");
  assert.equal(billOptionsMigration?.checksum, billOptionsChecksum);
  const reservationsMigration = migrations.find(
    (migration) => migration.filename === "0011_restaurant_reservations.sql"
  );
  assert.equal(reservationsMigration?.version, 11);
  const reservationsSql = await fs.readFile(
    new URL("../migrations/0011_restaurant_reservations.sql", import.meta.url),
    "utf8"
  );
  const reservationsChecksum = createHash("sha256").update(reservationsSql, "utf8").digest("hex");
  assert.equal(reservationsMigration?.checksum, reservationsChecksum);
  const inventoryMigration = migrations.find((migration) => migration.filename === "0012_restaurant_inventory_recipes.sql");
  assert.equal(inventoryMigration?.version, 12);
  const inventorySql = await fs.readFile(new URL("../migrations/0012_restaurant_inventory_recipes.sql", import.meta.url), "utf8");
  const inventoryChecksum = createHash("sha256").update(inventorySql, "utf8").digest("hex");
  assert.equal(inventoryMigration?.checksum, inventoryChecksum);
  assert.deepEqual(
    migrations.map((migration) => migration.version),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  );
  assert.deepEqual(
    migrations.map((migration) => migration.filename),
    [
      "0001_create_supplier_payments.sql",
      "0002_create_customer_payments.sql",
      "0003_add_business_mode.sql",
      "0004_restaurant_tables_orders_kots.sql",
      "0005_restaurant_payment_idempotency.sql",
      "0006_restaurant_kitchen_display.sql",
      "0007_restaurant_menu_variants_addons.sql",
      "0008_restaurant_takeaway_delivery_orders.sql",
      "0009_restaurant_table_move_merge.sql",
      "0010_restaurant_bill_options.sql",
      "0011_restaurant_reservations.sql",
      "0012_restaurant_inventory_recipes.sql",
    ]
  );
});
