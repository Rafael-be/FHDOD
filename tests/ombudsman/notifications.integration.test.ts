import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { OmbudsmanRepository } from "../../src/modules/ombudsman/ombudsman.repository.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const adminUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;

integration("ombudsman notification counters on disposable PostgreSQL", () => {
  it("counts a new ticket once per authorized user and persists independent seen and toast settings", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const connection = postgres(adminUrl!, { max: 1 });
    const rollback = new Error("rollback notification fixture");
    try {
      await expect(connection.begin(async transaction => {
        const sql = transaction as unknown as postgres.Sql;
        const ids: number[] = [];
        for (let index = 0; index < 2; index++) {
          const [user] = await sql<{ id: number }[]>`insert into users(role_id,full_name,email,password_hash)
            select id,'Notification fixture',${`${randomUUID()}@test.invalid`},'not-a-login-hash'
            from roles where code='superuser' returning id`;
          ids.push(user!.id);
        }
        const [sector] = await sql<{ id: number }[]>`insert into sectors(code,name)
          values (${randomUUID()},'Notification fixture') returning id`;
        const [policy] = await sql<{ id: number }[]>`select v.id from content_page_versions v
          join content_pages p on p.id=v.page_id where p.slug='lgpd' and v.is_current=true limit 1`;
        await sql`set local role fhdod_api`;
        await sql`insert into ombudsman_tickets(sector_id,ticket_type,body,accepted_policy_version_id,policy_accepted_at,occurred_at)
          values (${sector!.id},'complaint','Synthetic fixture',${policy!.id},now(),now())`;
        const repository = new OmbudsmanRepository(sql);
        expect((await repository.notificationState(ids[0]!)).unseenCount).toBe(1);
        expect((await repository.notificationState(ids[1]!)).unseenCount).toBe(1);
        expect(await repository.markNotificationsSeen(ids[0]!)).toMatchObject({ unseenCount: 0 });
        expect(await repository.setToastsEnabled(ids[1]!, false)).toMatchObject({ unseenCount: 1, toastsEnabled: false });
        expect((await repository.notificationState(ids[0]!)).unseenCount).toBe(0);
        await sql`reset role`;
        throw rollback;
      })).rejects.toBe(rollback);
    } finally { await connection.end({ timeout: 5 }); }
  });
});
