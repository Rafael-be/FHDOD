import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";
import { PostgresSubmissionRepository } from "../../src/modules/submissions/submission.repository.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";
import { createFormFixture } from "../helpers/form-fixture.js";

const adminUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;

integration("dropout aggregation on disposable PostgreSQL", () => {
  it("records an explicit last question once and infers timeout from the last persisted answer", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const connection = postgres(adminUrl!, { max: 1 });
    const rollback = new Error("rollback dropout fixture");
    try {
      await expect(connection.begin(async transaction => {
        const sql = transaction as unknown as postgres.Sql;
        const [form] = await sql<{ id: number }[]>`select form_version_id as id from sector_current_forms where sector_id=${fixture.sectorId}`;
        const questions = await sql<{ questionId: number; versionId: number }[]>`
          select question_id as "questionId",question_version_id as "versionId" from submission_form_questions
          where form_version_id=${form!.id} order by position`;
        const first = questions[0]!;
        const reached = questions[1]!;
        const sessionIds = [randomUUID(), randomUUID()];
        for (const id of sessionIds) {
          await sql`insert into submission_sessions(id,sector_id,form_version_id,started_at,last_activity_at,expires_at,status,capability_hash)
            values (${id},${fixture.sectorId},${form!.id},now()-interval '10 minutes',now()-interval '10 minutes',
              now()+interval '1 hour','incomplete',decode(repeat('11',32),'hex'))`;
          await sql`insert into submission_form_answers(session_id,form_version_id,question_id,question_version_id,status,score)
            values (${id},${form!.id},${first.questionId},${first.versionId},'answered',5)`;
        }
        const submissions = new PostgresSubmissionRepository(sql);
        const now = new Date();
        const selected = { questionId: reached.questionId, questionVersionId: reached.versionId };
        await submissions.closeSession(sessionIds[0]!, now, undefined, selected);
        await submissions.closeSession(sessionIds[0]!, now, undefined, selected);
        await sql`update submission_sessions set expires_at=now()-interval '1 second' where id=${sessionIds[1]}`;
        await submissions.reconcileExpired(now);
        const analytics = new AnalyticsRepository(sql);
        const rows = await analytics.dropouts({ from: "2000-01-01T00:00:00Z", to: "2100-01-01T00:00:00Z",
          sectorIds: [fixture.sectorId] }, null);
        expect(rows).toEqual(expect.arrayContaining([
          { sectorId: fixture.sectorId, questionId: first.questionId, questionVersionId: first.versionId, count: 1 },
          { sectorId: fixture.sectorId, questionId: reached.questionId, questionVersionId: reached.versionId, count: 1 },
        ]));
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await connection.end({ timeout: 5 });
      await fixture.cleanup();
    }
  });
});
