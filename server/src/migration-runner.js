import fs from "node:fs/promises";
import { discoverMigrations } from "./migration-discovery.js";
import { fileURLToPath } from "node:url";

const command = process.argv[2] || "help";
const directory = fileURLToPath(new URL("../migrations/", import.meta.url));

async function getDirectoryAvailability() {
  try {
    const stats = await fs.stat(directory);
    return stats.isDirectory() ? "present" : "not a directory";
  } catch (error) {
    if (error.code === "ENOENT") {
      return "missing (treated as empty)";
    }
    throw error;
  }
}

function printMigrations(migrations) {
  for (const migration of migrations) {
    console.log(
      `${migration.version}: ${migration.filename} ${migration.checksum}`
    );
  }
}

function printDatabaseDisclaimer() {
  console.log("Database state: NOT INSPECTED — baseline UNCLASSIFIED");
  console.log(
    "Database access: not attempted; no PostgreSQL client, connection, migration-history query, or SQL execution."
  );
  console.log(
    "An empty or missing migration directory does not imply that the database is fresh or uninitialized."
  );
}

async function main() {
  if (command === "help") {
    console.log("Commands: status | plan | up");
    return;
  }

  if (!["status", "plan", "up"].includes(command)) {
    throw new Error("Unknown command");
  }

  if (command === "up") {
    throw new Error(
      "Database execution is disabled in Phase 4A.2; no PostgreSQL client was created and no database access was attempted."
    );
  }

  const directoryAvailability = await getDirectoryAvailability();
  const migrations = await discoverMigrations(directory);

  console.log(`Migration directory: ${directoryAvailability}`);
  console.log(`Discovered repository migration files: ${migrations.length}`);

  if (command === "status") {
    printMigrations(migrations);
    printDatabaseDisclaimer();
    console.log("Status covers repository files only; database applied/pending state is unavailable.");
    return;
  }

  console.log(
    "Candidate migration order (repository files only; not a database execution plan):"
  );
  if (migrations.length) {
    printMigrations(migrations);
  } else {
    console.log("No migration candidate files found in the repository directory.");
  }
  printDatabaseDisclaimer();
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
