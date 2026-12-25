import "server-only";
import SqliteDatabase from "better-sqlite3";
import LibsqlDatabase from "libsql";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DomainError } from "./domain-error";
import { isDemoMode } from "./demo-mode";

export function databaseConfiguration() {
  const url = (
    process.env.FATOORA_DATABASE_URL ||
    process.env.TURSO_DATABASE_URL ||
    process.env.LIBSQL_URL
  )?.trim();
  const authToken = (
    process.env.FATOORA_DATABASE_AUTH_TOKEN ||
    process.env.TURSO_AUTH_TOKEN ||
    process.env.LIBSQL_AUTH_TOKEN
  )?.trim();

  if (url) {
    if (!/^(libsql|https):\/\//.test(url)) {
      throw new DomainError(
        "The shared database address must start with libsql:// or https://.",
        503,
        "DATABASE_CONFIGURATION",
      );
    }
    if (!authToken) {
      throw new DomainError(
        "The shared database needs its access token before records can be saved.",
        503,
        "DATABASE_CONFIGURATION",
      );
    }
    return { kind: "remote" as const, url, authToken };
  }

  if (process.env.VERCEL === "1") {
    // Public demo deploys work zero-config using ephemeral /tmp SQLite;
    // licensed/production deploys enforce durable shared Turso storage.
    if (
      !isDemoMode() ||
      process.env.INVOICING_REQUIRE_DURABLE_STORAGE === "true"
    ) {
      throw new DomainError(
        "Shared storage is not connected. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN before deploying in licensed mode.",
        503,
        "DURABLE_STORAGE_REQUIRED",
      );
    }
    return {
      kind: "local" as const,
      path: join(tmpdir(), "invoicing-demo.db"),
    };
  }

  return {
    kind: "local" as const,
    path:
      process.env.FATOORA_DB_PATH ||
      join(process.cwd(), ".data", "invoicing.db"),
  };
}

/**
 * libsql provides the synchronous SQLite API used by the repository. Its native
 * transaction wrapper does not support nested transactions, so retain the
 * savepoint semantics that the existing better-sqlite3 repository depends on.
 */
export function createLibsqlConnection(url: string, authToken?: string) {
  const options = { authToken, timeout: 60_000 };
  const connection = new LibsqlDatabase(
    url,
    options,
  ) as unknown as SqliteDatabase.Database;
  let savepointSequence = 0;

  connection.transaction = ((callback: (...args: unknown[]) => unknown) => {
    const wrap =
      (mode: string) =>
      (...args: unknown[]) => {
        const nested = connection.inTransaction;
        const savepoint = `invoicing_nested_${++savepointSequence}`;
        connection.exec(nested ? `SAVEPOINT ${savepoint}` : `BEGIN ${mode}`);
        try {
          const result = callback(...args);
          if (
            result &&
            typeof (result as PromiseLike<unknown>).then === "function"
          ) {
            throw new TypeError("Database transactions must be synchronous");
          }
          connection.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : "COMMIT");
          return result;
        } catch (error) {
          if (connection.inTransaction) {
            if (nested) {
              connection.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
              connection.exec(`RELEASE SAVEPOINT ${savepoint}`);
            } else {
              connection.exec("ROLLBACK");
            }
          }
          throw error;
        }
      };
    const variants = {
      default: wrap("DEFERRED"),
      deferred: wrap("DEFERRED"),
      immediate: wrap("IMMEDIATE"),
      exclusive: wrap("EXCLUSIVE"),
    };
    for (const variant of Object.values(variants)) {
      Object.assign(variant, variants, { database: connection });
    }
    return variants.default;
  }) as SqliteDatabase.Database["transaction"];

  return connection;
}

export function openWorkspaceDatabase() {
  const config = databaseConfiguration();
  if (config.kind === "remote") {
    return {
      connection: createLibsqlConnection(config.url, config.authToken),
      remote: true,
    };
  }
  mkdirSync(dirname(config.path), { recursive: true });
  return {
    connection: new SqliteDatabase(config.path, { timeout: 60_000 }),
    remote: false,
  };
}

export function workspaceStorageStatus() {
  const config = databaseConfiguration();
  return {
    mode: config.kind === "remote" ? ("shared" as const) : ("local" as const),
    durable: config.kind === "remote" || process.env.VERCEL !== "1",
  };
}
