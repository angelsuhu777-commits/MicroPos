import test from "node:test";
import assert from "node:assert/strict";
import { executeMigrations } from "../src/migration-executor.js";

function createMockClient({
  appliedRows = [],
  lockAcquired = true,
  failQuery
} = {}) {
  const calls = [];
  let ended = false;
  const client = {
    async connect() {
      calls.push({ sql: "CONNECT" });
    },
    async query(sql, params) {
      calls.push({ sql, params });

      if (failQuery?.(sql, params)) {
        throw new Error(`Query failed: ${sql}`);
      }
      if (sql.includes("pg_try_advisory_lock")) {
        return { rows: [{ acquired: lockAcquired }] };
      }
      if (sql.includes("pg_advisory_unlock")) {
        return { rows: [{ released: true }] };
      }
      if (sql.includes("SELECT version, checksum FROM schema_migrations")) {
        return { rows: appliedRows };
      }

      return { rows: [] };
    },
    async end() {
      ended = true;
    }
  };

  return {
    client,
    calls,
    get ended() {
      return ended;
    }
  };
}

const migration = (version, sql = `SELECT ${version};`) => ({
  version,
  filename: `000${version}_migration.sql`,
  description: `migration ${version}`,
  checksum: `checksum-${version}`,
  sql
});

test("executes pending migrations in transactions while holding the lock", async () => {
  const mock = createMockClient({ appliedRows: [{ version: 1, checksum: "checksum-1" }] });

  const executed = await executeMigrations(
    [migration(1), migration(2), migration(3)],
    { clientFactory: () => mock.client }
  );

  assert.deepEqual(executed, [2, 3]);
  const sql = mock.calls.map((call) => call.sql);
  const lockIndex = sql.findIndex((query) => query.includes("pg_try_advisory_lock"));
  const historyValidationIndex = sql.findIndex((query) =>
    query.includes("SELECT version, checksum FROM schema_migrations")
  );
  const firstBeginIndex = sql.indexOf("BEGIN");
  assert.ok(lockIndex < historyValidationIndex);
  assert.ok(historyValidationIndex < firstBeginIndex);
  assert.equal(sql.filter((query) => query === "BEGIN").length, 2);
  assert.equal(sql.filter((query) => query === "COMMIT").length, 2);
  assert.deepEqual(
    mock.calls.filter((call) => call.sql.includes("INSERT INTO schema_migrations"))
      .map((call) => call.params),
    [
      [2, "migration 2", "checksum-2"],
      [3, "migration 3", "checksum-3"]
    ]
  );
  assert.ok(sql.findIndex((query) => query.includes("pg_advisory_unlock")) > sql.indexOf("COMMIT"));
  assert.equal(mock.ended, true);
});

test("does not execute migrations when another executor holds the lock", async () => {
  const mock = createMockClient({ lockAcquired: false });

  await assert.rejects(
    executeMigrations([migration(1)], { clientFactory: () => mock.client }),
    /holds the advisory lock/
  );

  assert.equal(mock.calls.some((call) => call.sql === "BEGIN"), false);
  assert.equal(mock.calls.some((call) => call.sql.includes("pg_advisory_unlock")), false);
  assert.equal(mock.ended, true);
});

test("rejects applied migration checksum changes and releases the client", async () => {
  const mock = createMockClient({
    appliedRows: [{ version: 1, checksum: "old-checksum" }]
  });

  await assert.rejects(
    executeMigrations([migration(1)], { clientFactory: () => mock.client }),
    /Checksum mismatch/
  );

  assert.equal(mock.calls.some((call) => call.sql === "BEGIN"), false);
  assert.ok(mock.calls.some((call) => call.sql.includes("pg_advisory_unlock")));
  assert.equal(mock.ended, true);
});

test("rejects applied migrations missing from the migration set", async () => {
  const mock = createMockClient({
    appliedRows: [{ version: 3, checksum: "checksum-3" }]
  });

  await assert.rejects(
    executeMigrations([migration(1)], { clientFactory: () => mock.client }),
    /missing from the migration directory/
  );

  assert.ok(mock.calls.some((call) => call.sql.includes("pg_advisory_unlock")));
  assert.equal(mock.ended, true);
});

for (const [failure, expectedQuery] of [
  ["migration SQL", "SELECT 1;"],
  ["history insertion", "INSERT INTO schema_migrations"]
]) {
  test(`rolls back and cleans up after ${failure} failure`, async () => {
    const mock = createMockClient({
      failQuery: (sql) => sql.includes(expectedQuery)
    });

    await assert.rejects(
      executeMigrations([migration(1)], { clientFactory: () => mock.client }),
      /Query failed/
    );

    const sql = mock.calls.map((call) => call.sql);
    assert.ok(sql.includes("ROLLBACK"));
    assert.ok(sql.some((query) => query.includes("pg_advisory_unlock")));
    assert.equal(sql.includes("COMMIT"), false);
    assert.equal(mock.ended, true);
  });
}

test("ends the client even when advisory lock release fails", async () => {
  const mock = createMockClient({
    failQuery: (sql) => sql.includes("pg_advisory_unlock")
  });

  await assert.rejects(
    executeMigrations([], { clientFactory: () => mock.client }),
    /cleanup failed/
  );

  assert.equal(mock.ended, true);
});
