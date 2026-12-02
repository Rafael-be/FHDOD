import type postgres from "postgres";
import { createHash } from "node:crypto";
import { withTransactionRetry } from "../../db/transaction-retry.js";

export interface QuestionRow {
  id: number;
  questionKind: "sector" | "standard";
  scope: "sector_only" | "all_sectors" | "selected_sectors";
  sectorId: number | null;
  isNps: boolean;
  displayOrder: number;
  deletedAt: Date | null;
  versionNumber: number;
  questionVersionId?: number;
  text: string;
  npsSource?: "global" | "specific";
}

export interface CatalogQuestion extends QuestionRow {
  questionVersionId: number;
  associations: Array<{ sectorId: number; source: "global" | "selected" | "specific"; active: boolean }>;
  sectorState?: "current" | "draft" | "applicable" | null;
  total: number;
}

export class QuestionsRepository {
  constructor(private readonly sql: postgres.Sql) {}

  async transaction<T>(work: (repository: QuestionsRepository) => Promise<T>): Promise<T> {
    return withTransactionRetry<T, postgres.Sql>(
      (callback) => this.sql.begin((tx) => callback(tx as unknown as postgres.Sql)) as Promise<T>,
      (tx) => work(new QuestionsRepository(tx)),
    );
  }

  async sectorAccess(userId: number, sectorId: number): Promise<boolean> {
    const rows = await this.sql<{ allowed: boolean }[]>`
      select exists(
        select 1 from sectors s
        join user_sector_assignments a on a.sector_id = s.id
        join users u on u.id = a.user_id
        where s.id = ${sectorId} and s.deleted_at is null
          and a.user_id = ${userId} and a.unassigned_at is null and u.deleted_at is null
      ) as allowed`;
    return rows[0]?.allowed ?? false;
  }

  /** Verifies that a target sector exists and is currently usable by Phase 2. */
  async activeSector(sectorId: number): Promise<boolean> {
    const rows = await this.sql<{ active: boolean }[]>`select exists(select 1 from sectors where id=${sectorId} and deleted_at is null) as active`;
    return rows[0]?.active ?? false;
  }

  /** Avoids partial inserts when a selected scope references removed or unknown sectors. */
  async activeSectorCount(sectorIds: number[]): Promise<number> {
    if (sectorIds.length === 0) return 0;
    const rows = await this.sql<{ count: number }[]>`select count(*)::int as count from sectors where id = any(${sectorIds}) and deleted_at is null`;
    return rows[0]?.count ?? 0;
  }

  async listSector(sectorId: number, includeDeleted: boolean): Promise<QuestionRow[]> {
    const deleted = includeDeleted ? this.sql`` : this.sql`and q.deleted_at is null`;
    return this.sql<QuestionRow[]>`
      select q.id,q.question_kind as "questionKind",q.scope,q.sector_id as "sectorId",q.is_nps as "isNps",
        q.display_order as "displayOrder",q.deleted_at as "deletedAt",v.version_number as "versionNumber",v.text
      from questions q join question_versions v on v.question_id=q.id and v.is_current=true
      where q.question_kind='sector' and q.sector_id=${sectorId} ${deleted}
      order by q.display_order,q.id`;
  }

  async listEffective(sectorId: number, includeDeleted: boolean): Promise<QuestionRow[]> {
    const deleted = includeDeleted ? this.sql`` : this.sql`and q.deleted_at is null`;
    return this.sql<QuestionRow[]>`
      select q.id,q.question_kind as "questionKind",q.scope,q.sector_id as "sectorId",q.is_nps as "isNps",
        case when q.is_nps then 2147483647 else coalesce(a.display_order,q.display_order) end as "displayOrder",
        q.deleted_at as "deletedAt",v.version_number as "versionNumber",v.id as "questionVersionId",v.text,
        case when q.is_nps and override.id is not null then 'specific'
             when q.is_nps and global_nps.id is not null then 'global' end as "npsSource"
      from questions q join question_versions v on v.question_id=q.id and v.is_current=true
      left join question_sector_assignments a on a.question_id=q.id and a.sector_id=${sectorId} and a.ended_at is null
      left join sector_nps_assignments override on override.question_id=q.id and override.sector_id=${sectorId} and override.ended_at is null
      left join sector_nps_assignments sector_override on sector_override.sector_id=${sectorId} and sector_override.ended_at is null
      left join questions global_nps on global_nps.is_nps=true and global_nps.scope='all_sectors' and global_nps.deleted_at is null
      where ((q.question_kind='sector' and q.sector_id=${sectorId})
        or (q.question_kind='standard' and q.is_nps=false and a.id is not null)
        or (q.is_nps=true and (override.id is not null or (global_nps.id=q.id and sector_override.id is null)))) ${deleted}
      order by q.is_nps, "displayOrder", q.id`;
  }

  /** Administrative catalogue: current version and active associations in one paginated query. */
  async listCatalog(input: { type?: "standard" | "nps"; state?: "active" | "inactive"; scope?: "all_sectors" | "selected_sectors"; sectorId?: number; limit: number; offset: number }): Promise<CatalogQuestion[]> {
    const type = input.type === "nps" ? this.sql`and q.is_nps=true` : input.type === "standard" ? this.sql`and q.is_nps=false and q.question_kind='standard'` : this.sql`and q.question_kind='standard'`;
    const state = input.state === "active" ? this.sql`and q.deleted_at is null` : input.state === "inactive" ? this.sql`and q.deleted_at is not null` : this.sql``;
    const scope = input.scope ? this.sql`and q.scope=${input.scope}` : this.sql``;
    const sector = input.sectorId === undefined ? this.sql`` : this.sql`and (
      (q.is_nps=true and (q.scope='all_sectors' or exists(select 1 from sector_nps_assignments n where n.question_id=q.id and n.sector_id=${input.sectorId})))
      or (q.is_nps=false and exists(select 1 from question_sector_assignments a where a.question_id=q.id and a.sector_id=${input.sectorId}))
    )`;
    const sectorState = input.sectorId === undefined ? this.sql`null::text` : this.sql`case
      when exists(select 1 from sector_current_forms c join submission_form_questions fq on fq.form_version_id=c.form_version_id where c.sector_id=${input.sectorId} and fq.question_id=q.id) then 'current'
      when exists(select 1 from submission_form_drafts d join submission_form_draft_questions dq on dq.draft_id=d.id where d.sector_id=${input.sectorId} and dq.question_id=q.id) then 'draft'
      else 'applicable' end`;
    return this.sql<CatalogQuestion[]>`
      select q.id,q.question_kind as "questionKind",q.scope,q.sector_id as "sectorId",q.is_nps as "isNps",q.display_order as "displayOrder",q.deleted_at as "deletedAt",v.version_number as "versionNumber",v.id as "questionVersionId",v.text,
        ${sectorState} as "sectorState",
        coalesce(assoc.items,'[]'::jsonb) as associations, count(*) over()::int as total
      from questions q join question_versions v on v.question_id=q.id and v.is_current=true
      left join lateral (
        select jsonb_agg(jsonb_build_object('sectorId',x.sector_id,'source',x.assignment_source,'active',x.ended_at is null) order by x.sector_id,x.assigned_at desc) as items
        from (
          select sector_id,assignment_source::text as assignment_source,assigned_at,ended_at from question_sector_assignments where question_id=q.id
          union all
          select sector_id,assignment_source::text as assignment_source,assigned_at,ended_at from sector_nps_assignments where question_id=q.id
        ) x
      ) assoc on true
      where true ${type} ${state} ${scope} ${sector}
      order by q.is_nps,q.deleted_at nulls first,q.created_at desc,q.id desc
      limit ${input.limit} offset ${input.offset}`;
  }

  async catalogQuestion(id: number): Promise<CatalogQuestion | null> {
    const direct = await this.sql<CatalogQuestion[]>`
      select q.id,q.question_kind as "questionKind",q.scope,q.sector_id as "sectorId",q.is_nps as "isNps",q.display_order as "displayOrder",q.deleted_at as "deletedAt",v.version_number as "versionNumber",v.id as "questionVersionId",v.text,
        coalesce(assoc.items,'[]'::jsonb) as associations, 1::int as total
      from questions q join question_versions v on v.question_id=q.id and v.is_current=true
      left join lateral (select jsonb_agg(jsonb_build_object('sectorId',x.sector_id,'source',x.assignment_source,'active',x.ended_at is null) order by x.sector_id,x.assigned_at desc) as items from (
        select sector_id,assignment_source::text as assignment_source,assigned_at,ended_at from question_sector_assignments where question_id=q.id and ended_at is null
        union all select sector_id,assignment_source::text as assignment_source,assigned_at,ended_at from sector_nps_assignments where question_id=q.id and ended_at is null
      ) x) assoc on true
      where q.id=${id} and q.question_kind='standard'`;
    return direct[0] ?? null;
  }

  async createStandard(text: string, scope: "all_sectors" | "selected_sectors", sectorIds: number[], actorId: number): Promise<QuestionRow> {
    const rows = await this.sql<QuestionRow[]>`
      insert into questions(question_kind,scope,sector_id,is_nps,display_order,created_by_user_id)
      values ('standard',${scope},null,false,1,${actorId})
      returning id,question_kind as "questionKind",scope,sector_id as "sectorId",is_nps as "isNps",display_order as "displayOrder",deleted_at as "deletedAt",1 as "versionNumber",${text}::text as text`;
    const question = rows[0]!;
    await this.sql`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id) values(${question.id},1,${text},true,${actorId})`;
    await this.sql`select pg_advisory_xact_lock(912004, id) from sectors where deleted_at is null ${scope === "selected_sectors" ? this.sql`and id = any(${sectorIds})` : this.sql``}`;
    const targets = scope === "all_sectors"
      ? this.sql`where s.deleted_at is null`
      : this.sql`where s.id = any(${sectorIds}) and s.deleted_at is null`;
    const inserted = await this.sql<{ id: number }[]>`
      insert into question_sector_assignments(question_id,sector_id,assignment_source,display_order,assigned_by_user_id)
      select ${question.id},s.id,${scope === "all_sectors" ? "global" : "selected"},greatest(coalesce(max(a.display_order),0),coalesce((select max(local.display_order) from questions local where local.question_kind='sector' and local.sector_id=s.id),0))+1,${actorId}
      from sectors s
      left join question_sector_assignments a on a.sector_id=s.id
      ${targets}
      group by s.id
      returning id`;
    if (inserted.length !== (scope === "all_sectors" ? inserted.length : new Set(sectorIds).size)) throw new Error("Invalid standard question sector scope");
    await this.publishNewStandardToCurrentForms(question.id, scope === "all_sectors"
      ? (await this.sql<{ id: number }[]>`select id from sectors where deleted_at is null`).map((row) => row.id)
      : [...new Set(sectorIds)]);
    return question;
  }

  /** Adds a newly published standard question only to already valid current forms. */
  private async publishNewStandardToCurrentForms(questionId: number, sectorIds: number[]): Promise<void> {
    const [questionVersion] = await this.sql<{ id: number; text: string }[]>`
      select id,text from question_versions where question_id=${questionId} and is_current=true`;
    if (!questionVersion) return;
    for (const sectorId of sectorIds.sort((a, b) => a - b)) {
      await this.sql`select pg_advisory_xact_lock(912010, ${sectorId})`;
      const [current] = await this.sql<{ id: number; versionNumber: number }[]>`
        select f.id,f.version_number as "versionNumber"
        from sector_current_forms c join submission_form_versions f on f.id=c.form_version_id
        where c.sector_id=${sectorId}`;
      if (!current) continue;
      const existing = await this.sql`select 1 from submission_form_questions where form_version_id=${current.id} and question_id=${questionId}`;
      if (existing.length) continue;
      const currentItems = await this.sql<{ questionId: number; questionVersionId: number; position: number; questionKind: "sector" | "standard"; isNps: boolean; text: string }[]>`
        select question_id as "questionId",question_version_id as "questionVersionId",position,question_kind as "questionKind",is_nps as "isNps",text
        from submission_form_questions where form_version_id=${current.id} order by position`;
      const npsPosition = currentItems.find((item) => item.isNps)?.position;
      const insertedPosition = npsPosition ?? currentItems.length + 1;
      const nextItems = currentItems.map((item) => ({ ...item, position: item.position >= insertedPosition ? item.position + 1 : item.position }));
      nextItems.push({ questionId, questionVersionId: questionVersion.id, position: insertedPosition, questionKind: "standard", isNps: false, text: questionVersion.text });
      nextItems.sort((a, b) => a.position - b.position);
      const fingerprint = createHash("sha256").update(JSON.stringify(nextItems)).digest("hex");
      const [next] = await this.sql<{ id: number }[]>`
        insert into submission_form_versions(sector_id,version_number,fingerprint,published_at)
        values (${sectorId},${current.versionNumber + 1},${fingerprint},now()) returning id`;
      for (const item of nextItems) await this.sql`
        insert into submission_form_questions(form_version_id,question_id,question_version_id,position,question_kind,is_nps,text)
        values (${next!.id},${item.questionId},${item.questionVersionId},${item.position},${item.questionKind},${item.isNps},${item.text})`;
      await this.sql`update sector_current_forms set form_version_id=${next!.id},revision=revision+1 where sector_id=${sectorId}`;

      const [draft] = await this.sql<{ id: number }[]>`select id from submission_form_drafts where sector_id=${sectorId}`;
      if (draft) {
        const draftExisting = await this.sql`select 1 from submission_form_draft_questions where draft_id=${draft.id} and question_id=${questionId}`;
        if (!draftExisting.length) {
          const [draftNps] = await this.sql<{ position: number }[]>`select position from submission_form_draft_questions where draft_id=${draft.id} and is_nps=true order by position limit 1`;
          const draftPosition = draftNps?.position ?? ((await this.sql<{ position: number }[]>`select coalesce(max(position),0)::int as position from submission_form_draft_questions where draft_id=${draft.id}`))[0]!.position + 1;
          if (draftNps) await this.sql`update submission_form_draft_questions set position=position+1 where draft_id=${draft.id} and position >= ${draftPosition}`;
          await this.sql`insert into submission_form_draft_questions(draft_id,question_id,source_question_version_id,position,question_kind,is_nps,text)
            values (${draft.id},${questionId},${questionVersion.id},${draftPosition},'standard',false,${questionVersion.text})`;
          await this.sql`update submission_form_drafts set base_form_version_id=${next!.id},revision=revision+1,updated_at=now() where id=${draft.id}`;
        } else {
          await this.sql`update submission_form_drafts set base_form_version_id=${next!.id} where id=${draft.id}`;
        }
      }
      await this.sql`select pg_notify('fhdod_analytics_changed', ${sectorId}::text)`;
    }
  }

  async createNps(text: string, scope: "all_sectors" | "selected_sectors", sectorIds: number[], actorId: number): Promise<QuestionRow> {
    const rows = await this.sql<QuestionRow[]>`
      insert into questions(question_kind,scope,sector_id,is_nps,display_order,created_by_user_id)
      values ('standard',${scope},null,true,2147483647,${actorId})
      returning id,question_kind as "questionKind",scope,sector_id as "sectorId",is_nps as "isNps",display_order as "displayOrder",deleted_at as "deletedAt",1 as "versionNumber",${text}::text as text`;
    const question = rows[0]!;
    await this.sql`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id) values(${question.id},1,${text},true,${actorId})`;
    // Global NPS is deliberately not materialized. Only selected-sector NPS creates overrides.
    const validTargets = scope === "selected_sectors"
      ? await this.sql<{ id: number }[]>`select id from sectors where id = any(${sectorIds}) and deleted_at is null`
      : [];
    if (scope === "selected_sectors" && validTargets.length !== new Set(sectorIds).size) throw new Error("Invalid NPS sector scope");
    const targets = scope === "selected_sectors"
      ? await this.sql<{ id: number }[]>`select s.id from sectors s
          where s.id = any(${sectorIds}) and s.deleted_at is null
            and not exists (select 1 from sector_nps_assignments current_nps where current_nps.sector_id=s.id and current_nps.ended_at is null)`
      : [];
    for (const target of targets) {
      await this.sql`insert into sector_nps_assignments(sector_id,question_id,assignment_source,assigned_by_user_id) values(${target.id},${question.id},'specific',${actorId})`;
    }
    if (targets.length) await this.publishInitialNpsToCurrentForms(question.id, targets.map((target) => target.id));
    return question;
  }

  /** Publishes an initial NPS only for sectors without an effective NPS and with a valid current form. */
  private async publishInitialNpsToCurrentForms(questionId: number, sectorIds: number[]): Promise<void> {
    const [questionVersion] = await this.sql<{ id: number; text: string }[]>`
      select id,text from question_versions where question_id=${questionId} and is_current=true`;
    if (!questionVersion) return;
    for (const sectorId of [...new Set(sectorIds)].sort((a, b) => a - b)) {
      await this.sql`select pg_advisory_xact_lock(912010, ${sectorId})`;
      const [current] = await this.sql<{ id: number; versionNumber: number }[]>`
        select f.id,f.version_number as "versionNumber"
        from sector_current_forms c join submission_form_versions f on f.id=c.form_version_id
        where c.sector_id=${sectorId}`;
      let currentItems: { questionId: number; questionVersionId: number; position: number; questionKind: "sector" | "standard"; isNps: boolean; text: string }[];
      let draftId: number | null = null;
      if (current) {
        currentItems = await this.sql`
          select question_id as "questionId",question_version_id as "questionVersionId",position,question_kind as "questionKind",is_nps as "isNps",text
          from submission_form_questions where form_version_id=${current.id} order by position`;
      } else {
        const [draft] = await this.sql<{ id: number }[]>`select id from submission_form_drafts where sector_id=${sectorId}`;
        if (!draft) continue;
        draftId = draft.id;
        currentItems = await this.sql`
          select question_id as "questionId",source_question_version_id as "questionVersionId",position,question_kind as "questionKind",is_nps as "isNps",text
          from submission_form_draft_questions where draft_id=${draft.id} order by position`;
      }
      if (currentItems.some((item) => item.isNps) || !currentItems.some((item) => item.questionKind === "standard" && !item.isNps)) continue;
      const nextItems = [...currentItems, { questionId, questionVersionId: questionVersion.id, position: currentItems.length + 1, questionKind: "standard" as const, isNps: true, text: questionVersion.text }];
      const fingerprint = createHash("sha256").update(JSON.stringify(nextItems)).digest("hex");
      const [latest] = await this.sql<{ versionNumber: number }[]>`select version_number as "versionNumber" from submission_form_versions where sector_id=${sectorId} order by version_number desc limit 1`;
      const [next] = await this.sql<{ id: number }[]>`
        insert into submission_form_versions(sector_id,version_number,fingerprint,published_at)
        values (${sectorId},${(latest?.versionNumber ?? 0) + 1},${fingerprint},now()) returning id`;
      for (const item of nextItems) await this.sql`
        insert into submission_form_questions(form_version_id,question_id,question_version_id,position,question_kind,is_nps,text)
        values (${next!.id},${item.questionId},${item.questionVersionId},${item.position},${item.questionKind},${item.isNps},${item.text})`;
      if (current) await this.sql`update sector_current_forms set form_version_id=${next!.id},revision=revision+1 where sector_id=${sectorId}`;
      else await this.sql`insert into sector_current_forms(sector_id,form_version_id,revision) values (${sectorId},${next!.id},1)`;

      if (draftId !== null) await this.sql`delete from submission_form_drafts where id=${draftId}`;
      await this.sql`select pg_notify('fhdod_analytics_changed', ${sectorId}::text)`;
    }
  }

  /** Serializes replacement of the singleton global NPS inside the caller's transaction. */
  async replaceActiveGlobalNps(): Promise<number | null> {
    await this.sql`select pg_advisory_xact_lock(912002)`;
    const rows = await this.sql<{ id: number }[]>`
      update questions set deleted_at=now(),updated_at=now()
      where is_nps=true and scope='all_sectors' and deleted_at is null
      returning id`;
    return rows[0]?.id ?? null;
  }

  async assignNps(sectorId: number, questionId: number, actorId: number, replace: boolean): Promise<void> {
    // Serializes competing replacements for one sector. The explicit contract is
    // last committed replacement wins; the partial unique index remains the
    // integrity guard if a non-replacement request races with this operation.
    await this.sql`select pg_advisory_xact_lock(912003, ${sectorId})`;
    if (replace) await this.sql`update sector_nps_assignments set ended_at=now() where sector_id=${sectorId} and ended_at is null`;
    await this.sql`insert into sector_nps_assignments(sector_id,question_id,assignment_source,assigned_by_user_id) values(${sectorId},${questionId},'specific',${actorId})`;
  }

  async removeNpsOverride(sectorId: number): Promise<boolean> {
    const rows = await this.sql<{ id: number }[]>`
      update sector_nps_assignments set ended_at=now()
      where sector_id=${sectorId} and ended_at is null
      returning id`;
    return rows.length === 1;
  }

  async activeNps(questionId: number): Promise<boolean> {
    const rows = await this.sql<{ valid: boolean }[]>`select exists(select 1 from questions where id=${questionId} and is_nps=true and scope='selected_sectors' and deleted_at is null) as valid`;
    return rows[0]?.valid ?? false;
  }

  async sectorHasNps(sectorId: number): Promise<boolean> {
    const rows = await this.sql<{ present: boolean }[]>`select exists(select 1 from sector_nps_assignments where sector_id=${sectorId} and ended_at is null) as present`;
    return rows[0]?.present ?? false;
  }

  async reorderSectorQuestions(sectorId: number, ids: number[]): Promise<void> {
    // Creation and link reactivation use this same per-sector lock. Keeping
    // every common-order mutation in that critical section prevents a stale
    // MAX(display_order) or an interleaved reorder from producing a conflict.
    await this.sql`select pg_advisory_xact_lock(912004, ${sectorId})`;
    const rows = await this.sql<{ id: number; kind: "sector" | "standard" }[]>`
      select id,'sector'::text as kind from questions
      where question_kind='sector' and sector_id=${sectorId} and deleted_at is null
      union all
      select a.question_id as id,'standard'::text as kind
      from question_sector_assignments a join questions q on q.id=a.question_id
      where a.sector_id=${sectorId} and a.ended_at is null and q.deleted_at is null and q.is_nps=false`;
    const expected = rows.map((row) => row.id).sort((a, b) => a - b);
    const received = [...ids].sort((a, b) => a - b);
    if (expected.length !== received.length || expected.some((id, index) => id !== received[index])) throw new Error("Question reorder must contain every active common question");
    for (const [index, id] of ids.entries()) {
      const row = rows.find((candidate) => candidate.id === id)!;
      if (row.kind === "sector") await this.sql`update questions set display_order=${1000000000 + index} where id=${id}`;
      else await this.sql`update question_sector_assignments set display_order=${1000000000 + index} where sector_id=${sectorId} and question_id=${id} and ended_at is null`;
    }
    for (const [index, id] of ids.entries()) {
      const row = rows.find((candidate) => candidate.id === id)!;
      if (row.kind === "sector") await this.sql`update questions set display_order=${index + 1},updated_at=now() where id=${id}`;
      else await this.sql`update question_sector_assignments set display_order=${index + 1} where sector_id=${sectorId} and question_id=${id} and ended_at is null`;
    }
  }

  async lockSectorQuestionOrder(sectorId: number): Promise<void> {
    await this.sql`select pg_advisory_xact_lock(912004, ${sectorId})`;
  }

  async reorderStandardQuestions(sectorId: number, ids: number[]): Promise<void> {
    await this.reorderSectorQuestions(sectorId, ids);
  }

  async createSector(sectorId: number, text: string, actorId: number): Promise<QuestionRow> {
    await this.lockSectorQuestionOrder(sectorId);
    const rows = await this.sql<QuestionRow[]>`
      insert into questions(question_kind,scope,sector_id,is_nps,display_order,created_by_user_id)
      select 'sector','sector_only',${sectorId},false,greatest(coalesce(max(local.display_order),0),coalesce((select max(a.display_order) from question_sector_assignments a where a.sector_id=${sectorId}),0))+1,${actorId}
      from questions local where local.question_kind='sector' and local.sector_id=${sectorId}
      returning id,question_kind as "questionKind",scope,sector_id as "sectorId",is_nps as "isNps",display_order as "displayOrder",deleted_at as "deletedAt",
        1 as "versionNumber",${text}::text as text`;
    const question = rows[0]!;
    await this.sql`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id) values(${question.id},1,${text},true,${actorId})`;
    return question;
  }

  async findSectorQuestion(id: number): Promise<QuestionRow | null> {
    const rows = await this.sql<QuestionRow[]>`
      select q.id,q.question_kind as "questionKind",q.scope,q.sector_id as "sectorId",q.is_nps as "isNps",q.display_order as "displayOrder",
        q.deleted_at as "deletedAt",v.version_number as "versionNumber",v.text
      from questions q join question_versions v on v.question_id=q.id and v.is_current=true
      where q.id=${id} and q.question_kind='sector'`;
    return rows[0] ?? null;
  }

  async findQuestion(id: number): Promise<QuestionRow | null> {
    const rows = await this.sql<QuestionRow[]>`
      select q.id,q.question_kind as "questionKind",q.scope,q.sector_id as "sectorId",q.is_nps as "isNps",q.display_order as "displayOrder",
        q.deleted_at as "deletedAt",v.version_number as "versionNumber",v.text
      from questions q join question_versions v on v.question_id=q.id and v.is_current=true where q.id=${id}`;
    return rows[0] ?? null;
  }

  async updateText(id: number, text: string, actorId: number): Promise<QuestionRow | null> {
    const locked = await this.sql<{ questionId: number }[]>`select question_id as "questionId" from question_versions where question_id=${id} for update`;
    if (locked.length === 0) return null;
    const current = await this.sql<{ next: number }[]>`select coalesce(max(version_number),0) + 1 as next from question_versions where question_id=${id}`;
    await this.sql`update question_versions set is_current=false where question_id=${id} and is_current=true`;
    await this.sql`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id)
      values(${id},${current[0]!.next},${text},true,${actorId})`;
    return this.findQuestion(id);
  }

  async setDeleted(id: number, deleted: boolean): Promise<boolean> {
    const rows = await this.sql<{ id: number }[]>`update questions set deleted_at=${deleted ? this.sql`now()` : null},updated_at=now() where id=${id} and deleted_at is ${deleted ? this.sql`null` : this.sql`not null`} returning id`;
    return rows.length === 1;
  }

  async endAssignments(questionId: number, isNps: boolean): Promise<void> {
    if (isNps) await this.sql`update sector_nps_assignments set ended_at=now() where question_id=${questionId} and ended_at is null`;
    else await this.sql`update question_sector_assignments set ended_at=now() where question_id=${questionId} and ended_at is null`;
  }

  async reactivateScoped(question: QuestionRow): Promise<void> {
    if (question.isNps) {
      await this.sql`update questions set deleted_at=null,updated_at=now() where id=${question.id} and deleted_at is not null`;
      return;
    }

    const assignments = await this.sql<{ id: number; sectorId: number; displayOrder: number }[]>`
      select id,sector_id as "sectorId",display_order as "displayOrder"
      from question_sector_assignments
      where question_id=${question.id} and ended_at is null
      order by sector_id,id`;
    for (const assignment of assignments) {
      await this.sql`select pg_advisory_xact_lock(912004, ${assignment.sectorId})`;
      const conflict = await this.sql<{ present: boolean }[]>`
        select exists(
          select 1
          from questions q
          where q.question_kind='sector' and q.sector_id=${assignment.sectorId}
            and q.deleted_at is null and q.display_order=${assignment.displayOrder}
          union all
          select 1
          from question_sector_assignments a
          join questions q on q.id=a.question_id
          where a.sector_id=${assignment.sectorId} and a.ended_at is null
            and a.question_id<>${question.id} and a.display_order=${assignment.displayOrder}
            and q.question_kind='standard' and q.is_nps=false and q.deleted_at is null
        ) as present`;
      if (conflict[0]?.present) {
        const next = await this.sql<{ displayOrder: number }[]>`
          select coalesce(max(display_order),0)+1 as "displayOrder"
          from (
            select q.display_order
            from questions q
            where q.question_kind='sector' and q.sector_id=${assignment.sectorId} and q.deleted_at is null
            union all
            select a.display_order
            from question_sector_assignments a
            join questions q on q.id=a.question_id
            where a.sector_id=${assignment.sectorId} and a.ended_at is null
              and q.question_kind='standard' and q.is_nps=false and q.deleted_at is null
          ) common_questions`;
        await this.sql`update question_sector_assignments set display_order=${next[0]!.displayOrder} where id=${assignment.id}`;
      }
    }
    await this.sql`update questions set deleted_at=null,updated_at=now() where id=${question.id} and deleted_at is not null`;
  }

  /** Changes only one standard-question/sector link and keeps its historical row. */
  async setStandardAssignmentActive(questionId: number, sectorId: number, active: boolean): Promise<boolean> {
    await this.sql`select pg_advisory_xact_lock(912004, ${sectorId})`;
    if (!active) {
      const rows = await this.sql<{ id: number }[]>`
        update question_sector_assignments
        set ended_at=now()
        where question_id=${questionId} and sector_id=${sectorId} and ended_at is null
        returning id`;
      return rows.length === 1;
    }

    const rows = await this.sql<{ id: number; displayOrder: number }[]>`
      select distinct on (a.question_id,a.sector_id) a.id,a.display_order as "displayOrder"
      from question_sector_assignments a
      where a.question_id=${questionId} and a.sector_id=${sectorId} and a.ended_at is not null
      order by a.question_id,a.sector_id,a.assigned_at desc,a.id desc`;
    const previous = rows[0];
    if (!previous) return false;
    const conflicts = await this.sql<{ present: boolean }[]>`
      select exists(
        select 1
        from questions q
        where q.question_kind='sector'
          and q.sector_id=${sectorId}
          and q.deleted_at is null
          and q.display_order=${previous.displayOrder}
        union all
        select 1
        from question_sector_assignments a
        join questions q on q.id=a.question_id
        where a.sector_id=${sectorId}
          and a.ended_at is null
          and a.question_id<>${questionId}
          and a.display_order=${previous.displayOrder}
          and q.question_kind='standard'
          and q.is_nps=false
          and q.deleted_at is null
      ) as present`;
    const next = conflicts[0]?.present
      ? await this.sql<{ displayOrder: number }[]>`
        select coalesce(max(display_order),0)+1 as "displayOrder"
        from (
          select q.display_order
          from questions q
          where q.question_kind='sector' and q.sector_id=${sectorId} and q.deleted_at is null
          union all
          select a.display_order
          from question_sector_assignments a
          join questions q on q.id=a.question_id
          where a.sector_id=${sectorId} and a.ended_at is null
            and q.question_kind='standard' and q.is_nps=false and q.deleted_at is null
        ) common_questions`
      : [{ displayOrder: previous.displayOrder }];
    const updated = await this.sql<{ id: number }[]>`
      update question_sector_assignments
      set ended_at=null,display_order=${next[0]!.displayOrder}
      where id=${previous.id} and ended_at is not null
      returning id`;
    return updated.length === 1;
  }

  async inheritForSectorOn(sql: postgres.Sql, sectorId: number, actorId: number): Promise<void> {
    await sql`insert into question_sector_assignments(question_id,sector_id,assignment_source,display_order,assigned_by_user_id)
      select id,${sectorId},'global',row_number() over (order by id),${actorId}
      from questions
      where question_kind='standard' and is_nps=false and scope='all_sectors' and deleted_at is null`;
    // NPS global is resolved dynamically in listEffective; new sectors need no NPS row.
  }

  async hasActiveOrderConflict(question: QuestionRow): Promise<boolean> {
    if (question.sectorId === null) return false;
    const rows = await this.sql<{ exists: boolean }[]>`
      select exists(
        select 1
        from questions
        where question_kind='sector' and sector_id=${question.sectorId}
          and display_order=${question.displayOrder} and deleted_at is null and id <> ${question.id}
        union all
        select 1
        from question_sector_assignments a
        join questions q on q.id=a.question_id
        where a.sector_id=${question.sectorId} and a.ended_at is null
          and a.display_order=${question.displayOrder}
          and q.question_kind='standard' and q.is_nps=false and q.deleted_at is null
      ) as exists`;
    return rows[0]?.exists ?? false;
  }

  async audit(actorId: number, action: string, id: number): Promise<void> {
    await this.sql`insert into audit_logs(actor_user_id,action,entity_type,entity_id,created_at) values(${actorId},${action},'question',${id},now())`;
  }
}
