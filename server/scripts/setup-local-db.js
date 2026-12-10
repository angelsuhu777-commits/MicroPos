import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(SERVER_DIR, "..");
const EXPECTED_DATABASE = "puravigal_pos_local";

function validateLocalEnvironment() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Local database setup is disabled in production.");
  }
  if (process.env.LOCAL_DEV_AUTH !== "true") {
    throw new Error("Set LOCAL_DEV_AUTH=true in server/.env to enable local setup.");
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required in server/.env.");
  }

  let databaseUrl;
  try {
    databaseUrl = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL URL.");
  }

  const host = databaseUrl.hostname.toLowerCase();
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new Error("Refusing to connect: DATABASE_URL must use localhost or 127.0.0.1.");
  }

  const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, ""));
  if (databaseName !== EXPECTED_DATABASE) {
    throw new Error(`Refusing to connect: database name must be exactly ${EXPECTED_DATABASE}.`);
  }

  const jwtSecret = process.env.JWT_SECRET || "";
  if (
    jwtSecret.length < 32 ||
    /replace|example|change.?me|placeholder/i.test(jwtSecret)
  ) {
    throw new Error("Set a generated local-only JWT_SECRET of at least 32 characters in server/.env.");
  }

  return connectionString;
}

async function readMigrationFiles() {
  const migrationsDirectory = path.join(SERVER_DIR, "migrations");
  const filenames = (await fs.readdir(migrationsDirectory))
    .filter((name) => /^\d{4}_[a-z0-9][a-z0-9_-]*\.sql$/.test(name))
    .sort();

  const migrations = [];
  for (let index = 0; index < filenames.length; index += 1) {
    const expectedVersion = String(index + 1).padStart(4, "0");
    if (!filenames[index].startsWith(`${expectedVersion}_`)) {
      throw new Error(`Migration sequence is incomplete at ${filenames[index]}.`);
    }
    migrations.push({
      filename: filenames[index],
      sql: await fs.readFile(path.join(migrationsDirectory, filenames[index]), "utf8")
    });
  }

  return migrations;
}

async function main() {
  const connectionString = validateLocalEnvironment();
  const client = new Client({
    connectionString,
    ssl: false,
    connectionTimeoutMillis: 5000
  });

  await client.connect();
  try {
    const schemaPath = path.join(REPO_ROOT, "database", "schema.sql");
    const schemaSql = await fs.readFile(schemaPath, "utf8");
    const migrations = await readMigrationFiles();

    await client.query("BEGIN");
    try {
      await client.query(schemaSql);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    for (const migration of migrations) {
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${migration.filename} failed: ${error.message}`);
      }
    }

    console.log(`Local PostgreSQL schema applied; ${migrations.length} migration file(s) processed.`);
    console.log("Only the guarded puravigal_pos_local database on localhost was eligible for this operation.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`Local database setup failed: ${error.message}`);
  process.exitCode = 1;
});
