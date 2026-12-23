import type postgres from "postgres";
import { DomainError } from "../../shared/core.js";
import { SHIFT_PUBLICATION_LOCK_KEY } from "./shift-publication-lock.js";
import type { ShiftChanges, ShiftDayRecord, ShiftRangeRecord, ShiftSector, ShiftVersion, ShiftWeekInput, WeeklyShiftRepository } from "./weekly-shifts.service.js";

export class PostgresWeeklyShiftRepository implements WeeklyShiftRepository {
  constructor(private readonly sql: postgres.Sql) {}

  async transaction<T>(work: (repository: WeeklyShiftRepository) => Promise<T>): Promise<T> {
    const run = async (tx: postgres.TransactionSql) => {
      await tx`select pg_advisory_xact_lock(${SHIFT_PUBLICATION_LOCK_KEY})`;
      return work(new PostgresWeeklyShiftRepository(tx as unknown as postgres.Sql));
    };
    const nested = this.sql as unknown as postgres.TransactionSql;
    return typeof (this.sql as { begin?: unknown }).begin === "function"
      ? this.sql.begin(run) as Promise<T>
      : nested.savepoint(run) as Promise<T>;
  }

  async incompleteSectors(versionId: number | null, editedSectorId: number): Promise<ShiftSector[]> {
    return this.sql<ShiftSector[]>`
      select s.id,s.code,s.name,true as active from sectors s
      where s.deleted_at is null and s.id<>${editedSectorId} and (
        ${versionId}::integer is null or exists (
          select 1 from generate_series(1,7) d(day)
          left join sector_shift_days sd on sd.shift_sheet_version_id=${versionId} and sd.sector_id=s.id and sd.day_of_week=d.day
          where sd.sector_id is null or (sd.is_closed=false and not exists (
            select 1 from sector_shift_ranges r where r.shift_sheet_version_id=${versionId} and r.sector_id=s.id and r.day_of_week=d.day
          ))
        )
      ) order by s.code`;
  }

  async publishVersion(sectorId: number, baseVersionId: number | null, input: ShiftWeekInput, actorUserId: number, changes: ShiftChanges): Promise<ShiftVersion> {
    const [version] = await this.sql<{ id: number; versionNumber: number; publishedAt: string }[]>`
      insert into shift_sheet_versions(version_number,uploaded_by_user_id,uploaded_at,valid_from,is_current,csv_format)
      select coalesce(max(version_number),0)+1,${actorUserId},now(),now(),false,2 from shift_sheet_versions
      returning id,version_number as "versionNumber",valid_from::text as "publishedAt"`;
    const versionId = version!.id;
    if (baseVersionId !== null) {
      await this.sql`insert into sector_shift_days(shift_sheet_version_id,sector_id,day_of_week,is_closed)
        select ${versionId},sector_id,day_of_week,is_closed from sector_shift_days
        where shift_sheet_version_id=${baseVersionId} and sector_id<>${sectorId}`;
      await this.sql`insert into sector_shift_ranges(shift_sheet_version_id,sector_id,day_of_week,shift_name,starts_at,ends_at)
        select ${versionId},sector_id,day_of_week,shift_name,starts_at,ends_at from sector_shift_ranges
        where shift_sheet_version_id=${baseVersionId} and sector_id<>${sectorId}`;
    }
    const dayNumbers = input.days.map(day => day.dayOfWeek);
    const closed = input.days.map(day => day.isClosed);
    await this.sql`insert into sector_shift_days(shift_sheet_version_id,sector_id,day_of_week,is_closed)
      select ${versionId},${sectorId},d.day,d.closed from unnest(${dayNumbers}::integer[],${this.sql.array(closed,16)}::boolean[]) as d(day,closed)`;
    const ranges = input.days.flatMap(day => day.ranges.map(range => ({ ...range, dayOfWeek: day.dayOfWeek })));
    if (ranges.length) await this.sql`insert into sector_shift_ranges(shift_sheet_version_id,sector_id,day_of_week,shift_name,starts_at,ends_at)
      select ${versionId},${sectorId},r.day,r.name,r.start_time,r.end_time
      from unnest(${ranges.map(range => range.dayOfWeek)}::integer[],${ranges.map(range => range.name.trim())}::text[],
        ${ranges.map(range => range.startsAt)}::time[],${ranges.map(range => range.endsAt)}::time[])
        as r(day,name,start_time,end_time)`;
    await this.sql`insert into audit_logs(actor_user_id,action,entity_type,entity_id,old_values,new_values,created_at)
      values (${actorUserId},'shift_calendar.published','shift_sheet_version',${versionId},
        ${JSON.stringify({ baseVersionId, sectorId })}::jsonb,
        ${JSON.stringify({ versionId, sectorId, changes })}::jsonb,now())`;
    await this.sql`update shift_sheet_versions set is_current=false where is_current=true`;
    try {
      await this.sql`update shift_sheet_versions set is_current=true where id=${versionId}`;
    } catch (error) {
      if ((error as { code?: string }).code === "23514") throw new DomainError("SHIFT_SHEET_INCOMPLETE", "O calendário global ficou incompleto durante a publicação. Recarregue e tente novamente.", 409);
      throw error;
    }
    return { id: versionId, versionNumber: version!.versionNumber, isCurrent: true, publishedAt: version!.publishedAt,
      csvFormat: 2, publisherUserId: actorUserId, source: "calendar" };
  }

  async sector(id: number): Promise<ShiftSector | null> {
    return (await this.sql<ShiftSector[]>`select id, code, name, deleted_at is null as active from sectors where id=${id}`)[0] ?? null;
  }

  async currentVersion(): Promise<ShiftVersion | null> {
    return (await this.sql<ShiftVersion[]>`
      select v.id, v.version_number as "versionNumber", v.is_current as "isCurrent", v.valid_from::text as "publishedAt", v.csv_format as "csvFormat",
        coalesce(v.uploaded_by_user_id, a.uploaded_by_user_id) as "publisherUserId",
        case when exists(select 1 from audit_logs l where l.entity_type='shift_sheet_version' and l.entity_id=v.id and l.action='shift_calendar.published') then 'calendar'
          when a.id is not null then 'csv' else null end as source
      from shift_sheet_versions v
      left join lateral (select id, uploaded_by_user_id from shift_upload_attempts where resulting_version_id=v.id and result='accepted' order by id desc limit 1) a on true
      where v.is_current=true limit 1`)[0] ?? null;
  }

  async version(id: number): Promise<ShiftVersion | null> {
    return (await this.sql<ShiftVersion[]>`
      select v.id, v.version_number as "versionNumber", v.is_current as "isCurrent", v.valid_from::text as "publishedAt", v.csv_format as "csvFormat",
        coalesce(v.uploaded_by_user_id, a.uploaded_by_user_id) as "publisherUserId",
        case when exists(select 1 from audit_logs l where l.entity_type='shift_sheet_version' and l.entity_id=v.id and l.action='shift_calendar.published') then 'calendar'
          when a.id is not null then 'csv' else null end as source
      from shift_sheet_versions v
      left join lateral (select id, uploaded_by_user_id from shift_upload_attempts where resulting_version_id=v.id and result='accepted' order by id desc limit 1) a on true
      where v.id=${id}`)[0] ?? null;
  }

  async previousVersion(versionNumber: number): Promise<ShiftVersion | null> {
    const [previous] = await this.sql<{ id: number }[]>`
      select id from shift_sheet_versions where version_number < ${versionNumber} order by version_number desc limit 1`;
    return previous ? this.version(previous.id) : null;
  }

  async days(sectorId: number, versionId: number): Promise<ShiftDayRecord[]> {
    return this.sql<ShiftDayRecord[]>`
      select day_of_week as "dayOfWeek", is_closed as "isClosed" from sector_shift_days
      where sector_id=${sectorId} and shift_sheet_version_id=${versionId} order by day_of_week`;
  }

  async ranges(sectorId: number, versionId: number): Promise<ShiftRangeRecord[]> {
    return this.sql<ShiftRangeRecord[]>`
      select id, day_of_week as "dayOfWeek", shift_name as name,
        to_char(starts_at, 'HH24:MI') as "startsAt", to_char(ends_at, 'HH24:MI') as "endsAt"
      from sector_shift_ranges where sector_id=${sectorId} and shift_sheet_version_id=${versionId}
      order by day_of_week nulls last, starts_at, id`;
  }

  async versions(page: number, pageSize: number): Promise<{ items: ShiftVersion[]; total: number }> {
    const [count] = await this.sql<{ total: number }[]>`select count(*)::int as total from shift_sheet_versions`;
    const items = await this.sql<ShiftVersion[]>`
      select v.id, v.version_number as "versionNumber", v.is_current as "isCurrent", v.valid_from::text as "publishedAt", v.csv_format as "csvFormat",
        coalesce(v.uploaded_by_user_id, a.uploaded_by_user_id) as "publisherUserId",
        case when exists(select 1 from audit_logs l where l.entity_type='shift_sheet_version' and l.entity_id=v.id and l.action='shift_calendar.published') then 'calendar'
          when a.id is not null then 'csv' else null end as source
      from shift_sheet_versions v
      left join lateral (select id, uploaded_by_user_id from shift_upload_attempts where resulting_version_id=v.id and result='accepted' order by id desc limit 1) a on true
      order by v.version_number desc limit ${pageSize} offset ${(page - 1) * pageSize}`;
    return { items, total: count?.total ?? 0 };
  }
}
