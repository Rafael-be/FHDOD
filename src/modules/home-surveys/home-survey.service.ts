import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type postgres from "postgres";
import type { AuthIdentity } from "../auth/auth.service.js";
import { DomainError } from "../../shared/core.js";

const HOURS_48 = 48 * 60 * 60 * 1000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const iso = (value: Date | string) => new Date(value).toISOString();
export interface HomeQuestion { id: number; sectorId: number; sectorName: string; formVersionId: number; questionId: number; questionVersionId: number; text: string; position: number; isNps: boolean; questionKind: "sector" | "standard"; }
export interface HomeAnswer { questionId: number; status: "answered" | "skipped"; score: number | null; }
interface InviteRow { id: string; campaignId: string; tokenCiphertext: string; createdAt: Date | string; sentAt: Date | string | null; expiresAt: Date | string | null; respondedAt: Date | string | null; revokedAt: Date | string | null; }
interface CampaignRow { id: string; name: string; createdAt: Date | string; sectorIds: number[]; }

export class HomeSurveyService {
  private readonly key: Buffer;
  constructor(private readonly sql: postgres.Sql, secret: string, private readonly now: () => Date = () => new Date()) {
    this.key = createHash("sha256").update(`fhdod-home-survey:${secret}`).digest();
  }
  private encrypt(token: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
  }
  private decrypt(value: string): string {
    const [iv, tag, body] = value.split(".");
    if (!iv || !tag || !body) throw new Error("Convite criptografado inválido.");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  }
  private async allowed(sql: postgres.Sql, actor: AuthIdentity, ids: number[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length || unique.length !== ids.length) throw new DomainError("VALIDATION_ERROR", "Selecione setores únicos.", 400);
    const rows = await sql<{ id: number }[]>`select s.id from sectors s where s.id=any(${unique}::int[]) and s.deleted_at is null
      and (${actor.role === "superuser"} or exists(select 1 from user_sector_assignments a
        where a.user_id=${actor.userId} and a.sector_id=s.id and a.unassigned_at is null))`;
    if (rows.length !== unique.length) throw new DomainError("FORBIDDEN", "Setor inexistente ou fora do seu escopo.", 403);
  }
  private async campaign(sql: postgres.Sql, actor: AuthIdentity, id: string): Promise<CampaignRow> {
    const [row] = await sql<CampaignRow[]>`select c.id,c.name,c.created_at as "createdAt",
      array_agg(cs.sector_id order by cs.sector_id) as "sectorIds"
      from home_survey_campaigns c join home_survey_campaign_sectors cs on cs.campaign_id=c.id
      where c.id=${id} group by c.id`;
    if (!row) throw new DomainError("NOT_FOUND", "Campanha não encontrada.", 404);
    await this.allowed(sql, actor, row.sectorIds);
    return row;
  }
  private async questions(sql: postgres.Sql, campaignId: string): Promise<HomeQuestion[]> {
    return sql<HomeQuestion[]>`select q.id,q.sector_id as "sectorId",s.name as "sectorName",
      q.form_version_id as "formVersionId",q.question_id as "questionId",q.question_version_id as "questionVersionId",
      q.text,q.position,q.is_nps as "isNps",q.question_kind as "questionKind"
      from home_survey_questions q join sectors s on s.id=q.sector_id
      where q.campaign_id=${campaignId} order by s.name,q.sector_id,q.position`;
  }
  async listCampaigns(actor: AuthIdentity) {
    const rows = await this.sql<CampaignRow[]>`select c.id,c.name,c.created_at as "createdAt",
      array_agg(cs.sector_id order by cs.sector_id) as "sectorIds"
      from home_survey_campaigns c join home_survey_campaign_sectors cs on cs.campaign_id=c.id
      group by c.id order by c.created_at desc`;
    if (actor.role === "superuser") return rows;
    const allowed = await this.sql<{ sectorId: number }[]>`select a.sector_id as "sectorId" from user_sector_assignments a
      join sectors s on s.id=a.sector_id where a.user_id=${actor.userId} and a.unassigned_at is null and s.deleted_at is null`;
    const scope = new Set(allowed.map(row => row.sectorId));
    return rows.filter(row => row.sectorIds.every(id => scope.has(id)));
  }
  async createCampaign(actor: AuthIdentity, input: { name: string; sectorIds: number[]; questions?: { sectorId: number; questionId: number; questionVersionId: number }[] }) {
    return this.sql.begin(async tx => {
      const sql = tx as unknown as postgres.Sql;
      await this.allowed(sql, actor, input.sectorIds);
      const id = randomUUID(), createdAt = this.now().toISOString();
      await sql`insert into home_survey_campaigns(id,name,created_by_user_id,created_at)
        values (${id},${input.name.trim()},${actor.userId},${createdAt})`;
      for (const sectorId of input.sectorIds) {
        const [form] = await sql<{ formVersionId: number }[]>`select c.form_version_id as "formVersionId"
          from sector_current_forms c where c.sector_id=${sectorId} and c.form_version_id is not null`;
        if (!form) throw new DomainError("FORM_NOT_PUBLISHED", "Todos os setores precisam ter formulário publicado.", 409);
        const questions = await sql<{ questionId: number; questionVersionId: number; text: string; position: number; isNps: boolean; questionKind: "sector" | "standard" }[]>`
          select question_id as "questionId",question_version_id as "questionVersionId",text,position,
            is_nps as "isNps",question_kind as "questionKind"
          from submission_form_questions where form_version_id=${form.formVersionId} order by position`;
        const selected = input.questions ? questions.filter(q => input.questions!.some(item => item.sectorId === sectorId && item.questionId === q.questionId && item.questionVersionId === q.questionVersionId)) : questions;
        if (selected.filter(q => q.isNps).length !== 1 || !selected.some(q => q.questionKind === "standard" && !q.isNps))
          throw new DomainError("FORM_INCOMPLETE", "Cada setor precisa de uma pergunta NPS e uma pergunta padrão.", 400);
        if (input.questions && input.questions.filter(q => q.sectorId === sectorId).length !== selected.length)
          throw new DomainError("VALIDATION_ERROR", "Seleção contém pergunta inválida ou duplicada.", 400);
        await sql`insert into home_survey_campaign_sectors(campaign_id,sector_id,form_version_id)
          values (${id},${sectorId},${form.formVersionId})`;
        for (const [index, q] of selected.entries()) await sql`
          insert into home_survey_questions(campaign_id,sector_id,form_version_id,question_id,question_version_id,text,position,is_nps,question_kind)
          values (${id},${sectorId},${form.formVersionId},${q.questionId},${q.questionVersionId},${q.text},${index+1},${q.isNps},${q.questionKind}::question_kind)`;
      }
      if (input.questions?.some(q => !input.sectorIds.includes(q.sectorId))) throw new DomainError("VALIDATION_ERROR", "Pergunta fora dos setores selecionados.", 400);
      return { id, name: input.name.trim(), sectorIds: input.sectorIds, createdAt };
    });
  }
  async campaignDetail(actor: AuthIdentity, id: string) {
    const campaign = await this.campaign(this.sql, actor, id);
    return { ...campaign, questions: await this.questions(this.sql, id) };
  }
  private status(invite: InviteRow): "generated" | "sent" | "responded" | "expired" | "revoked" {
    if (invite.revokedAt) return "revoked";
    if (invite.respondedAt) return "responded";
    if (!invite.sentAt) return "generated";
    return invite.expiresAt && new Date(invite.expiresAt).getTime() <= this.now().getTime() ? "expired" : "sent";
  }
  private publicInvite(invite: InviteRow) {
    return { id: invite.id, campaignId: invite.campaignId, token: this.decrypt(invite.tokenCiphertext), status: this.status(invite),
      createdAt: iso(invite.createdAt), sentAt: invite.sentAt ? iso(invite.sentAt) : null,
      expiresAt: invite.expiresAt ? iso(invite.expiresAt) : null,
      respondedAt: invite.respondedAt ? iso(invite.respondedAt) : null, revokedAt: invite.revokedAt ? iso(invite.revokedAt) : null };
  }
  async createInvites(actor: AuthIdentity, campaignId: string, count: number) {
    return this.sql.begin(async tx => {
      const sql = tx as unknown as postgres.Sql;
      await this.campaign(sql, actor, campaignId);
      const invites = [];
      for (let i=0;i<count;i++) {
        const id = randomUUID(), token = randomBytes(32).toString("base64url"), createdAt = this.now().toISOString();
        await sql`insert into home_survey_invites(id,campaign_id,token_hash,token_ciphertext,created_by_user_id,created_at)
          values (${id},${campaignId},${hash(token)},${this.encrypt(token)},${actor.userId},${createdAt})`;
        invites.push({ id, campaignId, token, status: "generated" as const, createdAt, sentAt: null, expiresAt: null, respondedAt: null, revokedAt: null });
      }
      return invites;
    });
  }
  async listInvites(actor: AuthIdentity, campaignId: string) {
    await this.campaign(this.sql, actor, campaignId);
    const rows = await this.sql<InviteRow[]>`select id,campaign_id as "campaignId",token_ciphertext as "tokenCiphertext",
      created_at as "createdAt",sent_at as "sentAt",expires_at as "expiresAt",responded_at as "respondedAt",revoked_at as "revokedAt"
      from home_survey_invites where campaign_id=${campaignId} order by created_at desc`;
    return rows.map(row => this.publicInvite(row));
  }
  private async inviteForAdmin(sql: postgres.Sql, actor: AuthIdentity, id: string) {
    const [invite] = await sql<InviteRow[]>`select id,campaign_id as "campaignId",token_ciphertext as "tokenCiphertext",
      created_at as "createdAt",sent_at as "sentAt",expires_at as "expiresAt",responded_at as "respondedAt",revoked_at as "revokedAt"
      from home_survey_invites where id=${id} for update`;
    if (!invite) throw new DomainError("NOT_FOUND", "Convite não encontrado.", 404);
    await this.campaign(sql, actor, invite.campaignId);
    return invite;
  }
  async markSent(actor: AuthIdentity, id: string) {
    return this.sql.begin(async tx => {
      const sql = tx as unknown as postgres.Sql;
      const invite = await this.inviteForAdmin(sql, actor, id);
      if (this.status(invite) !== "generated") throw new DomainError("INVITE_STATE", "Somente um convite gerado pode ser marcado como enviado.", 409);
      const now = this.now(), expires = new Date(now.getTime()+HOURS_48);
      const [updated] = await sql<InviteRow[]>`update home_survey_invites set sent_at=${now.toISOString()},expires_at=${expires.toISOString()}
        where id=${id} returning id,campaign_id as "campaignId",token_ciphertext as "tokenCiphertext",created_at as "createdAt",
          sent_at as "sentAt",expires_at as "expiresAt",responded_at as "respondedAt",revoked_at as "revokedAt"`;
      return this.publicInvite(updated!);
    });
  }
  async revoke(actor: AuthIdentity, id: string) {
    return this.sql.begin(async tx => {
      const sql = tx as unknown as postgres.Sql;
      const invite = await this.inviteForAdmin(sql, actor, id);
      if (invite.respondedAt) throw new DomainError("INVITE_STATE", "Convite já respondido.", 409);
      if (invite.revokedAt) return this.publicInvite(invite);
      const [updated] = await sql<InviteRow[]>`update home_survey_invites set revoked_at=${this.now().toISOString()}
        where id=${id} returning id,campaign_id as "campaignId",token_ciphertext as "tokenCiphertext",created_at as "createdAt",
          sent_at as "sentAt",expires_at as "expiresAt",responded_at as "respondedAt",revoked_at as "revokedAt"`;
      return this.publicInvite(updated!);
    });
  }
  private async inviteByToken(sql: postgres.Sql, token: string, lock = false) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new DomainError("INVITE_INVALID", "Link inválido.", 404);
    const rows = await sql<InviteRow[]>`select id,campaign_id as "campaignId",token_ciphertext as "tokenCiphertext",
      created_at as "createdAt",sent_at as "sentAt",expires_at as "expiresAt",responded_at as "respondedAt",revoked_at as "revokedAt"
      from home_survey_invites where token_hash=${hash(token)} ${lock ? sql`for update` : sql``}`;
    const invite = rows[0];
    if (!invite) throw new DomainError("INVITE_INVALID", "Link inválido.", 404);
    const status = this.status(invite);
    if (status === "generated") throw new DomainError("INVITE_NOT_SENT", "Este convite ainda não foi enviado.", 403);
    if (status === "revoked") throw new DomainError("INVITE_REVOKED", "Este convite foi revogado.", 410);
    if (status === "expired") throw new DomainError("INVITE_EXPIRED", "Este link expirou.", 410);
    if (status === "responded") throw new DomainError("INVITE_RESPONDED", "Esta avaliação já foi concluída.", 409);
    return invite;
  }
  async publicForm(token: string) {
    const invite = await this.inviteByToken(this.sql, token);
    const [campaign] = await this.sql<{ name: string }[]>`select name from home_survey_campaigns where id=${invite.campaignId}`;
    return { campaignName: campaign!.name, expiresAt: iso(invite.expiresAt!), questions: await this.questions(this.sql, invite.campaignId) };
  }
  async submit(token: string, answers: HomeAnswer[]) {
    return this.sql.begin(async tx => {
      const sql = tx as unknown as postgres.Sql;
      const invite = await this.inviteByToken(sql, token, true);
      const questions = await this.questions(sql, invite.campaignId);
      const byId = new Map(answers.map(answer => [answer.questionId, answer]));
      if (answers.length !== questions.length || byId.size !== questions.length)
        throw new DomainError("INVALID_ANSWER", "Responda todas as perguntas.", 400);
      for (const q of questions) {
        const answer = byId.get(q.id);
        if (!answer || (answer.status === "skipped" && (q.isNps || q.questionKind === "standard" || answer.score !== null))
          || (answer.status === "answered" && (!Number.isInteger(answer.score) || answer.score! < (q.isNps ? 0 : 1) || answer.score! > (q.isNps ? 10 : 5))))
          throw new DomainError("INVALID_ANSWER", "Resposta inválida para o formulário.", 400);
      }
      const id = randomUUID(), completedAt = this.now().toISOString();
      await sql`insert into home_survey_responses(id,invite_id,campaign_id,completed_at) values (${id},${invite.id},${invite.campaignId},${completedAt})`;
      for (const q of questions) {
        const answer = byId.get(q.id)!;
        await sql`insert into home_survey_answers(response_id,question_id,campaign_id,status,score)
          values (${id},${q.id},${invite.campaignId},${answer.status}::answer_status,${answer.score})`;
      }
      await sql`update home_survey_invites set responded_at=${completedAt} where id=${invite.id}`;
      return { status: "responded" as const, completedAt };
    });
  }
  async statistics(actor: AuthIdentity, campaignId: string, sectorId?: number) {
    const campaign = await this.campaign(this.sql, actor, campaignId);
    if (sectorId && !campaign.sectorIds.includes(sectorId)) throw new DomainError("FORBIDDEN", "Setor fora da campanha.", 403);
    const now = this.now().toISOString();
    const [counts] = await this.sql<{ generated: number; sent: number; awaiting: number; responded: number; expired: number; revoked: number }[]>`
      select count(*)::int as generated,count(*) filter(where sent_at is not null)::int as sent,
        count(*) filter(where sent_at is not null and responded_at is null and revoked_at is null and expires_at>${now})::int as awaiting,
        count(*) filter(where responded_at is not null)::int as responded,
        count(*) filter(where sent_at is not null and responded_at is null and revoked_at is null and expires_at<=${now})::int as expired,
        count(*) filter(where revoked_at is not null)::int as revoked
      from home_survey_invites where campaign_id=${campaignId}`;
    const bySector = await this.sql<{ sectorId: number; sectorName: string; responses: number; satisfactionMean: number | null; npsMean: number | null; npsIndex: number | null }[]>`
      select q.sector_id as "sectorId",s.name as "sectorName",count(distinct r.id)::int as responses,
        avg(a.score) filter(where not q.is_nps and a.status='answered')::float8 as "satisfactionMean",
        avg(a.score) filter(where q.is_nps and a.status='answered')::float8 as "npsMean",
        (100.0*(count(*) filter(where q.is_nps and a.status='answered' and a.score>=9)-
          count(*) filter(where q.is_nps and a.status='answered' and a.score<=6))/
          nullif(count(*) filter(where q.is_nps and a.status='answered'),0))::float8 as "npsIndex"
      from home_survey_campaign_sectors cs join sectors s on s.id=cs.sector_id
      left join home_survey_questions q on q.campaign_id=cs.campaign_id and q.sector_id=cs.sector_id
      left join home_survey_answers a on a.question_id=q.id and a.status='answered'
      left join home_survey_responses r on r.id=a.response_id
      where cs.campaign_id=${campaignId} and (${sectorId ?? null}::int is null or cs.sector_id=${sectorId ?? null})
      group by q.sector_id,s.name order by s.name`;
    const distribution = await this.sql<{ questionId: number; sectorId: number; text: string; isNps: boolean; score: number; responses: number }[]>`
      select q.id as "questionId",q.sector_id as "sectorId",q.text,q.is_nps as "isNps",a.score,
        count(*)::int as responses from home_survey_questions q
      join home_survey_answers a on a.question_id=q.id and a.status='answered'
      where q.campaign_id=${campaignId} and (${sectorId ?? null}::int is null or q.sector_id=${sectorId ?? null})
      group by q.id,q.sector_id,q.text,q.is_nps,a.score order by q.sector_id,q.position,a.score`;
    const evolution = await this.sql<{ day: string; responses: number }[]>`
      select (r.completed_at at time zone 'America/Sao_Paulo')::date::text as day,count(distinct r.id)::int as responses
      from home_survey_responses r join home_survey_invites i on i.id=r.invite_id
      join home_survey_answers a on a.response_id=r.id join home_survey_questions q on q.id=a.question_id
      where i.campaign_id=${campaignId} and (${sectorId ?? null}::int is null or q.sector_id=${sectorId ?? null})
      group by 1 order by 1`;
    return { campaignId, sectorId: sectorId ?? null, counts: { ...counts!, responseRate: counts!.sent ? 100 * counts!.responded / counts!.sent : null }, bySector, distribution, evolution };
  }
}
