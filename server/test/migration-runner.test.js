import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const runner = new URL("../src/migration-runner.js", import.meta.url);

test("up command is blocked before database access", () => {
  const result = spawnSync(
    process.execPath,
    [runner.pathname, "up"],
    {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "postgres://invalid:invalid@127.0.0.1:1/test" }
    }
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Database execution is disabled/);
});

test("status and plan run without database access", () => {
  for (const command of ["status", "plan"]) {
    const result = spawnSync(
      process.execPath,
      [runner.pathname, command],
      {
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: "postgres://invalid:invalid@127.0.0.1:1/test" }
      }
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No database connection made/);
  }
});
