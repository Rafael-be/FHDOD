import "dotenv/config";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { PostgresWeeklyShiftRepository } from "../../src/modules/shifts/weekly-shifts.repository.js";
import { WeeklyShiftService } from "../../src/modules/shifts/weekly-shifts.service.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const testUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const describeIntegration = usesIsolatedDatabase(testUrl, runtimeUrl) ? describe : describe.skip;

describeIntegration("weekly shift publication transaction", () => {
  it("copies other sectors, preserves history, audits the actor and rolls back all fixtures", async () => {
    await assertDisposableTestDatabase(testUrl!, runtimeUrl!);
    const sql = postgres(runtimeUrl!, { max: 1 });
    const code = `weekly-publish-${randomUUID().slice(0, 8)}`;
    try {
      await expect(sql.begin(async tx => {
        const [actor] = await tx<{ id: number }[]>`select id from users where deleted_at is null order by id limit 1`;
        expect(actor).toBeDefined();
        const [edited] = await tx<{ id: number }[]>`insert into sectors(code,name,created_at,updated_at)
          values (${code},'Setor de teste',now(),now()) returning id`;
        const [other] = await tx<{ id: number }[]>`insert into sectors(code,name,created_at,updated_at)
          values (${`${code}-other`},'Outro setor de teste',now(),now()) returning id`;
        const [base] = await tx<{ id: number }[]>`insert into shift_sheet_versions(version_number,uploaded_at,valid_from,is_current,csv_format)
          select coalesce(max(version_number),0)+1,now(),now(),false,2 from shift_sheet_versions returning id`;
        await tx`insert into sector_shift_days(shift_sheet_version_id,sector_id,day_of_week,is_closed)
          select ${base!.id},s.id,d.day,true from sectors s cross join generate_series(1,7) d(day) where s.deleted_at is null`;
        await tx`update shift_sheet_versions set is_current=false where is_current=true`;
        await tx`update shift_sheet_versions set is_current=true where id=${base!.id}`;

        const service = new WeeklyShiftService(new PostgresWeeklyShiftRepository(tx as unknown as postgres.Sql));
        const input = { days: [{ dayOfWeek: 1, isClosed: false, ranges: [{ name: "Dia", startsAt: "08:00", endsAt: "16:00" }] },
          ...Array.from({ length: 6 }, (_, index) => ({ dayOfWeek: index + 2, isClosed: true, ranges: [] as { name: string; startsAt: string; endsAt: string }[] }))] };
        const published = await service.publish(edited!.id, base!.id, input, actor!.id);
        expect(published).toMatchObject({ published: true, version: { versionNumber: expect.any(Number), publisherUserId: actor!.id, source: "calendar" } });
        const newId = published.version.id;
        expect((await tx`select id from shift_sheet_versions where is_current=true`)[0]?.id).toBe(newId);
        expect(await tx`select day_of_week from sector_shift_days where shift_sheet_version_id=${newId} and sector_id=${other!.id}`).toHaveLength(7);
        expect(await tx`select id from sector_shift_ranges where shift_sheet_version_id=${newId} and sector_id=${edited!.id}`).toHaveLength(1);
        expect(await tx`select day_of_week from sector_shift_days where shift_sheet_version_id=${base!.id} and sector_id=${edited!.id}`).toHaveLength(7);
        expect(await tx`select id from audit_logs where entity_type='shift_sheet_version' and entity_id=${newId} and actor_user_id=${actor!.id} and action='shift_calendar.published'`).toHaveLength(1);
        const unchanged = await service.publish(edited!.id, newId, input, actor!.id);
        expect(unchanged).toMatchObject({ published: false, version: { id: newId } });
        await expect(service.publish(edited!.id, base!.id, input, actor!.id)).rejects.toMatchObject({ code: "SHIFT_VERSION_CONFLICT" });
        expect(await tx`select id from shift_sheet_versions where version_number>${published.version.versionNumber}`).toHaveLength(0);
        throw new Error("ROLLBACK_WEEKLY_PUBLISH_TEST");
      })).rejects.toThrow("ROLLBACK_WEEKLY_PUBLISH_TEST");
      expect(await sql`select id from sectors where code=${code}`).toHaveLength(0);
    } finally { await sql.end({ timeout: 5 }); }
  });
});
