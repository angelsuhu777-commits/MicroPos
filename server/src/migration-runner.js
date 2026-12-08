import { discoverMigrations } from "./migration-discovery.js";
import { fileURLToPath } from "node:url";

const command = process.argv[2] || "help";
const directory = fileURLToPath(new URL("../migrations/", import.meta.url));

async function main() {
  if (command === "help") {
    console.log("Commands: status | plan | up");
    return;
  }

  if (!["status", "plan", "up"].includes(command)) {
    throw new Error("Unknown command");
  }

  if (command === "up") {
    throw new Error("Database execution is disabled in Phase 4A.1");
  }

  const migrations = await discoverMigrations(directory);

  console.log(`Discovered ${migrations.length} migration(s).`);
  for (const migration of migrations) {
    console.log(`${migration.version}: ${migration.filename} ${migration.checksum}`);
  }
  console.log("Read-only mode. No database connection made.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
