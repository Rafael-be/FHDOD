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
      await service.configure({ indicators: ["completionRate", "nps", "npsGroups"],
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
      expect(empty).toEqual({ periodDays: 7, refreshSeconds: 30, indicators: [
        { id: "completionRate", value: null, status: "no_data" },
        { id: "nps", value: null, status: "no_data" },
        { id: "npsGroups", value: null, status: "no_data" },
      ] });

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
      expect((await next()).indicators[1]).toEqual({ id: "nps", value: null, status: "no_data" });
      const sessionId = await addNps(fixture.sectorId, new Date(), 10);
      const first = await next();
      expect(first).toEqual({ periodDays: 7, refreshSeconds: 30, indicators: [
        { id: "completionRate", value: 100, status: "available" },
        { id: "nps", value: 100, status: "available" },
        { id: "npsGroups", value: { promoters: 100, passives: 0, detractors: 0 }, status: "available" },
      ] });
      expect(JSON.stringify(first)).not.toMatch(/email|patient|phone|question|sectorId|sessionId|score/);
      await admin`update submission_form_answers set score=7 where session_id=${sessionId}`;
      const neutral = await next();
      expect(neutral.indicators).toEqual([
        { id: "completionRate", value: 100, status: "available" },
        { id: "nps", value: 0, status: "available" },
        { id: "npsGroups", value: { promoters: 0, passives: 100, detractors: 0 }, status: "available" },
      ]);
      await request(app).get("/api/public/tv-wall").expect(200, { data: neutral });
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
});
