import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { discoverMigrations } from "../src/migration-discovery.js";

async function withTempDirectory(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "migrations-"));
  try {
    await run(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("treats a missing migration directory as an empty migration set", async () => {
  await withTempDirectory(async (parent) => {
    const missingDirectory = path.join(parent, "not-created");
    assert.deepEqual(await discoverMigrations(missingDirectory), []);
    await assert.rejects(fs.stat(missingDirectory), { code: "ENOENT" });
  });
});

test("returns an empty migration set for an existing empty directory", async () => {
  await withTempDirectory(async (directory) => {
    assert.deepEqual(await discoverMigrations(directory), []);
  });
});

test("allows README-only directories without treating the README as a migration", async () => {
  await withTempDirectory(async (directory) => {
    await fs.writeFile(path.join(directory, "README.md"), "Migration naming rules\n");
    assert.deepEqual(await discoverMigrations(directory), []);
  });
});

test("discovers migrations in version order with exact-content SHA-256 checksums", async () => {
  await withTempDirectory(async (directory) => {
    const firstSql = "SELECT 1;";
    const secondSql = "SELECT 2;";
    await fs.writeFile(path.join(directory, "0002_second.sql"), secondSql);
    await fs.writeFile(path.join(directory, "0001_first.sql"), firstSql);
    await fs.writeFile(path.join(directory, "README.md"), "Allowed documentation\n");

    const result = await discoverMigrations(directory);
    assert.deepEqual(result.map((item) => item.version), [1, 2]);
    assert.deepEqual(result.map((item) => item.filename), [
      "0001_first.sql",
      "0002_second.sql",
    ]);
    assert.equal(
      result[0].checksum,
      createHash("sha256").update(firstSql, "utf8").digest("hex")
    );
    assert.match(result[1].checksum, /^[a-f0-9]{64}$/);
  });
});

test("rejects invalid migration filenames", async () => {
  await withTempDirectory(async (directory) => {
    await fs.writeFile(path.join(directory, "bad-name.sql"), "SELECT 1;");
    await assert.rejects(discoverMigrations(directory), /Invalid migration filenames/);
  });
});

test("rejects version gaps", async () => {
  await withTempDirectory(async (directory) => {
    await fs.writeFile(path.join(directory, "0001_first.sql"), "SELECT 1;");
    await fs.writeFile(path.join(directory, "0003_third.sql"), "SELECT 3;");
    await assert.rejects(discoverMigrations(directory), /gap or invalid sequence/);
  });
});

test("rejects duplicate migration versions", async () => {
  await withTempDirectory(async (directory) => {
    await fs.writeFile(path.join(directory, "0001_first.sql"), "SELECT 1;");
    await fs.writeFile(path.join(directory, "0001_second.sql"), "SELECT 2;");
    await assert.rejects(discoverMigrations(directory), /Duplicate migration versions/);
  });
});

test("rejects unexpected directories and other non-file entries", async () => {
  await withTempDirectory(async (directory) => {
    await fs.mkdir(path.join(directory, "nested"));
    await assert.rejects(
      discoverMigrations(directory),
      /Unexpected non-file migration directory entries: nested/
    );
  });
});
