import "dotenv/config";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { PostgresWeeklyShiftRepository } from "../../src/modules/shifts/weekly-shifts.repository.js";
import { WeeklyShiftService } from "../../src/modules/shifts/weekly-shifts.service.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const testUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const describeIntegration = usesIsolatedDatabase(testUrl, runtimeUrl) ? describe : describe.skip;

describeIntegration("weekly shift read repository", () => {
  it("reads a historical v2 week, metadata and paginated versions without changing persisted data", async () => {
    await assertDisposableTestDatabase(testUrl!, runtimeUrl!);
    const sql = postgres(testUrl!, { max: 1 });
    const code = `weekly-${randomUUID().slice(0, 8)}`;
    try {
      await expect(sql.begin(async tx => {
        const [sector] = await tx<{ id: number }[]>`insert into sectors(code,name,created_at,updated_at) values (${code},'Setor semanal',now(),now()) returning id`;
        const [version] = await tx<{ id: number }[]>`
          insert into shift_sheet_versions(version_number,uploaded_at,valid_from,is_current,csv_format)
          select coalesce(max(version_number),0)+1,now(),now(),false,2 from shift_sheet_versions returning id`;
        await tx`insert into sector_shift_days(shift_sheet_version_id,sector_id,day_of_week,is_closed)
          select ${version!.id},${sector!.id},day,day<>1 from generate_series(1,7) day`;
        await tx`insert into sector_shift_ranges(shift_sheet_version_id,sector_id,day_of_week,shift_name,starts_at,ends_at)
          values (${version!.id},${sector!.id},1,'Dia','08:00','16:00')`;
        const service = new WeeklyShiftService(new PostgresWeeklyShiftRepository(tx as unknown as postgres.Sql));
        const result = await service.week(sector!.id, version!.id);
        expect(result).toMatchObject({ status: "published", sector: { code }, version: { id: version!.id, csvFormat: 2, source: null, publisherUserId: null } });
        expect(result.days).toHaveLength(7);
        expect(result.days[0]).toMatchObject({ isClosed: false, ranges: [{ name: "Dia", startsAt: "08:00", endsAt: "16:00" }] });
        const history = await service.versions(sector!.id, 1, 20);
        expect(history.items.some(item => item.id === version!.id)).toBe(true);
        throw new Error("ROLLBACK_WEEKLY_READ_TEST");
      })).rejects.toThrow("ROLLBACK_WEEKLY_READ_TEST");
      expect(await sql`select id from sectors where code=${code}`).toHaveLength(0);
    } finally { await sql.end({ timeout: 5 }); }
  });
});
