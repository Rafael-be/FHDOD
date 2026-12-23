import { jest } from "@jest/globals";
import { WeeklyShiftService, type ShiftDayRecord, type ShiftRangeRecord, type ShiftVersion, type WeeklyShiftRepository } from "../../src/modules/shifts/weekly-shifts.service.js";

const version: ShiftVersion = { id: 8, versionNumber: 8, isCurrent: true, publishedAt: "2026-12-03T12:00:00Z", csvFormat: 2, publisherUserId: 3, source: "csv" };
const monday: ShiftRangeRecord = { id: 42, dayOfWeek: 1, name: "Dia", startsAt: "06:00", endsAt: "12:00" };
const dayRows: ShiftDayRecord[] = [{ dayOfWeek: 1, isClosed: false }, ...Array.from({ length: 6 }, (_, index) => ({ dayOfWeek: index + 2, isClosed: true }))];
function repository(overrides: Partial<WeeklyShiftRepository> = {}): WeeklyShiftRepository {
  return {
    transaction: async work => work(repository(overrides)),
    sector: async id => id === 1 ? { id, code: "uti", name: "UTI", active: true } : null,
    currentVersion: async () => version,
    version: async id => id === version.id ? version : null,
    previousVersion: async () => null,
    days: async () => dayRows,
    ranges: async () => [monday],
    versions: async () => ({ items: [version], total: 1 }),
    incompleteSectors: async () => [],
    publishVersion: async () => ({ ...version, id: 9, versionNumber: 9, source: "calendar" }),
    ...overrides,
  };
}
const proposed = (first = { name: "Dia", startsAt: "07:00", endsAt: "13:00" }) => ({ days: [
  { dayOfWeek: 1, isClosed: false, ranges: [first] },
  ...Array.from({ length: 6 }, (_, index) => ({ dayOfWeek: index + 2, isClosed: true, ranges: [] })),
] });

describe("WeeklyShiftService", () => {
  it("returns a seven-day published week and explicit uncovered intervals", async () => {
    const result = await new WeeklyShiftService(repository()).week(1);
    expect(result).toMatchObject({ sector: { id: 1, code: "uti" }, version, status: "published" });
    expect(result.days).toHaveLength(7);
    expect(result.days[0]).toMatchObject({ dayOfWeek: 1, isClosed: false, ranges: [monday], uncovered: [
      { startsAt: "00:00", endsAt: "06:00" }, { startsAt: "12:00", endsAt: "24:00" },
    ] });
    expect(result.days[1]).toMatchObject({ isClosed: true, ranges: [], uncovered: [] });
  });

  it("distinguishes missing version, incomplete week and legacy history", async () => {
    const none = await new WeeklyShiftService(repository({ currentVersion: async () => null })).week(1);
    expect(none).toMatchObject({ status: "unconfigured", version: null });
    expect(none.days[0]).toMatchObject({ isClosed: null, uncovered: [{ startsAt: "00:00", endsAt: "24:00" }] });
    const incomplete = await new WeeklyShiftService(repository({ days: async () => dayRows.slice(0, 6) })).week(1);
    expect(incomplete).toMatchObject({ status: "incomplete" });
    expect(incomplete.days[6]?.isClosed).toBeNull();
    const legacy = await new WeeklyShiftService(repository({ currentVersion: async () => ({ ...version, csvFormat: 1 }), ranges: async () => [{ ...monday, dayOfWeek: null }] })).week(1);
    expect(legacy).toMatchObject({ status: "legacy", legacyRanges: [{ dayOfWeek: null }] });
    await expect(new WeeklyShiftService(repository()).week(1, 999)).rejects.toMatchObject({ code: "SHIFT_VERSION_NOT_FOUND", status: 404 });
  });

  it("validates a changed week and describes the change without publishing", async () => {
    const result = await new WeeklyShiftService(repository()).validate(1, proposed());
    expect(result).toMatchObject({ valid: true, baseVersionId: 8, issues: [], changes: { changed: [
      { before: { startsAt: "06:00", endsAt: "12:00" }, after: { startsAt: "07:00", endsAt: "13:00" } },
    ], added: [], removed: [] } });
    expect((await new WeeklyShiftService(repository()).validate(1, proposed({ name: "Dia", startsAt: "06:00", endsAt: "12:00" }))).changes)
      .toMatchObject({ added: [], removed: [], changed: [], closedDays: [], openedDays: [] });
  });

  it("reports structured weekday, range and overnight conflicts", async () => {
    const service = new WeeklyShiftService(repository());
    const missing = await service.validate(1, { days: proposed().days.slice(0, 6) });
    expect(missing).toMatchObject({ valid: false, changes: null, issues: expect.arrayContaining([expect.objectContaining({ dayOfWeek: 7, field: "dayOfWeek" })]) });
    const duplicate = await service.validate(1, { days: [...proposed().days.slice(0, 6), proposed().days[0]!] });
    expect(duplicate.issues).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "dia da semana duplicado", dayOfWeek: 1 })]));
    const week = proposed().days;
    week[0] = { dayOfWeek: 1, isClosed: false, ranges: [{ name: "Noite", startsAt: "22:00", endsAt: "06:00" }] };
    const conflict = await service.validate(1, { days: week });
    expect(conflict.issues).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "faixa invade dia FECHADO", dayOfWeek: 2 })]));
  });

  it("blocks inactive and legacy editing while allowing historical reads", async () => {
    const inactive = new WeeklyShiftService(repository({ sector: async () => ({ id: 1, code: "uti", name: "UTI", active: false }) }));
    await expect(inactive.validate(1, proposed())).rejects.toMatchObject({ code: "SECTOR_INACTIVE", status: 409 });
    const legacy = new WeeklyShiftService(repository({ currentVersion: async () => ({ ...version, csvFormat: 1 }) }));
    await expect(legacy.validate(1, proposed())).rejects.toMatchObject({ code: "LEGACY_SHIFT_SHEET", status: 409 });
    await expect(legacy.week(1)).resolves.toMatchObject({ status: "legacy" });
    await expect(new WeeklyShiftService(repository()).week(999)).rejects.toMatchObject({ code: "SECTOR_NOT_FOUND", status: 404 });
  });

  it("accounts for a previous-day overnight range in uncovered periods", async () => {
    const rows = [{ ...monday, name: "Noite", startsAt: "22:00", endsAt: "06:00" }];
    const result = await new WeeklyShiftService(repository({ days: async () => dayRows.map(day => day.dayOfWeek === 2 ? { ...day, isClosed: false } : day), ranges: async () => rows })).week(1);
    expect(result.days[1]?.uncovered).toEqual([{ startsAt: "06:00", endsAt: "24:00" }]);
    expect(result.status).toBe("incomplete");
    const closedWithSpill = await new WeeklyShiftService(repository({ ranges: async () => rows })).week(1);
    expect(closedWithSpill.status).toBe("incomplete");
  });

  it("compares a historical version with the preceding published version", async () => {
    const old = { ...version, id: 7, versionNumber: 7 };
    const service = new WeeklyShiftService(repository({
      version: async id => id === 8 ? version : id === 7 ? old : null,
      previousVersion: async number => number === 8 ? old : null,
      ranges: async (_sectorId, versionId) => [{ ...monday, startsAt: versionId === 7 ? "06:00" : "07:00", endsAt: versionId === 7 ? "12:00" : "13:00" }],
    }));
    const result = await service.versionDetail(1, 8);
    expect(result.changesFromPrevious).toMatchObject({ changed: [{ before: { startsAt: "06:00" }, after: { startsAt: "07:00" } }] });
  });

  it("publishes a valid changed week and passes the reviewed base and actor", async () => {
    const publishVersion = jest.fn(async () => ({ ...version, id: 9, versionNumber: 9, source: "calendar" as const }));
    const incompleteSectors = jest.fn(async () => []);
    const result = await new WeeklyShiftService(repository({ publishVersion, incompleteSectors })).publish(1, 8, proposed(), 17);
    expect(result).toMatchObject({ published: true, version: { id: 9 }, changes: { changed: [expect.any(Object)] } });
    expect(incompleteSectors).toHaveBeenCalledWith(8, 1);
    expect(publishVersion).toHaveBeenCalledWith(1, 8, proposed(), 17, expect.any(Object));
  });

  it("rejects stale, invalid and globally incomplete publication without writing", async () => {
    const publishVersion = jest.fn(async () => version);
    const service = new WeeklyShiftService(repository({ publishVersion }));
    await expect(service.publish(1, 7, proposed(), 17)).rejects.toMatchObject({ code: "SHIFT_VERSION_CONFLICT", status: 409,
      details: { expectedVersionId: 7, currentVersionId: 8, currentVersionNumber: 8 } });
    await expect(service.publish(1, 8, { days: proposed().days.slice(0, 6) }, 17)).rejects.toMatchObject({ code: "SHIFT_SCHEDULE_INVALID", status: 422 });
    await expect(new WeeklyShiftService(repository({ publishVersion, incompleteSectors: async () => [{ id: 2, code: "lab", name: "Laboratório", active: true }] }))
      .publish(1, 8, proposed(), 17)).rejects.toMatchObject({ code: "SHIFT_SHEET_INCOMPLETE", details: { sectors: [{ id: 2, code: "lab" }] } });
    expect(publishVersion).not.toHaveBeenCalled();
  });

  it("does not publish an unchanged week and supports the first publication", async () => {
    const publishVersion = jest.fn(async () => ({ ...version, id: 9, versionNumber: 9, source: "calendar" as const }));
    const same = proposed({ name: "Dia", startsAt: "06:00", endsAt: "12:00" });
    expect(await new WeeklyShiftService(repository({ publishVersion })).publish(1, 8, same, 17)).toMatchObject({ published: false, version: { id: 8 } });
    expect(publishVersion).not.toHaveBeenCalled();
    expect(await new WeeklyShiftService(repository({ currentVersion: async () => null, days: async () => [], ranges: async () => [], publishVersion }))
      .publish(1, null, proposed(), 17)).toMatchObject({ published: true, version: { id: 9 } });
    expect(publishVersion).toHaveBeenCalledWith(1, null, proposed(), 17, expect.any(Object));
  });
});
