import {
  ensureMigrationHistory,
  validateAppliedMigrations
} from "./migration-history.js";

const MIGRATION_LOCK_NAMESPACE = 1296648018;
const MIGRATION_LOCK_ID = 1;

export async function createPostgresClient() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL must be configured to execute migrations.");
  }

  const { default: pg } = await import("pg");
  return new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "true"
      ? { rejectUnauthorized: false }
      : undefined
  });
}

export async function executeMigrations(
  migrations,
  { clientFactory = createPostgresClient } = {}
) {
  if (!Array.isArray(migrations)) {
    throw new TypeError("Migrations must be provided as an array.");
  }

  const client = await clientFactory();
  const executed = [];
  const cleanupErrors = [];
  let lockAcquired = false;
  let executionError;

  try {
    await client.connect();

    const lockResult = await client.query(
      "SELECT pg_try_advisory_lock($1, $2) AS acquired",
      [MIGRATION_LOCK_NAMESPACE, MIGRATION_LOCK_ID]
    );
    lockAcquired = lockResult.rows[0]?.acquired === true;

    if (!lockAcquired) {
      throw new Error("Another migration executor holds the advisory lock.");
    }

    await ensureMigrationHistory(client);
    const pending = await validateAppliedMigrations(client, migrations);

    for (const migration of pending) {
      let transactionStarted = false;

      try {
        await client.query("BEGIN");
        transactionStarted = true;
        await client.query(migration.sql);
        await client.query(
          `INSERT INTO schema_migrations (version, description, checksum)
           VALUES ($1, $2, $3)`,
          [migration.version, migration.description, migration.checksum]
        );
        await client.query("COMMIT");
        transactionStarted = false;
        executed.push(migration.version);
      } catch (error) {
        if (transactionStarted) {
          try {
            await client.query("ROLLBACK");
          } catch (rollbackError) {
            throw new AggregateError(
              [error, rollbackError],
              `Migration ${migration.version} failed and rollback also failed.`
            );
          }
        }

        throw error;
      }
    }
  } catch (error) {
    executionError = error;
  }

  if (lockAcquired) {
    try {
      const unlockResult = await client.query(
        "SELECT pg_advisory_unlock($1, $2) AS released",
        [MIGRATION_LOCK_NAMESPACE, MIGRATION_LOCK_ID]
      );
      if (unlockResult.rows[0]?.released !== true) {
        throw new Error("The migration advisory lock was not released.");
      }
    } catch (error) {
      cleanupErrors.push(error);
    }
  }

  try {
    await client.end();
  } catch (error) {
    cleanupErrors.push(error);
  }

  if (executionError && cleanupErrors.length) {
    throw new AggregateError(
      [executionError, ...cleanupErrors],
      "Migration execution failed and client cleanup was unsuccessful."
    );
  }
  if (executionError) {
    throw executionError;
  }
  if (cleanupErrors.length) {
    throw new AggregateError(cleanupErrors, "Migration client cleanup failed.");
  }

  return executed;
}
