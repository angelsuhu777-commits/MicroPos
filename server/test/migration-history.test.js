import test from "node:test";
import assert from "node:assert/strict";
import { validateAppliedMigrations } from "../src/migration-history.js";

test("returns only migrations not already applied", async () => {
  const client = {
    query: async () => ({
      rows: [{ version: 1, checksum: "abc" }]
    })
  };

  const migrations = [
    { version: 1, checksum: "abc" },
    { version: 2, checksum: "def" }
  ];

  const pending = await validateAppliedMigrations(client, migrations);
  assert.deepEqual(pending.map((item) => item.version), [2]);
});

test("rejects checksum changes to applied migrations", async () => {
  const client = {
    query: async () => ({
      rows: [{ version: 1, checksum: "old-checksum" }]
    })
  };

  const migrations = [{ version: 1, checksum: "new-checksum" }];

  await assert.rejects(
    validateAppliedMigrations(client, migrations),
    /Checksum mismatch/
  );
});

test("rejects applied migrations missing from the directory", async () => {
  const client = {
    query: async () => ({
      rows: [{ version: 3, checksum: "abc" }]
    })
  };

  await assert.rejects(
    validateAppliedMigrations(client, [{ version: 1, checksum: "def" }]),
    /missing from the migration directory/
  );
});

test("creates migration history with required tracking columns", async () => {
  let capturedSql = "";
  const client = {
    query: async (sql) => {
      capturedSql = sql;
      return { rows: [] };
    }
  };

  const { ensureMigrationHistory } = await import("../src/migration-history.js");
  await ensureMigrationHistory(client);

  for (const column of [
    "version INTEGER PRIMARY KEY",
    "description TEXT NOT NULL",
    "checksum CHAR(64) NOT NULL",
    "applied_at TIMESTAMPTZ",
    "execution_ms INTEGER",
    "applied_by TEXT",
    "runner_version TEXT",
    "transactional BOOLEAN",
    "source TEXT"
  ]) {
    assert.ok(capturedSql.includes(column), `Missing column: ${column}`);
  }
});
