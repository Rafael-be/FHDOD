import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config/env.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";
import postgres from "postgres";
import { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { TvWallService } from "../../src/modules/analytics/tv-wall.service.js";
import { createFormFixture } from "../helpers/form-fixture.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const adminUrl = testDatabaseUrl(), runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;

integration("TV Wall and Analytics consistency on disposable PostgreSQL", () => {
  it("uses the same eligible sessions, historical shifts and NPS answers, then refreshes after changes", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const admin = postgres(adminUrl!, { max: 1 });
    const rollback = new Error("rollback TV Wall fixture");
    try {
      await expect(admin.begin(async transaction => {
        const sql = transaction as unknown as postgres.Sql;
        const [form] = await sql<{ formVersionId: number }[]>`
          select form_version_id as "formVersionId" from sector_current_forms where sector_id=${fixture.sectorId}`;
        const questions = await sql<{ questionId: number; questionVersionId: number; isNps: boolean }[]>`
          select question_id as "questionId", question_version_id as "questionVersionId", is_nps as "isNps"
          from submission_form_questions where form_version_id=${form!.formVersionId}`;
        const normal = questions.find(question => !question.isNps)!;
        const nps = questions.find(question => question.isNps)!;
        const [current] = await sql<{ id: number }[]>`select id from shift_sheet_versions where is_current`;
        const [old] = await sql<{ id: number }[]>`
          insert into shift_sheet_versions(version_number,uploaded_at,valid_from,is_current,csv_format)
          select coalesce(max(version_number),0)+1,now(),now(),false,1 from shift_sheet_versions returning id`;
        const [day] = await sql<{ id: number }[]>`
          insert into sector_shift_ranges(shift_sheet_version_id,sector_id,shift_name,starts_at,ends_at,day_of_week)
          values (${old!.id},${fixture.sectorId},'Dia','08:00','17:00',1) returning id`;
        const [night] = await sql<{ id: number }[]>`
          insert into sector_shift_ranges(shift_sheet_version_id,sector_id,shift_name,starts_at,ends_at,day_of_week)
          values (${current!.id},${fixture.sectorId},'Madrugada','22:00','06:00',1) returning id`;
        const incomplete: string[] = [];
        for (let index = 0; index < 20; index++) {
          const complete = index < 10;
          const startedAt = complete ? "2050-01-01T12:00:00Z" : "2050-01-02T02:00:00Z";
          const [session] = await sql<{ id: string }[]>`
            insert into submission_sessions(sector_id,form_version_id,shift_sheet_version_id,shift_range_id,
              started_at,last_activity_at,ended_at,status,capability_hash)
            values (${fixture.sectorId},${form!.formVersionId},${complete ? old!.id : current!.id},
              ${complete ? day!.id : night!.id},${startedAt},${startedAt},
              ${complete ? startedAt : null},${complete ? "complete" : "incomplete"},${randomBytes(32)}) returning id`;
          if (!complete) incomplete.push(session!.id);
          for (const [question, score] of [[normal, complete ? 5 : 1], [nps, complete ? 10 : 0]] as const) {
            await sql`insert into submission_form_answers(session_id,form_version_id,question_id,question_version_id,status,score)
              values (${session!.id},${form!.formVersionId},${question.questionId},${question.questionVersionId},'answered',${score})`;
          }
        }

        const repository = new AnalyticsRepository(sql);
        const analytics = new AnalyticsService(repository);
        const wall = new TvWallService(sql, repository);
        const actor = { userId: fixture.adminId, sessionId: randomUUID(), role: "superuser" as const, mustChangePassword: false };
        const manager = { ...actor, userId: fixture.managerId, role: "sector_manager" as const };
        const filter = { from: "2050-01-01T03:00:00Z", to: "2050-01-02T03:00:00Z", sectorId: fixture.sectorId };
        const dashboard = await analytics.dashboard(actor, filter);
        const [heatmap] = await analytics.heatmap(actor, filter);
        expect(dashboard.sessions).toMatchObject({ started: 20, complete: 10, incomplete: 10, completionRate: 50 });
        expect(heatmap).toMatchObject({ sectorId: fixture.sectorId, started: 20, completed: 10,
          completionRate: 50, satisfactionMean: 3, npsMean: 5, responses: 20, npsResponses: 20 });
        expect(dashboard.distribution.filter(row => !row.is_nps)).toEqual([
          { is_nps: false, score: 1, responses: 10 }, { is_nps: false, score: 5, responses: 10 },
        ]);
        expect(dashboard.nps).toMatchObject({ responses: 20, detractors: 10, passives: 0, promoters: 10, value: 0 });
        expect(dashboard.daily).toEqual([{ day: "2050-01-01", started: 20, complete: 10 }]);
        expect(dashboard.shifts).toEqual(expect.arrayContaining([expect.objectContaining({ id: day!.id, name: "Dia", completed: 10 })]));
        expect((await analytics.dashboard(actor, { ...filter, shiftName: "Dia" })).sessions)
          .toMatchObject({ started: 10, complete: 10, completionRate: 100 });
        expect((await analytics.dashboard(actor, { ...filter, shiftName: "Madrugada" })).sessions)
          .toMatchObject({ started: 10, complete: 0, completionRate: 0 });
        expect((await analytics.dashboard(actor, { ...filter, shiftRangeId: day!.id })).sessions.started).toBe(10);
        await expect(analytics.dashboard(manager, { from: filter.from, to: filter.to,
          sectorIds: [fixture.sectorId, fixture.otherSectorId] })).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect((await analytics.dashboard(manager, filter)).sessions.started).toBe(20);

        await wall.configure({ sectorIds: [fixture.sectorId], indicators: ["completionRate", "npsMean", "npsGroups"],
          periodDays: 1, refreshSeconds: 30 });
        const now = new Date("2050-01-02T03:00:00Z");
        expect(await wall.display(now)).toEqual({ periodDays: 1, refreshSeconds: 30, indicators: [
          { id: "completionRate", value: 50, status: "available" }, { id: "npsMean", value: 5, status: "available" },
          { id: "npsGroups", value: { promoters: 50, passives: 0, detractors: 50 }, status: "available" },
        ] });
        const publicResponse = await request(createApp({ NODE_ENV: "test" } as AppConfig, {
          authService: {} as AuthService,
          tvWallService: { display: () => wall.display(now) } as TvWallService,
        })).get("/api/public/tv-wall").expect(200);
        expect(publicResponse.body.data.indicators).toEqual([
          { id: "completionRate", value: 50, status: "available" },
          { id: "npsMean", value: 5, status: "available" },
          { id: "npsGroups", value: { promoters: 50, passives: 0, detractors: 50 }, status: "available" },
        ]);

        await sql`update submission_form_answers set score=7 where session_id=${incomplete[0]} and question_id=${nps.questionId}`;
        expect((await repository.wallMetrics({ from: new Date(now.getTime() - 86_400_000).toISOString(),
          to: now.toISOString() }, [fixture.sectorId])).npsMean).toBe(5.35);
        expect((await new TvWallService(sql, repository).display(now)).indicators).toEqual([
          { id: "completionRate", value: 50, status: "available" },
          { id: "npsMean", value: 5.4, status: "available" },
          { id: "npsGroups", value: { promoters: 50, passives: 5, detractors: 45 }, status: "available" },
        ]);
        await sql`update submission_form_answers set score=0 where session_id=${incomplete[0]} and question_id=${nps.questionId}`;

        await sql`update submission_form_answers set score=5 where session_id=any(${incomplete}::uuid[]) and question_id=${normal.questionId}`;
        await sql`update submission_form_answers set score=10 where session_id=any(${incomplete}::uuid[]) and question_id=${nps.questionId}`;
        await sql`update submission_sessions set status='complete',ended_at=last_activity_at where id=any(${incomplete}::uuid[])`;
        expect((await analytics.dashboard(actor, filter)).sessions.completionRate).toBe(100);
        expect((await wall.display(new Date(now.getTime() + 1_000))).indicators[0]!.value).toBe(50);
        const refreshed = await wall.display(new Date(now.getTime() + 31_000));
        expect(refreshed.indicators).toEqual([
          { id: "completionRate", value: 100, status: "available" }, { id: "npsMean", value: 10, status: "available" },
          { id: "npsGroups", value: { promoters: 100, passives: 0, detractors: 0 }, status: "available" },
        ]);
        expect(JSON.stringify(refreshed)).not.toMatch(/email|password|patient|phone|question|sectorId|sessionId/);
        await sql`update submission_sessions set status='incomplete',ended_at=null
          where sector_id=${fixture.sectorId} and started_at>=${filter.from}::timestamptz and started_at<${filter.to}::timestamptz`;
        expect((await analytics.dashboard(actor, filter)).sessions).toMatchObject({ started: 20, complete: 0 });
        expect((await wall.display(new Date(now.getTime() + 62_000))).indicators[0]!.value).toBe(0);

        await wall.configure({ sectorIds: [fixture.otherSectorId], indicators: ["completionRate", "npsMean", "npsGroups"],
          periodDays: 1, refreshSeconds: 30 });
        expect((await analytics.heatmap(actor, { ...filter, sectorId: fixture.otherSectorId }))[0]).toMatchObject({
          started: 0, completed: 0, satisfactionMean: null, npsMean: null, completionRate: null,
        });
        expect((await wall.display(now)).indicators).toEqual([
          { id: "completionRate", value: null, status: "no_data" }, { id: "npsMean", value: null, status: "no_data" }, { id: "npsGroups", value: null, status: "no_data" },
        ]);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await admin.end({ timeout: 5 });
      await fixture.cleanup();
    }
  });
});
