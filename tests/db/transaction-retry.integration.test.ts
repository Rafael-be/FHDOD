import "dotenv/config";
import postgres from "postgres";
import { jest } from "@jest/globals";
import { withTransactionRetry } from "../../src/db/transaction-retry.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const testUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(testUrl, runtimeUrl) ? describe : describe.skip;

jest.setTimeout(15_000);

type ProbeSql = postgres.Sql;

async function setup(sql: postgres.Sql): Promise<void> {
  await sql`create temporary table retry_probe (id integer primary key, marker text not null)`;
}

async function runInjectedFailure(sql: postgres.Sql, code: "40P01" | "40001", failures: number): Promise<{ attempts: number; rows: number }> {
  let attempts = 0;
  await withTransactionRetry(
    (work) => sql.begin((tx) => work(tx as unknown as ProbeSql)) as Promise<void>,
    async (tx) => {
      attempts += 1;
      await tx`insert into retry_probe values (1, ${code})`;
      if (attempts <= failures) {
        await tx.unsafe(`do $$ begin raise exception 'controlled retry failure' using errcode = '${code}'; end $$;`);
      }
    },
  );
  const rows = await sql<{ count: number }[]>`select count(*)::int as count from retry_probe`;
  return { attempts, rows: rows[0]!.count };
}

integration("PostgreSQL transaction retry integration", () => {
  it.each(["40P01", "40001"] as const)("repeats the complete transaction after %s and commits once", async (code) => {
    await assertDisposableTestDatabase(testUrl!, runtimeUrl!);
    const sql = postgres(testUrl!, { max: 1 });
    try {
      await setup(sql);
      await expect(runInjectedFailure(sql, code, 1)).resolves.toEqual({ attempts: 2, rows: 1 });
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("uses three total attempts and preserves rollback when all attempts fail", async () => {
    await assertDisposableTestDatabase(testUrl!, runtimeUrl!);
    const sql = postgres(testUrl!, { max: 1 });
    try {
      await setup(sql);
      await expect(runInjectedFailure(sql, "40P01", 3)).rejects.toMatchObject({ code: "40P01" });
      await expect(sql<{ count: number }[]>`select count(*)::int as count from retry_probe`).resolves.toEqual([{ count: 0 }]);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it.each([
    ["authorization", "42501"],
    ["validation", "22023"],
    ["domain conflict", "23505"],
  ])("does not retry %s errors", async (_label, code) => {
    await assertDisposableTestDatabase(testUrl!, runtimeUrl!);
    const sql = postgres(testUrl!, { max: 1 });
    let attempts = 0;
    try {
      await expect(withTransactionRetry(
        (work) => sql.begin((tx) => work(tx as unknown as ProbeSql)) as Promise<void>,
        async (tx) => {
          attempts += 1;
          await tx.unsafe(`do $$ begin raise exception 'controlled non-retry failure' using errcode = '${code}'; end $$;`);
        },
      )).rejects.toMatchObject({ code });
      expect(attempts).toBe(1);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
});
