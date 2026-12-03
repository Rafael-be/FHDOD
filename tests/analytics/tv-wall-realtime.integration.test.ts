import { randomBytes } from "node:crypto";
import postgres from "postgres";
import request from "supertest";
import { createApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config/env.js";
import { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";
import { TvWallService } from "../../src/modules/analytics/tv-wall.service.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";
import { createFormFixture } from "../helpers/form-fixture.js";

const adminUrl = testDatabaseUrl(), runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;

integration("TV Wall realtime on disposable PostgreSQL", () => {
  it("includes today's single NPS answer, ignores older and unconfigured sectors, and updates SSE", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const admin = postgres(adminUrl!, { max: 2 });
    const runtime = postgres(runtimeUrl!, { max: 5 });
    const service = new TvWallService(runtime, new AnalyticsRepository(runtime));
    let original: unknown;
    let server: ReturnType<ReturnType<typeof createApp>["listen"]> | undefined;
    let controller: AbortController | undefined;
    try {
      const [row] = await admin`select settings from tv_wall_configuration where id=1`;
      original = row!.settings;
      await service.configure({ indicators: ["completionRate", "npsMean", "npsGroups", "totalEvaluations", "evaluationTrend"],
        sectorIds: [fixture.sectorId], periodDays: 7, refreshSeconds: 30 });
      const now = new Date();
      const addNps = async (sectorId: number, startedAt: Date, score: number) => {
        const [form] = await admin<{ formVersionId: number }[]>`select form_version_id as "formVersionId" from sector_current_forms where sector_id=${sectorId}`;
        const [question] = await admin<{ questionId: number; versionId: number }[]>`
          select question_id as "questionId",question_version_id as "versionId"
          from submission_form_questions where form_version_id=${form!.formVersionId} and is_nps limit 1`;
        return admin.begin(async tx => {
          const [session] = await tx<{ id: string }[]>`
            insert into submission_sessions(sector_id,form_version_id,started_at,last_activity_at,ended_at,status,capability_hash)
            values (${sectorId},${form!.formVersionId},${startedAt.toISOString()},${startedAt.toISOString()},
              ${startedAt.toISOString()},'complete',${randomBytes(32)}) returning id`;
          await tx`insert into submission_form_answers(session_id,form_version_id,question_id,question_version_id,status,score)
            values (${session!.id},${form!.formVersionId},${question!.questionId},${question!.versionId},'answered',${score})`;
          return session!.id;
        });
      };
      await addNps(fixture.sectorId, new Date(now.getTime() - 7 * 86_400_000 - 60_000), 0);
      await addNps(fixture.otherSectorId, new Date(now.getTime() - 60_000), 0);
      const empty = await service.display(now);
      expect(empty).toMatchObject({ periodDays: 7, refreshSeconds: 30, indicators: [
        { id: "completionRate", value: null, status: "no_data" },
        { id: "npsMean", value: null, status: "no_data" },
        { id: "npsGroups", value: null, status: "no_data" },
        { id: "totalEvaluations", value: 0, status: "available" },
        { id: "evaluationTrend", status: "available" },
      ] });
      expect(empty.indicators[4]!.value).toEqual(expect.arrayContaining([expect.objectContaining({ count: 0 })]));

      const app = createApp({ NODE_ENV: "test" } as AppConfig, { authService: {} as AuthService, tvWallService: service });
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>(resolve => server!.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing test server address");
      const base = `http://127.0.0.1:${address.port}`;
      controller = new AbortController();
      const stream = await fetch(`${base}/api/public/tv-wall/events`, { signal: controller.signal });
      expect(stream.status).toBe(200);
      const reader = stream.body!.getReader();
      const next = async () => {
        let data = "";
        while (!data.includes("\n\n")) {
          let timeout: ReturnType<typeof setTimeout> | undefined;
          const chunk = await Promise.race([reader.read(), new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error("SSE update timed out")), 5_000);
          })]).finally(() => { if (timeout) clearTimeout(timeout); });
          if (chunk.done) throw new Error("SSE closed unexpectedly");
          data += new TextDecoder().decode(chunk.value);
        }
        return JSON.parse(data.split("data: ")[1]!.split("\n")[0]!);
      };
      expect((await next()).indicators[1]).toEqual({ id: "npsMean", value: null, status: "no_data" });
      const sessionId = await addNps(fixture.sectorId, new Date(), 10);
      const first = await next();
      expect(first).toMatchObject({ periodDays: 7, refreshSeconds: 30, indicators: [
        { id: "completionRate", value: 100, status: "available" },
        { id: "npsMean", value: 10, status: "available" },
        { id: "npsGroups", value: { promoters: 100, passives: 0, detractors: 0 }, status: "available" },
        { id: "totalEvaluations", value: 1, status: "available" },
        { id: "evaluationTrend", status: "available" },
      ] });
      expect(first.indicators[4].value.at(-1).count).toBe(1);
      expect(first.indicators[4].value.slice(0, -1).every((point: { count: number }) => point.count === 0)).toBe(true);
      expect(JSON.stringify(first)).not.toMatch(/email|patient|phone|question|sectorId|sessionId|score/);
      await admin`update submission_form_answers set score=7 where session_id=${sessionId}`;
      const neutral = await next();
      expect(neutral.indicators).toMatchObject([
        { id: "completionRate", value: 100, status: "available" },
        { id: "npsMean", value: 7, status: "available" },
        { id: "npsGroups", value: { promoters: 0, passives: 100, detractors: 0 }, status: "available" },
        { id: "totalEvaluations", value: 1, status: "available" },
        { id: "evaluationTrend", status: "available" },
      ]);
      await admin`update submission_form_answers set score=0 where session_id=${sessionId}`;
      const zero = await next();
      expect(zero.indicators[1]).toEqual({ id: "npsMean", value: 0, status: "available" });
      expect(zero.indicators[2]).toEqual({ id: "npsGroups", value: { promoters: 0, passives: 0, detractors: 100 }, status: "available" });
      const [form] = await admin<{ formVersionId: number }[]>`select form_version_id as "formVersionId" from sector_current_forms where sector_id=${fixture.sectorId}`;
      const [standard] = await admin<{ questionId: number; versionId: number }[]>`
        select question_id as "questionId",question_version_id as "versionId"
        from submission_form_questions where form_version_id=${form!.formVersionId} and not is_nps limit 1`;
      await admin.begin(async tx => {
        const [session] = await tx<{ id: string }[]>`
          insert into submission_sessions(sector_id,form_version_id,started_at,last_activity_at,status,capability_hash)
          values (${fixture.sectorId},${form!.formVersionId},${new Date().toISOString()},${new Date().toISOString()},
            'incomplete',${randomBytes(32)}) returning id`;
        await tx`insert into submission_form_answers(session_id,form_version_id,question_id,question_version_id,status,score)
          values (${session!.id},${form!.formVersionId},${standard!.questionId},${standard!.versionId},'answered',5)`;
      });
      const withIncomplete = await next();
      expect(withIncomplete.indicators[0]).toEqual({ id: "completionRate", value: 50, status: "available" });
      expect(withIncomplete.indicators[3]).toEqual({ id: "totalEvaluations", value: 1, status: "available" });
      expect(withIncomplete.indicators[4].value.at(-1).count).toBe(1);
      await request(app).get("/api/public/tv-wall").expect(200, { data: withIncomplete });
      await service.configure({ indicators: ["completionRate", "npsMean", "npsGroups", "totalEvaluations", "evaluationTrend"],
        sectorIds: [fixture.sectorId, fixture.otherSectorId], periodDays: 7, refreshSeconds: 30 });
      const both = await next();
      expect(both.indicators[3]).toEqual({ id: "totalEvaluations", value: 2, status: "available" });
      expect(both.indicators[4].value.at(-1).count).toBe(2);
      await request(app).get("/api/public/tv-wall?sectorIds=1").expect(400);
      expect((await fetch(`${base}/api/public/tv-wall/events?sectorIds=1`)).status).toBe(400);
    } finally {
      controller?.abort();
      if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
      if (original) await admin`update tv_wall_configuration set settings=${JSON.stringify(original)}::text::jsonb where id=1`;
      await Promise.all([runtime.end({ timeout: 5 }), admin.end({ timeout: 5 })]);
      await fixture.cleanup();
    }
  }, 30_000);

  it("groups completed evaluations at São Paulo midnight and keeps exact window boundaries", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const admin = postgres(adminUrl!, { max: 1 });
    const rollback = new Error("rollback TV Wall dates");
    try {
      await expect(admin.begin(async tx => {
        const [form] = await tx<{ formVersionId: number }[]>`select form_version_id as "formVersionId" from sector_current_forms where sector_id=${fixture.sectorId}`;
        const [question] = await tx<{ questionId: number; versionId: number }[]>`
          select question_id as "questionId",question_version_id as "versionId"
          from submission_form_questions where form_version_id=${form!.formVersionId} and is_nps limit 1`;
        const add = async (started: string, ended: string, sectorId = fixture.sectorId) => {
          const [session] = await tx<{ id: string }[]>`
            insert into submission_sessions(sector_id,form_version_id,started_at,last_activity_at,ended_at,status,capability_hash)
            values (${sectorId},${form!.formVersionId},${started},${ended},${ended},'complete',${randomBytes(32)}) returning id`;
          await tx`insert into submission_form_answers(session_id,form_version_id,question_id,question_version_id,status,score)
            values (${session!.id},${form!.formVersionId},${question!.questionId},${question!.versionId},'answered',10)`;
        };
        await add("2050-01-01T01:00:00Z", "2050-01-01T02:45:00Z");
        await add("2050-01-01T03:15:00Z", "2050-01-01T03:15:00Z");
        await add("2050-01-02T02:00:00Z", "2050-01-03T03:00:00Z");
        const metrics = await new AnalyticsRepository(tx as unknown as postgres.Sql).wallMetrics({
          from: "2050-01-01T02:30:00Z", to: "2050-01-03T03:00:00Z",
        }, [fixture.sectorId]);
        expect(metrics.totalEvaluations).toBe(2);
        expect(metrics.evaluationTrend).toEqual([
          { date: "2049-12-31", count: 1 }, { date: "2050-01-01", count: 1 },
          { date: "2050-01-02", count: 0 }, { date: "2050-01-03", count: 0 },
        ]);
        expect(metrics.npsMean).toBe(10);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await admin.end({ timeout: 5 });
      await fixture.cleanup();
    }
  });

  it("counts a completed evaluation with a valid non-NPS answer while NPS mean has no data", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const admin = postgres(adminUrl!, { max: 1 });
    const rollback = new Error("rollback TV Wall non-NPS answer");
    try {
      await expect(admin.begin(async tx => {
        const [form] = await tx<{ formVersionId: number }[]>`select form_version_id as "formVersionId" from sector_current_forms where sector_id=${fixture.sectorId}`;
        const [question] = await tx<{ questionId: number; versionId: number }[]>`
          select question_id as "questionId",question_version_id as "versionId"
          from submission_form_questions where form_version_id=${form!.formVersionId} and not is_nps limit 1`;
        const at = "2050-01-01T12:00:00Z";
        const [session] = await tx<{ id: string }[]>`
          insert into submission_sessions(sector_id,form_version_id,started_at,last_activity_at,ended_at,status,capability_hash)
          values (${fixture.sectorId},${form!.formVersionId},${at},${at},${at},'complete',${randomBytes(32)}) returning id`;
        await tx`insert into submission_form_answers(session_id,form_version_id,question_id,question_version_id,status,score)
          values (${session!.id},${form!.formVersionId},${question!.questionId},${question!.versionId},'answered',5)`;
        const metrics = await new AnalyticsRepository(tx as unknown as postgres.Sql).wallMetrics({
          from: "2050-01-01T03:00:00Z", to: "2050-01-02T03:00:00Z",
        }, [fixture.sectorId]);
        expect(metrics).toMatchObject({ npsMean: null, totalEvaluations: 1,
          availability: { npsMean: "no_data", totalEvaluations: "available" } });
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await admin.end({ timeout: 5 });
      await fixture.cleanup();
    }
  });
});
