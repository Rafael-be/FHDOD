import type postgres from "postgres";
import type { ShiftDayRecord, ShiftRangeRecord, ShiftSector, ShiftVersion, WeeklyShiftRepository } from "./weekly-shifts.service.js";

export class PostgresWeeklyShiftRepository implements WeeklyShiftRepository {
  constructor(private readonly sql: postgres.Sql) {}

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
