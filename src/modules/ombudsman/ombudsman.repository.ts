import type postgres from "postgres";
import { DomainError } from "../../shared/core.js";
import { hospitalShiftTime } from "../submissions/submission-time.js";
import { SHIFT_PUBLICATION_LOCK_KEY } from "../shifts/shift-publication-lock.js";

export const ticketTypes = ["complaint", "compliment", "suggestion_other"] as const;
export const ticketStatuses = ["open", "read", "contact_attempt", "contact_failed", "resolved"] as const;
export type TicketType = typeof ticketTypes[number];
export type TicketStatus = typeof ticketStatuses[number];
export interface TicketInput { sectorId: number; ticketType: TicketType; body: string; phone?: string; acceptedPolicyVersionId?: number; }
export interface TicketFilters { sectorId?: number; ticketType?: TicketType; status?: TicketStatus; view?: "recent" | "all" | "open" | "in_progress" | "resolved"; from?: string; to?: string; page: number; pageSize: number; }

export function canTransitionTicket(from: string, to: TicketStatus, hasPhone: boolean): boolean {
  if ((to === "contact_attempt" || to === "contact_failed") && !hasPhone) return false;
  const allowed: Record<string, readonly TicketStatus[]> = {
    open: ["read", "contact_attempt", "resolved"],
    read: ["contact_attempt", "resolved"],
    contact_attempt: ["contact_failed", "resolved"],
    contact_failed: ["contact_attempt", "resolved"],
  };
  return allowed[from]?.includes(to) ?? false;
}

export class OmbudsmanRepository {
  constructor(private readonly sql: postgres.Sql) {}
  async notificationState(userId: number) {
    await this.sql`insert into ombudsman_notification_state(user_id) values (${userId}) on conflict do nothing`;
    const [row] = await this.sql<{ unseenCount: number; toastsEnabled: boolean }[]>`
      select unseen_count as "unseenCount",toasts_enabled as "toastsEnabled"
      from ombudsman_notification_state where user_id=${userId}`;
    return row!;
  }
  async markNotificationsSeen(userId: number) {
    await this.notificationState(userId);
    const [row] = await this.sql<{ unseenCount: number; toastsEnabled: boolean }[]>`
      update ombudsman_notification_state set unseen_count=0,updated_at=now() where user_id=${userId}
      returning unseen_count as "unseenCount",toasts_enabled as "toastsEnabled"`;
    return row!;
  }
  async setToastsEnabled(userId: number, enabled: boolean) {
    await this.notificationState(userId);
    const [row] = await this.sql<{ unseenCount: number; toastsEnabled: boolean }[]>`
      update ombudsman_notification_state set toasts_enabled=${enabled},updated_at=now() where user_id=${userId}
      returning unseen_count as "unseenCount",toasts_enabled as "toastsEnabled"`;
    return row!;
  }
  async onChanged(callback: (value: string) => void) {
    return this.sql.listen("fhdod_ombudsman_changed", callback);
  }
  async create(input: TicketInput, now: Date): Promise<{ id: number; status: TicketStatus }> {
    return this.sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock_shared(${SHIFT_PUBLICATION_LOCK_KEY})`;
      const sector = await tx`select id from sectors where id=${input.sectorId} and deleted_at is null`;
      if (!sector.length) throw new DomainError("SECTOR_NOT_FOUND", "Setor inexistente ou inativo.", 404);
      const policy = await tx<{id:number}[]>`select v.id from content_page_versions v join content_pages p on p.id=v.page_id where p.slug='lgpd' and v.is_current=true and length(btrim(v.content))>0`;
      if (!policy[0] || (input.acceptedPolicyVersionId !== undefined && input.acceptedPolicyVersionId !== policy[0].id)) throw new DomainError("POLICY_VERSION_INVALID", "Versão vigente da política inválida.", 400);
      const time = hospitalShiftTime(now);
      const matches = await tx<{ id: number; versionId: number }[]>`
        select distinct r.id, v.id as "versionId" from shift_sheet_versions v
        join sector_shift_ranges r on r.shift_sheet_version_id=v.id and r.sector_id=${input.sectorId}
        left join employee_shift_assignments a on a.shift_sheet_version_id=v.id and a.sector_id=r.sector_id and a.shift_range_id=r.id
        where v.is_current=true and (
          (r.ends_at>r.starts_at and coalesce(r.day_of_week,a.day_of_week)=${time.dayOfWeek} and ${time.localTime}::time>=r.starts_at and ${time.localTime}::time<r.ends_at)
          or (r.ends_at<r.starts_at and ((coalesce(r.day_of_week,a.day_of_week)=${time.dayOfWeek} and ${time.localTime}::time>=r.starts_at)
            or (coalesce(r.day_of_week,a.day_of_week)=${time.previousDayOfWeek} and ${time.localTime}::time<r.ends_at)))
        )`;
      if (matches.length>1) throw new DomainError("SHIFT_AMBIGUOUS", "Há mais de um turno vigente para o horário informado.", 409);
      // A ticket may be created outside an active shift. In that case do not
      // invent a version from another sector; both shift references remain null.
      const version = matches[0]?.versionId ?? null;
      const rows = await tx<{ id: number; status: TicketStatus }[]>`
        insert into ombudsman_tickets (sector_id,shift_sheet_version_id,shift_range_id,occurred_at,ticket_type,body,phone_normalized,accepted_policy_version_id,policy_accepted_at,created_at,updated_at)
        values (${input.sectorId},${version},${matches[0]?.id ?? null},${now.toISOString()},${input.ticketType},${input.body},${input.phone ?? null},${policy[0].id},${now.toISOString()},${now.toISOString()},${now.toISOString()})
        returning id,status`;
      await tx`select pg_notify('fhdod_analytics_changed', ${input.sectorId}::text)`;
      return rows[0]!;
    }) as Promise<{ id: number; status: TicketStatus }>;
  }
  async list(filters: TicketFilters) {
    const offset=(filters.page-1)*filters.pageSize;
    const criteria=this.sql`where (${filters.sectorId ?? null}::integer is null or t.sector_id=${filters.sectorId ?? null}) and (${filters.ticketType ?? null}::ombudsman_ticket_type is null or t.ticket_type=${filters.ticketType ?? null}) and (${filters.status ?? null}::ombudsman_ticket_status is null or t.status=${filters.status ?? null}) and (${filters.from ?? null}::timestamptz is null or t.created_at>=${filters.from ?? null}::timestamptz) and (${filters.to ?? null}::timestamptz is null or t.created_at<=${filters.to ?? null}::timestamptz)
      and (${filters.view ?? null}::text is distinct from 'recent' or t.created_at>=now()-interval '7 days')
      and (${filters.view ?? null}::text is distinct from 'open' or t.status='open')
      and (${filters.view ?? null}::text is distinct from 'in_progress' or t.status in ('read','contact_attempt','contact_failed'))
      and (${filters.view ?? null}::text is distinct from 'resolved' or t.status='resolved')`;
    const items=await this.sql`select t.id,t.sector_id as "sectorId",s.name as "sectorName",t.shift_sheet_version_id as "shiftSheetVersionId",t.shift_range_id as "shiftRangeId",t.occurred_at as "occurredAt",t.ticket_type as "ticketType",t.status,t.body,t.phone_normalized as phone,t.created_at as "createdAt",t.updated_at as "updatedAt" from ombudsman_tickets t join sectors s on s.id=t.sector_id ${criteria} order by t.created_at desc,t.id desc limit ${filters.pageSize} offset ${offset}`;
    const count=await this.sql<{ total: number }[]>`select count(*)::int as total from ombudsman_tickets t ${criteria}`;
    return { items,page:filters.page,pageSize:filters.pageSize,total:count[0]!.total };
  }
  async get(id:number) { return (await this.sql`select t.id,t.sector_id as "sectorId",s.name as "sectorName",t.shift_sheet_version_id as "shiftSheetVersionId",t.shift_range_id as "shiftRangeId",t.occurred_at as "occurredAt",t.ticket_type as "ticketType",t.status,t.body,t.phone_normalized as phone,t.accepted_policy_version_id as "acceptedPolicyVersionId",t.policy_accepted_at as "policyAcceptedAt",t.created_at as "createdAt",t.updated_at as "updatedAt" from ombudsman_tickets t join sectors s on s.id=t.sector_id where t.id=${id}`)[0] ?? null; }
  async comments(id:number,page:number,pageSize:number) {
    const offset=(page-1)*pageSize;
    const items=await this.sql`select c.id,c.ticket_id as "ticketId",c.body,c.created_at as "createdAt",u.id as "authorId",u.full_name as "authorName" from ombudsman_ticket_comments c join users u on u.id=c.author_user_id where c.ticket_id=${id} order by c.created_at asc,c.id asc limit ${pageSize} offset ${offset}`;
    const [count]=await this.sql<{total:number}[]>`select count(*)::int as total from ombudsman_ticket_comments where ticket_id=${id}`;
    return {items,page,pageSize,total:count!.total};
  }
  async addComment(id:number,authorId:number,body:string) {
    const [row]=await this.sql`insert into ombudsman_ticket_comments(ticket_id,author_user_id,body) values (${id},${authorId},${body}) returning id,ticket_id as "ticketId",body,created_at as "createdAt"`;
    const [author]=await this.sql<{name:string}[]>`select full_name as name from users where id=${authorId}`;
    return {...row,authorId,authorName:author!.name};
  }
  async updateStatus(id:number,status:TicketStatus,actorId:number) {
    return this.sql.begin(async tx => {
      const previous=(await tx<{status:string;phone:string|null}[]>`select status,phone_normalized as phone from ombudsman_tickets where id=${id} for update`)[0];
      if (!previous) throw new DomainError("TICKET_NOT_FOUND","Manifestação não encontrada.",404);
      if (previous.status===status) throw new DomainError("STATUS_UNCHANGED","A manifestação já possui esse status.",409);
      if (!canTransitionTicket(previous.status,status,Boolean(previous.phone))) throw new DomainError("INVALID_TICKET_STATUS_TRANSITION","Transição de status inválida para esta manifestação.",409);
      const updated=(await tx`update ombudsman_tickets set status=${status},updated_at=now() where id=${id} returning id,status,updated_at as "updatedAt"`)[0];
      await tx`select pg_notify('fhdod_analytics_changed', (select sector_id::text from ombudsman_tickets where id=${id}))`;
      await tx`insert into audit_logs(actor_user_id,action,entity_type,entity_id,old_values,new_values,created_at) values (${actorId},'ombudsman.status_updated','ombudsman_ticket',${id},${JSON.stringify({status:previous.status})},${JSON.stringify({status})},now())`;
      return updated;
    });
  }
}
