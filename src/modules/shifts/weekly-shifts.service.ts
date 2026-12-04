import { DomainError } from "../../shared/core.js";
import { validateShiftSchedule, type ShiftScheduleInput, type ShiftScheduleIssue } from "./shift-schedule.validation.js";

export type ShiftVersion = {
  id: number;
  versionNumber: number;
  isCurrent: boolean;
  publishedAt: string;
  csvFormat: number;
  publisherUserId: number | null;
  source: "csv" | "calendar" | null;
};
export type ShiftSector = { id: number; code: string; name: string; active: boolean };
export type ShiftDayRecord = { dayOfWeek: number; isClosed: boolean };
export type ShiftRangeRecord = { id: number; dayOfWeek: number | null; name: string; startsAt: string; endsAt: string };
export type ShiftRangeInput = { name: string; startsAt: string; endsAt: string };
export type ShiftDayInput = { dayOfWeek: number; isClosed: boolean; ranges: ShiftRangeInput[] };
export type ShiftWeekInput = { days: ShiftDayInput[] };
export type ShiftChange = { dayOfWeek: number; name: string; startsAt: string; endsAt: string };
export type ShiftChanges = {
  added: ShiftChange[];
  removed: ShiftChange[];
  changed: { before: ShiftChange; after: ShiftChange }[];
  closedDays: number[];
  openedDays: number[];
};
export type ShiftWeek = {
  sector: ShiftSector;
  version: ShiftVersion | null;
  status: "unconfigured" | "legacy" | "incomplete" | "published";
  days: { dayOfWeek: number; isClosed: boolean | null; ranges: ShiftRangeRecord[]; uncovered: { startsAt: string; endsAt: string }[] }[];
  legacyRanges: ShiftRangeRecord[];
};

export interface WeeklyShiftRepository {
  transaction<T>(work: (repository: WeeklyShiftRepository) => Promise<T>): Promise<T>;
  sector(id: number): Promise<ShiftSector | null>;
  currentVersion(): Promise<ShiftVersion | null>;
  version(id: number): Promise<ShiftVersion | null>;
  previousVersion(versionNumber: number): Promise<ShiftVersion | null>;
  days(sectorId: number, versionId: number): Promise<ShiftDayRecord[]>;
  ranges(sectorId: number, versionId: number): Promise<ShiftRangeRecord[]>;
  versions(page: number, pageSize: number): Promise<{ items: ShiftVersion[]; total: number }>;
  incompleteSectors(versionId: number | null, editedSectorId: number): Promise<ShiftSector[]>;
  publishVersion(sectorId: number, baseVersionId: number | null, input: ShiftWeekInput, actorUserId: number, changes: ShiftChanges): Promise<ShiftVersion>;
}

function time(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function uncovered(day: number, ranges: readonly ShiftRangeRecord[]): { startsAt: string; endsAt: string }[] {
  const segments: { start: number; end: number }[] = [];
  for (const range of ranges) {
    if (range.dayOfWeek === null) continue;
    const [startHour, startMinute] = range.startsAt.split(":").map(Number);
    const [endHour, endMinute] = range.endsAt.split(":").map(Number);
    const start = startHour! * 60 + startMinute!, end = endHour! * 60 + endMinute!;
    if (range.dayOfWeek === day) segments.push({ start, end: end > start ? end : 1440 });
    if (end < start && range.dayOfWeek % 7 + 1 === day) segments.push({ start: 0, end });
  }
  segments.sort((a, b) => a.start - b.start);
  const gaps: { startsAt: string; endsAt: string }[] = [];
  let cursor = 0;
  for (const segment of segments) {
    if (segment.start > cursor) gaps.push({ startsAt: time(cursor), endsAt: time(segment.start) });
    cursor = Math.max(cursor, segment.end);
  }
  if (cursor < 1440) gaps.push({ startsAt: time(cursor), endsAt: "24:00" });
  return gaps;
}

function changes(before: ShiftWeek, proposed: ShiftDayInput[]): ShiftChanges {
  const previous = before.days.flatMap(day => day.ranges.map(range => ({ dayOfWeek: day.dayOfWeek, name: range.name, startsAt: range.startsAt, endsAt: range.endsAt })));
  const next = proposed.flatMap(day => day.ranges.map(range => ({ dayOfWeek: day.dayOfWeek, ...range })));
  const key = (item: ShiftChange) => `${item.dayOfWeek}\u0000${item.name}\u0000${item.startsAt}\u0000${item.endsAt}`;
  const previousKeys = new Set(previous.map(key)), nextKeys = new Set(next.map(key));
  const removed = previous.filter(item => !nextKeys.has(key(item)));
  const added = next.filter(item => !previousKeys.has(key(item)));
  const changed: ShiftChanges["changed"] = [];
  for (const old of [...removed]) {
    const match = added.find(item => item.dayOfWeek === old.dayOfWeek && item.name === old.name);
    if (!match) continue;
    changed.push({ before: old, after: match });
    removed.splice(removed.indexOf(old), 1);
    added.splice(added.indexOf(match), 1);
  }
  return {
    added, removed, changed,
    closedDays: proposed.filter(day => day.isClosed && before.days.find(old => old.dayOfWeek === day.dayOfWeek)?.isClosed !== true).map(day => day.dayOfWeek),
    openedDays: proposed.filter(day => !day.isClosed && before.days.find(old => old.dayOfWeek === day.dayOfWeek)?.isClosed !== false).map(day => day.dayOfWeek),
  };
}

export class WeeklyShiftService {
  constructor(private readonly repository: WeeklyShiftRepository) {}

  async metadata(): Promise<ShiftVersion | null> { return this.repository.currentVersion(); }

  private async requireSector(id: number): Promise<ShiftSector> {
    const sector = await this.repository.sector(id);
    if (!sector) throw new DomainError("SECTOR_NOT_FOUND", "Setor não encontrado.", 404);
    return sector;
  }

  async week(sectorId: number, versionId?: number): Promise<ShiftWeek> {
    const sector = await this.requireSector(sectorId);
    const version = versionId === undefined ? await this.repository.currentVersion() : await this.repository.version(versionId);
    if (versionId !== undefined && !version) throw new DomainError("SHIFT_VERSION_NOT_FOUND", "Versão de turnos não encontrada.", 404);
    const dayRows = version ? await this.repository.days(sectorId, version.id) : [];
    const ranges = version ? await this.repository.ranges(sectorId, version.id) : [];
    const days = Array.from({ length: 7 }, (_, index) => {
      const dayOfWeek = index + 1;
      const isClosed = dayRows.find(row => row.dayOfWeek === dayOfWeek)?.isClosed ?? null;
      return { dayOfWeek, isClosed, ranges: ranges.filter(range => range.dayOfWeek === dayOfWeek), uncovered: isClosed === true ? [] : uncovered(dayOfWeek, ranges) };
    });
    const status = !version ? "unconfigured" : version.csvFormat !== 2 ? "legacy" :
      days.some(day => day.isClosed === null || day.isClosed === true && (day.ranges.length > 0 || ranges.some(range => {
        if (range.dayOfWeek === null || range.dayOfWeek % 7 + 1 !== day.dayOfWeek) return false;
        return range.endsAt < range.startsAt;
      })) || day.isClosed === false && day.ranges.length === 0) ? "incomplete" : "published";
    return { sector, version, status, days, legacyRanges: version?.csvFormat === 1 ? ranges : [] };
  }

  async versions(sectorId: number, page: number, pageSize: number) {
    await this.requireSector(sectorId);
    return { ...await this.repository.versions(page, pageSize), page, pageSize };
  }

  async versionDetail(sectorId: number, versionId: number) {
    const current = await this.week(sectorId, versionId);
    const previousVersion = await this.repository.previousVersion(current.version!.versionNumber);
    const previous = previousVersion ? await this.week(sectorId, previousVersion.id) : null;
    const changesFromPrevious = previous && current.status === "published" && previous.status === "published"
      ? changes(previous, current.days.map(day => ({ dayOfWeek: day.dayOfWeek, isClosed: day.isClosed === true,
        ranges: day.ranges.map(range => ({ name: range.name, startsAt: range.startsAt, endsAt: range.endsAt })) })))
      : null;
    return { ...current, changesFromPrevious };
  }

  async validate(sectorId: number, input: ShiftWeekInput) {
    const current = await this.week(sectorId);
    if (!current.sector.active) throw new DomainError("SECTOR_INACTIVE", "Setor inativo não pode ter turnos editados.", 409);
    if (current.status === "legacy") throw new DomainError("LEGACY_SHIFT_SHEET", "A versão vigente usa o formato legado. Importe uma planilha atual antes de editar pelo calendário.", 409);

    const issues: ShiftScheduleIssue[] = [];
    const inputDays = new Set<number>();
    const rows: ShiftScheduleInput[] = [];
    for (const day of input.days) {
      if (inputDays.has(day.dayOfWeek)) issues.push({ dayOfWeek: day.dayOfWeek, field: "dayOfWeek", reason: "dia da semana duplicado" });
      inputDays.add(day.dayOfWeek);
      if (day.isClosed && day.ranges.length) issues.push({ dayOfWeek: day.dayOfWeek, field: "ranges", reason: "FECHADO deve ser a única linha do dia" });
      if (!day.isClosed && !day.ranges.length) issues.push({ dayOfWeek: day.dayOfWeek, field: "ranges", reason: "dia aberto exige ao menos um turno" });
      if (day.isClosed) rows.push({ sectorCode: current.sector.code, dayOfWeek: day.dayOfWeek, name: "FECHADO", startTime: "00:00", endTime: "00:00" });
      else day.ranges.forEach((range, rangeIndex) => {
        if (range.name.trim() === "FECHADO") issues.push({ dayOfWeek: day.dayOfWeek, rangeIndex, field: "name", reason: "FECHADO deve ser marcado no dia, sem faixas" });
        rows.push({ sectorCode: current.sector.code, dayOfWeek: day.dayOfWeek, name: range.name, startTime: range.startsAt, endTime: range.endsAt, rangeIndex });
      });
    }
    const validated = validateShiftSchedule(rows, [current.sector.code]);
    issues.push(...validated.issues);
    const proposed = input.days.map(day => ({ ...day, ranges: day.ranges.map(range => ({ ...range, name: range.name.trim() })) }));
    return { valid: issues.length === 0, baseVersionId: current.version?.id ?? null, issues,
      changes: issues.length ? null : changes(current, proposed) };
  }

  async publish(sectorId: number, expectedVersionId: number | null, input: ShiftWeekInput, actorUserId: number) {
    return this.repository.transaction(async repository => {
      const service = new WeeklyShiftService(repository);
      const current = await repository.currentVersion();
      if ((current?.id ?? null) !== expectedVersionId)
        throw new DomainError("SHIFT_VERSION_CONFLICT", "A versão vigente mudou. Recarregue o calendário antes de publicar.", 409,
          { expectedVersionId, currentVersionId: current?.id ?? null, currentVersionNumber: current?.versionNumber ?? null });
      const validation = await service.validate(sectorId, input);
      if (!validation.valid) throw new DomainError("SHIFT_SCHEDULE_INVALID", "O calendário contém erros e não pode ser publicado.", 422, { issues: validation.issues });
      const difference = validation.changes!;
      if (current && Object.values(difference).every(items => items.length === 0))
        return { published: false, version: current, changes: difference };
      const incomplete = await repository.incompleteSectors(current?.id ?? null, sectorId);
      if (incomplete.length) throw new DomainError("SHIFT_SHEET_INCOMPLETE", "Outros setores não têm calendário completo. Importe uma planilha completa antes de publicar.", 409,
        { sectors: incomplete.map(sector => ({ id: sector.id, code: sector.code, name: sector.name })) });
      const version = await repository.publishVersion(sectorId, current?.id ?? null, input, actorUserId, difference);
      return { published: true, version, changes: difference };
    });
  }
}
