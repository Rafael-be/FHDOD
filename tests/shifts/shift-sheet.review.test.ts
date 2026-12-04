import { jest } from "@jest/globals";
import { ShiftSheetService, type ShiftSheetCurrentVersion, type ShiftSheetDownloadRow, type ShiftSheetRepository } from "../../src/modules/shifts/shift-sheet.service.js";

const header = "codigo_setor;nome_setor;nome_turno;hora_inicio;hora_fim;dia_semana_iso";
const file = (name = "Dia", start = "07:00", end = "13:00") => new TextEncoder().encode(`\ufeff${[header,
  `enfermagem;Enfermagem;${name};${start};${end};1`,
  ...Array.from({ length: 6 }, (_, index) => `enfermagem;Enfermagem;FECHADO;00:00;00:00;${index + 2}`)].join("\n")}`);
const previousRows: ShiftSheetDownloadRow[] = [
  { codigo_setor: "enfermagem", nome_setor: "Enfermagem", nome_turno: "Dia", hora_inicio: "06:00", hora_fim: "12:00", dia_semana_iso: 1 },
  ...Array.from({ length: 6 }, (_, index) => ({ codigo_setor: "enfermagem", nome_setor: "Enfermagem", nome_turno: "FECHADO", hora_inicio: "00:00", hora_fim: "00:00", dia_semana_iso: index + 2 })),
];

function fixture() {
  let current: ShiftSheetCurrentVersion | null = { id: 7, versionNumber: 7, csvFormat: 2 };
  let now = new Date("2026-12-03T12:00:00Z");
  const replaceCurrentSheet = jest.fn(async () => ({ versionId: 8 }));
  const recordUploadAttempt = jest.fn(async () => {});
  const repository: ShiftSheetRepository = {
    sectors: async () => [{ code: "enfermagem", name: "Enfermagem", active: true }],
    currentVersion: async () => current,
    currentSheetRows: async () => previousRows,
    reviewTransaction: async work => work(repository),
    transaction: async work => work(repository),
    replaceCurrentSheet, recordUploadAttempt,
  };
  const service = new ShiftSheetService(repository, "test-review-secret", () => now);
  return { service, repository, replaceCurrentSheet, recordUploadAttempt,
    setVersion: (value: ShiftSheetCurrentVersion | null) => { current = value; },
    advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

describe("CSV review and confirmation", () => {
  it("reports old-file impact even without a version conflict", async () => {
    const { service } = fixture();
    const changed = await service.review(file(), 11);
    expect(changed).toMatchObject({ valid: true, baseVersionId: 7, affectedSectors: ["enfermagem"], issues: [],
      changes: { added: [], removed: [], changed: [{ before: { startsAt: "06:00" }, after: { startsAt: "07:00" } }], closedDays: [], openedDays: [] } });
    expect(changed.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    const renamed = await service.review(file("Plantão"), 11);
    expect(renamed.changes).toMatchObject({ added: [{ name: "Plantão" }], removed: [{ name: "Dia" }], changed: [] });
    const same = await service.review(file("Dia", "06:00", "12:00"), 11);
    expect(same).toMatchObject({ valid: true, affectedSectors: [], changes: { added: [], removed: [], changed: [], closedDays: [], openedDays: [] } });
  });

  it("binds the signed review to exact bytes, actor, version and expiry", async () => {
    const { service, replaceCurrentSheet, advance } = fixture();
    const reviewed = await service.review(file(), 11);
    await expect(service.import(file("Noite"), 11, 7, reviewed.reviewToken!)).rejects.toMatchObject({ code: "SHIFT_REVIEW_INVALID", status: 409 });
    await expect(service.import(file(), 12, 7, reviewed.reviewToken!)).rejects.toMatchObject({ code: "SHIFT_REVIEW_INVALID" });
    await expect(service.import(file(), 11, 8, reviewed.reviewToken!)).rejects.toMatchObject({ code: "SHIFT_REVIEW_INVALID" });
    await expect(service.import(file(), 11, 7, `${reviewed.reviewToken}x`)).rejects.toMatchObject({ code: "SHIFT_REVIEW_INVALID" });
    advance(15 * 60 * 1000);
    await expect(service.import(file(), 11, 7, reviewed.reviewToken!)).rejects.toMatchObject({ code: "SHIFT_REVIEW_INVALID" });
    expect(replaceCurrentSheet).not.toHaveBeenCalled();
  });

  it("rejects a publication that changed the base after review", async () => {
    const { service, setVersion, replaceCurrentSheet } = fixture();
    const reviewed = await service.review(file(), 11);
    setVersion({ id: 8, versionNumber: 8, csvFormat: 2 });
    await expect(service.import(file(), 11, 7, reviewed.reviewToken!)).rejects.toMatchObject({ code: "SHIFT_VERSION_CONFLICT", status: 409,
      details: { expectedVersionId: 7, currentVersionId: 8, currentVersionNumber: 8 } });
    expect(replaceCurrentSheet).not.toHaveBeenCalled();
  });

  it("rechecks expiration after waiting for the publication lock", async () => {
    const { service, repository, advance, replaceCurrentSheet } = fixture();
    const reviewed = await service.review(file(), 11);
    repository.transaction = async work => { advance(15 * 60 * 1000); return work(repository); };
    await expect(service.import(file(), 11, 7, reviewed.reviewToken!)).rejects.toMatchObject({ code: "SHIFT_REVIEW_INVALID" });
    expect(replaceCurrentSheet).not.toHaveBeenCalled();
  });

  it("warns rather than inventing differences for a legacy base", async () => {
    const { service, setVersion, repository } = fixture();
    setVersion({ id: 7, versionNumber: 7, csvFormat: 1 });
    repository.currentSheetRows = async () => { throw new Error("legacy rows must not be compared"); };
    const reviewed = await service.review(file(), 11);
    expect(reviewed).toMatchObject({ valid: true, baseVersionId: 7, changes: null, affectedSectors: ["enfermagem"], warnings: [expect.objectContaining({ reason: expect.stringContaining("legada") })] });
  });

  it("records a rejected attempt when sector validation changes after review", async () => {
    const { service, repository, replaceCurrentSheet, recordUploadAttempt } = fixture();
    const reviewed = await service.review(file(), 11);
    repository.sectors = async () => [{ code: "enfermagem", name: "Enfermagem", active: false }];
    await expect(service.import(file(), 11, 7, reviewed.reviewToken!)).rejects.toMatchObject({ code: "INVALID_SHIFT_SHEET", status: 400 });
    expect(recordUploadAttempt).toHaveBeenCalledWith(11, "rejected", null, expect.any(Array));
    expect(replaceCurrentSheet).not.toHaveBeenCalled();
  });
});
