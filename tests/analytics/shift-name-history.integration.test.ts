import { randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";
import { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { createFormFixture } from "../helpers/form-fixture.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const adminUrl = testDatabaseUrl(), runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;

integration("Analytics shift names across calendar versions on disposable PostgreSQL", () => {
  it("aggregates custom names while preserving historical IDs and manager scope", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const admin = postgres(adminUrl!, { max: 1 });
    const rollback = new Error("rollback shift-name fixture");
    try {
      await expect(admin.begin(async transaction => {
        const sql = transaction as unknown as postgres.Sql;
        const [current] = await sql<{ id: number }[]>`select id from shift_sheet_versions where is_current`;
        const [old] = await sql<{ id: number }[]>`
          insert into shift_sheet_versions(version_number,uploaded_at,valid_from,is_current,csv_format)
          select coalesce(max(version_number),0)+1,now(),now(),false,1 from shift_sheet_versions returning id`;
        const ranges: { id: number; sectorId: number; versionId: number; name: string; sessions: number }[] = [];
        for (const entry of [
          { sectorId: fixture.sectorId, versionId: old!.id, name: "Plantão Integrado", sessions: 2 },
          { sectorId: fixture.sectorId, versionId: current!.id, name: "plantão integrado", sessions: 1 },
          { sectorId: fixture.otherSectorId, versionId: old!.id, name: "PLANTÃO INTEGRADO", sessions: 1 },
        ]) {
          const [range] = await sql<{ id: number }[]>`
            insert into sector_shift_ranges(shift_sheet_version_id,sector_id,shift_name,starts_at,ends_at,day_of_week)
            values (${entry.versionId},${entry.sectorId},${entry.name},'18:00','22:00',1) returning id`;
          ranges.push({ id: range!.id, ...entry });
          const [form] = await sql<{ formVersionId: number }[]>`
            select form_version_id as "formVersionId" from sector_current_forms where sector_id=${entry.sectorId}`;
          for (let index = 0; index < entry.sessions; index++) {
            await sql`
              insert into submission_sessions(sector_id,form_version_id,shift_sheet_version_id,shift_range_id,
                started_at,last_activity_at,ended_at,status,capability_hash)
              values (${entry.sectorId},${form!.formVersionId},${entry.versionId},${range!.id},
                '2050-01-01T19:00:00Z','2050-01-01T19:00:00Z','2050-01-01T19:00:00Z',
                'complete',${randomBytes(32)})`;
          }
        }

        const analytics = new AnalyticsService(new AnalyticsRepository(sql));
        const actor = { userId: fixture.adminId, sessionId: randomUUID(), role: "superuser" as const, mustChangePassword: false };
        const manager = { ...actor, userId: fixture.managerId, role: "sector_manager" as const };
        const filter = { from: "2050-01-01T00:00:00Z", to: "2050-01-02T00:00:00Z", shiftName: "PLANTÃO INTEGRADO" };
        const global = await analytics.dashboard(actor, filter);
        expect(global.sessions).toMatchObject({ started: 4, complete: 4 });
        expect(global.shifts.map(shift => shift.id)).toEqual(ranges.map(range => range.id));
        expect(global.shiftsByName).toEqual([{
          name: expect.any(String), completed: 4, percentage: 100,
          sectorIds: [fixture.sectorId, fixture.otherSectorId].sort((a, b) => a - b),
        }]);
        expect(global.shiftsByName[0]!.name.toLowerCase()).toBe("plantão integrado");

        const own = await analytics.dashboard(manager, filter);
        expect(own.sessions).toMatchObject({ started: 3, complete: 3 });
        expect(own.shifts.map(shift => shift.id)).toEqual(ranges.slice(0, 2).map(range => range.id));
        expect(own.shiftsByName).toEqual([{
          name: "plantão integrado", completed: 3, percentage: 100, sectorIds: [fixture.sectorId],
        }]);
        const overview = await analytics.dashboard(manager, { from: filter.from, to: filter.to });
        expect(overview.shiftsByName.find(shift => shift.name.toLowerCase() === "plantão integrado"))
          .toMatchObject({ completed: 3, percentage: 100, sectorIds: [fixture.sectorId] });
        const historical = await analytics.dashboard(manager, { from: filter.from, to: filter.to,
          shiftRangeId: ranges[0]!.id });
        expect(historical.sessions.started).toBe(2);
        expect(historical.shiftsByName).toEqual([{
          name: "Plantão Integrado", completed: 2, percentage: 100, sectorIds: [fixture.sectorId],
        }]);
        await expect(analytics.dashboard(manager, { from: filter.from, to: filter.to,
          sectorId: fixture.otherSectorId, shiftName: filter.shiftName })).rejects.toMatchObject({ code: "FORBIDDEN" });
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await admin.end({ timeout: 5 });
      await fixture.cleanup();
    }
  });
});
