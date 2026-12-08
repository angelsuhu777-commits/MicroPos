export async function ensureMigrationHistory(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      description TEXT NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      execution_ms INTEGER NOT NULL DEFAULT 0,
      applied_by TEXT,
      runner_version TEXT,
      transactional BOOLEAN NOT NULL DEFAULT TRUE,
      source TEXT NOT NULL DEFAULT 'migration-runner'
    )
  `);
}

export async function validateAppliedMigrations(client, migrations) {
  const result = await client.query(
    "SELECT version, checksum FROM schema_migrations ORDER BY version"
  );

  const applied = new Map(
    result.rows.map((row) => [Number(row.version), row.checksum.trim()])
  );

  const discoveredVersions = new Set(migrations.map((migration) => migration.version));

  for (const [version, checksum] of applied) {
    const migration = migrations.find((item) => item.version === version);

    if (!migration) {
      throw new Error(`Applied migration ${version} is missing from the migration directory.`);
    }

    if (checksum !== migration.checksum) {
      throw new Error(
        `Checksum mismatch for migration ${version}. Do not edit an applied migration.`
      );
    }
  }

  return migrations.filter((migration) => !applied.has(migration.version));
}
