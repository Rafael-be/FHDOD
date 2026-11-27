import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { HomeSurveyService } from "../../src/modules/home-surveys/home-survey.service.js";
import { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";
import { createFormFixture } from "../helpers/form-fixture.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const adminUrl = testDatabaseUrl(), runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;
integration("48-hour home surveys on a disposable PostgreSQL", () => {
  test("separates campaigns, invitations and responses from in-hospital analytics", async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    const fixture = await createFormFixture(adminUrl!, runtimeUrl!);
    const sql = postgres(runtimeUrl!, { max: 3, prepare: false });
    const adminSql = postgres(adminUrl!, { max: 1, prepare: false });
    let now = new Date("2050-01-01T12:00:00Z");
    const service = new HomeSurveyService(sql, "test-secret-that-is-long-enough-1234", () => now);
    const admin = { userId: fixture.adminId, role: "superuser" as const, sessionId: "test", mustChangePassword: false };
    const manager = { ...admin, userId: fixture.managerId, role: "sector_manager" as const };
    try {
      const analytics = new AnalyticsRepository(sql);
      const period = { from: "2050-01-01T00:00:00Z", to: "2050-01-10T00:00:00Z" };
      const before = await analytics.dashboard(period, null);
      await expect(service.createCampaign(manager, { name: "Não autorizado", sectorIds: [fixture.sectorId, fixture.otherSectorId] }))
        .rejects.toMatchObject({ code: "FORBIDDEN" });
      const campaign = await service.createCampaign(admin, { name: "Avaliação domiciliar", sectorIds: [fixture.sectorId, fixture.otherSectorId] });
      expect(campaign.sectorIds).toHaveLength(2);
      expect(await service.listCampaigns(manager)).not.toContainEqual(expect.objectContaining({ id: campaign.id }));
      await expect(service.campaignDetail(manager, campaign.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
      const detail = await service.campaignDetail(admin, campaign.id);
      expect(new Set(detail.questions.map(q => q.sectorId))).toEqual(new Set([fixture.sectorId, fixture.otherSectorId]));
      expect(detail.questions.filter(q => q.isNps)).toHaveLength(2);
      const [first, second, third] = await service.createInvites(admin, campaign.id, 3);
      expect(first!.token).toHaveLength(43);
      const [stored] = await adminSql`select token_hash,token_ciphertext from home_survey_invites where id=${first!.id}`;
      expect(stored.token_hash).not.toContain(first!.token);
      expect(stored.token_ciphertext).not.toContain(first!.token);
      await expect(service.publicForm(first!.token)).rejects.toMatchObject({ code: "INVITE_NOT_SENT" });
      const sent = await service.markSent(admin, first!.id);
      expect(new Date(sent.expiresAt!).getTime() - new Date(sent.sentAt!).getTime()).toBe(48 * 60 * 60 * 1000);
      expect((await service.publicForm(first!.token)).questions).toHaveLength(detail.questions.length);
      const answers = detail.questions.map(q => ({ questionId: q.id, status: "answered" as const, score: q.isNps ? 9 : 4 }));
      await expect(service.submit(first!.token, answers.slice(1))).rejects.toMatchObject({ code: "INVALID_ANSWER" });
      expect(await service.submit(first!.token, answers)).toMatchObject({ status: "responded" });
      await expect(service.submit(first!.token, answers)).rejects.toMatchObject({ code: "INVITE_RESPONDED" });
      const secondCampaign = await service.createCampaign(admin, { name: "Outra campanha", sectorIds: [fixture.sectorId] });
      const secondDetail = await service.campaignDetail(admin, secondCampaign.id);
      const [otherInvite] = await service.createInvites(admin, secondCampaign.id, 1);
      const otherSectorQuestion = detail.questions.find(q => q.sectorId === fixture.otherSectorId)!;
      await expect(sql`insert into home_survey_questions
        (campaign_id,sector_id,form_version_id,question_id,question_version_id,text,position,is_nps,question_kind)
        values (${campaign.id},${fixture.sectorId},${otherSectorQuestion.formVersionId},${otherSectorQuestion.questionId},
          ${otherSectorQuestion.questionVersionId},${otherSectorQuestion.text},999,${otherSectorQuestion.isNps},${otherSectorQuestion.questionKind}::question_kind)`)
        .rejects.toMatchObject({ code: "23503" });
      await expect(sql`insert into home_survey_questions
        (campaign_id,sector_id,form_version_id,question_id,question_version_id,text,position,is_nps,question_kind)
        values (${secondCampaign.id},${fixture.otherSectorId},${otherSectorQuestion.formVersionId},${otherSectorQuestion.questionId},
          ${otherSectorQuestion.questionVersionId},${otherSectorQuestion.text},999,${otherSectorQuestion.isNps},${otherSectorQuestion.questionKind}::question_kind)`)
        .rejects.toMatchObject({ code: "23503" });
      const [firstResponse] = await sql<{ id: string }[]>`select r.id from home_survey_responses r where r.invite_id=${first!.id}`;
      await expect(sql`insert into home_survey_answers(response_id,question_id,campaign_id,status,score)
        values (${firstResponse!.id},${secondDetail.questions[0]!.id},${campaign.id},'answered',5)`)
        .rejects.toMatchObject({ code: "23503" });
      await expect(sql`insert into home_survey_responses(id,invite_id,campaign_id)
        values (${randomUUID()},${otherInvite!.id},${campaign.id})`)
        .rejects.toMatchObject({ code: "23503" });
      await service.markSent(admin, second!.id);
      await service.revoke(admin, third!.id);
      await expect(service.publicForm(third!.token)).rejects.toMatchObject({ code: "INVITE_REVOKED" });
      now = new Date("2050-01-03T12:00:00.001Z");
      await expect(service.publicForm(second!.token)).rejects.toMatchObject({ code: "INVITE_EXPIRED" });
      await expect(service.submit(second!.token, answers)).rejects.toMatchObject({ code: "INVITE_EXPIRED" });
      const stats = await service.statistics(admin, campaign.id);
      expect(stats.counts).toMatchObject({ generated: 3, sent: 2, awaiting: 0, responded: 1, expired: 1, revoked: 1, responseRate: 50 });
      expect(stats.bySector).toEqual(expect.arrayContaining([
        expect.objectContaining({ sectorId: fixture.sectorId, responses: 1, satisfactionMean: 4, npsMean: 9, npsIndex: 100 }),
        expect.objectContaining({ sectorId: fixture.otherSectorId, responses: 1, satisfactionMean: 4, npsMean: 9, npsIndex: 100 }),
      ]));
      expect(stats.distribution.length).toBeGreaterThan(0);
      expect(stats.evolution).toEqual([{ day: "2050-01-01", responses: 1 }]);
      const after = await analytics.dashboard(period, null);
      expect(after.sessions).toEqual(before.sessions);
      expect(after.nps).toEqual(before.nps);
      const [concurrent] = await service.createInvites(admin, campaign.id, 1);
      await service.markSent(admin, concurrent!.id);
      const attempts = await Promise.allSettled([
        service.submit(concurrent!.token, answers),
        service.submit(concurrent!.token, answers),
      ]);
      expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
      expect(attempts.filter(attempt => attempt.status === "rejected")).toHaveLength(1);
      expect((await adminSql`select count(*)::int as total from home_survey_responses where invite_id=${concurrent!.id}`)[0].total).toBe(1);
      await expect(adminSql`update submission_form_questions set text='Alterado'
        where form_version_id=${detail.questions.find(q => q.sectorId===fixture.sectorId)!.formVersionId}`)
        .rejects.toThrow();
      expect((await service.campaignDetail(admin, campaign.id)).questions).toEqual(detail.questions);
    } finally {
      await adminSql`delete from home_survey_answers where response_id in (select r.id from home_survey_responses r join home_survey_invites i on i.id=r.invite_id where i.campaign_id in (select id from home_survey_campaigns where created_by_user_id=${fixture.adminId}))`;
      await adminSql`delete from home_survey_responses where invite_id in (select id from home_survey_invites where campaign_id in (select id from home_survey_campaigns where created_by_user_id=${fixture.adminId}))`;
      await adminSql`delete from home_survey_invites where campaign_id in (select id from home_survey_campaigns where created_by_user_id=${fixture.adminId})`;
      await adminSql`delete from home_survey_questions where campaign_id in (select id from home_survey_campaigns where created_by_user_id=${fixture.adminId})`;
      await adminSql`delete from home_survey_campaign_sectors where campaign_id in (select id from home_survey_campaigns where created_by_user_id=${fixture.adminId})`;
      await adminSql`delete from home_survey_campaigns where created_by_user_id=${fixture.adminId}`;
      await Promise.all([sql.end({ timeout: 5 }), adminSql.end({ timeout: 5 })]);
      await fixture.cleanup();
    }
  });
});
