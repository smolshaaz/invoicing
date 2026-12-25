import Database from "better-sqlite3";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  databaseConfiguration,
  createLibsqlConnection,
} from "../lib/database-connection";

const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`;

async function main() {
  const args = process.argv.slice(2);
  const sourceArgument = args.indexOf("--source");
  const sourcePath = resolve(
    sourceArgument >= 0 ? args[sourceArgument + 1] || "" : ".data/invoicing.db",
  );
  const apply = args.includes("--apply");
  if (args.includes("--help")) {
    console.log(
      "Import a local workspace into an empty shared database.\nUsage: npm run db:migrate -- --source .data/invoicing.db [--apply]\nWithout --apply, only report local row counts. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN before applying. A consistent SQLite backup is created before import. Existing remote tables are never overwritten.",
    );
    return;
  }

  const source = new Database(sourcePath, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    const tables = source
      .prepare(
        "SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name",
      )
      .all() as Array<{ name: string; sql: string }>;
    const summary = tables.map(({ name }) => ({
      table: name,
      rows: Number(
        (
          source
            .prepare(`SELECT COUNT(*) AS count FROM ${identifier(name)}`)
            .get() as { count: number }
        ).count,
      ),
    }));
    console.table(summary);
    if (!apply) {
      console.log(
        "Preview only. Nothing changed. Add --apply after connecting an empty shared database.",
      );
      return;
    }

    const config = databaseConfiguration();
    if (config.kind !== "remote")
      throw new Error(
        "Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN before importing.",
      );
    const backupPath = join(
      dirname(sourcePath),
      "backups",
      `before-cloud-import-${new Date().toISOString().replaceAll(":", "-")}.db`,
    );
    mkdirSync(dirname(backupPath), { recursive: true, mode: 0o700 });
    await source.backup(backupPath);
    chmodSync(backupPath, 0o600);
    console.log(`Consistent local backup saved to ${backupPath}`);

    // Read the backup, not a live database that another process could change
    // between copying related tables.
    const snapshot = new Database(backupPath, {
      readonly: true,
      fileMustExist: true,
    });
    const remote = createLibsqlConnection(config.url, config.authToken);
    try {
      const existing = remote
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 1",
        )
        .get();
      if (existing)
        throw new Error(
          "The shared database already contains tables. Import cancelled; no records were changed. Use a new empty database.",
        );
      const schema = snapshot
        .prepare(
          "SELECT name,type,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END,name",
        )
        .all() as Array<{ name: string; type: string; sql: string }>;
      remote.pragma("foreign_keys = OFF");
      remote
        .transaction(() => {
          // Recheck after acquiring the write lock so two imports cannot race.
          if (
            remote
              .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 1",
              )
              .get()
          )
            throw new Error(
              "The shared database is no longer empty. Import cancelled.",
            );
          for (const entry of schema.filter(
            (entry) => entry.type === "table",
          )) {
            remote.exec(entry.sql);
          }
          for (const { name } of schema.filter(
            (entry) => entry.type === "table",
          )) {
            const columns = (
              snapshot
                .prepare(`PRAGMA table_info(${identifier(name)})`)
                .all() as Array<{ name: string }>
            ).map(({ name: column }) => column);
            const statement = remote.prepare(
              `INSERT INTO ${identifier(name)} (${columns.map(identifier).join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
            );
            const rows = snapshot
              .prepare(`SELECT * FROM ${identifier(name)}`)
              .all() as Record<string, unknown>[];
            for (const row of rows)
              statement.run(...columns.map((column) => row[column]));
            const copied = (
              remote
                .prepare(`SELECT COUNT(*) AS count FROM ${identifier(name)}`)
                .get() as { count: number }
            ).count;
            if (Number(copied) !== rows.length)
              throw new Error(
                `Row count did not match for ${name}; import rolled back.`,
              );
          }
          for (const entry of schema.filter((entry) => entry.type !== "table"))
            remote.exec(entry.sql);
          const violations = remote.pragma("foreign_key_check") as unknown[];
          if (violations.length)
            throw new Error(
              "Linked records did not pass the integrity check; import rolled back.",
            );
        })
        .immediate();
      console.log(
        "Import complete. All tables and row counts verified. The local source was not changed.",
      );
    } finally {
      remote.close();
      snapshot.close();
    }
  } finally {
    source.close();
  }
}

main().catch((error: unknown) => {
  // Never include connection options, credentials, or raw SQL row values.
  console.error(
    error instanceof Error ? error.message : "Database import failed.",
  );
  process.exitCode = 1;
});
