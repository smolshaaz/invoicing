import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function run(script: string, env: Record<string, string> = {}) {
  return execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      script,
    ],
    { cwd: process.cwd(), env: { ...process.env, ...env }, encoding: "utf8" },
  ).trim();
}

describe("database connection", () => {
  it("keeps nested libsql transactions atomic and persists across connections", () => {
    const dir = mkdtempSync(join(tmpdir(), "invoicing-libsql-"));
    const path = join(dir, "workspace.db");
    try {
      const output = run(
        `
        import assert from 'node:assert/strict';
        const module=await import('./lib/database-connection.ts');
        const createLibsqlConnection=module.createLibsqlConnection ?? module.default.createLibsqlConnection;
        const path=process.env.CONNECTION_TEST_PATH;
        const db=createLibsqlConnection(path);
        db.exec('CREATE TABLE entries(id TEXT PRIMARY KEY, amount INTEGER NOT NULL)');
        const insert=db.prepare('INSERT INTO entries VALUES (?,?)');
        db.transaction(()=>{
          insert.run('kept',100);
          assert.throws(()=>db.transaction(()=>{insert.run('nested-rollback',200);throw new Error('cancel')})());
          db.transaction(()=>insert.run('nested-kept',300)).immediate();
        }).immediate();
        assert.throws(()=>db.transaction(()=>{
          db.transaction(()=>insert.run('outer-rollback',400))();
          throw new Error('cancel outer');
        }).immediate());
        assert.throws(()=>db.transaction(()=>Promise.resolve())(), /synchronous/);
        db.close();
        const reopened=createLibsqlConnection(path);
        assert.deepEqual(reopened.prepare('SELECT id,amount FROM entries ORDER BY amount').all(),[
          {id:'kept',amount:100},{id:'nested-kept',amount:300},
        ]);
        reopened.close();
        console.log('nested rollback, outer rollback, reopen passed');
      `,
        { CONNECTION_TEST_PATH: path },
      );
      expect(output).toBe("nested rollback, outer rollback, reopen passed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows ephemeral Vercel demo storage in demo mode, refuses it in licensed mode, and selects Turso when configured", () => {
    const output = run(`
      import assert from 'node:assert/strict';
      const module=await import('./lib/database-connection.ts');
      const databaseConfiguration=module.databaseConfiguration ?? module.default.databaseConfiguration;
      for(const key of ['FATOORA_DATABASE_URL','TURSO_DATABASE_URL','LIBSQL_URL','FATOORA_DATABASE_AUTH_TOKEN','TURSO_AUTH_TOKEN','LIBSQL_AUTH_TOKEN','INVOICING_LICENSE_MODE','NEXT_PUBLIC_LICENSE_MODE']) delete process.env[key];
      process.env.VERCEL='1';
      assert.equal(databaseConfiguration().kind,'local');
      process.env.INVOICING_LICENSE_MODE='licensed';
      assert.throws(databaseConfiguration,error=>error.code==='DURABLE_STORAGE_REQUIRED');
      process.env.TURSO_DATABASE_URL='libsql://example.turso.io';
      assert.throws(databaseConfiguration,error=>error.code==='DATABASE_CONFIGURATION');
      process.env.TURSO_AUTH_TOKEN='test-token';
      assert.equal(databaseConfiguration().kind,'remote');
      console.log('vercel demo fallback, licensed guard, and remote selection passed');
    `);
    expect(output).toBe(
      "vercel demo fallback, licensed guard, and remote selection passed",
    );
  });
});
