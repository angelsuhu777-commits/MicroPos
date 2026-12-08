import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const FILE_PATTERN = /^(\d{4})_([a-z0-9][a-z0-9_-]*)\.sql$/;
const README_FILENAME = "README.md";

export async function discoverMigrations(directory) {
  let entries;

  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const unexpectedEntries = entries
    .filter((entry) => !entry.isFile())
    .map((entry) => entry.name)
    .sort();

  if (unexpectedEntries.length) {
    throw new Error(
      `Unexpected non-file migration directory entries: ${unexpectedEntries.join(", ")}`
    );
  }

  const files = entries
    .filter((entry) => entry.name !== README_FILENAME)
    .map((entry) => entry.name);

  const invalid = files.filter((name) => !FILE_PATTERN.test(name));
  if (invalid.length) {
    throw new Error(`Invalid migration filenames: ${invalid.sort().join(", ")}`);
  }

  const migrations = [];

  for (const filename of files.sort()) {
    const match = filename.match(FILE_PATTERN);
    const version = Number(match[1]);
    const sql = await fs.readFile(path.join(directory, filename), "utf8");
    const checksum = createHash("sha256").update(sql, "utf8").digest("hex");

    migrations.push({
      version,
      filename,
      description: match[2].replaceAll("_", " "),
      checksum,
      sql,
    });
  }

  const versions = migrations.map((migration) => migration.version);

  if (new Set(versions).size !== versions.length) {
    throw new Error("Duplicate migration versions detected");
  }

  for (let index = 0; index < versions.length; index += 1) {
    if (versions[index] !== index + 1) {
      throw new Error(`Migration version gap or invalid sequence at ${versions[index]}`);
    }
  }

  return migrations;
}
