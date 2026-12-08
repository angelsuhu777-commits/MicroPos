import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { discoverMigrations } from "../src/migration-discovery.js";

test("discovers migrations in version order with SHA-256 checksums", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "migrations-"));
  try {
    await fs.writeFile(path.join(dir, "0002_second.sql"), "SELECT 2;");
    await fs.writeFile(path.join(dir, "0001_first.sql"), "SELECT 1;");
    const result = await discoverMigrations(dir);
    assert.deepEqual(result.map((item) => item.version), [1, 2]);
    assert.match(result[0].checksum, /^[a-f0-9]{64}$/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("rejects invalid migration filenames", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "migrations-"));
  try {
    await fs.writeFile(path.join(dir, "bad-name.sql"), "SELECT 1;");
    await assert.rejects(discoverMigrations(dir), /Invalid migration filenames/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("rejects version gaps", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "migrations-"));
  try {
    await fs.writeFile(path.join(dir, "0001_first.sql"), "SELECT 1;");
    await fs.writeFile(path.join(dir, "0003_third.sql"), "SELECT 3;");
    await assert.rejects(discoverMigrations(dir), /gap or invalid sequence/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("rejects duplicate migration versions", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "migrations-"));
  try {
    await fs.writeFile(path.join(dir, "0001_first.sql"), "SELECT 1;");
    await fs.writeFile(path.join(dir, "0001_second.sql"), "SELECT 2;");
    await assert.rejects(discoverMigrations(dir), /Duplicate migration versions/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
