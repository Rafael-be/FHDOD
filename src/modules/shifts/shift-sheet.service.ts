import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "../../shared/core.js";
import { parseShiftSheet, SHIFT_SHEET_HEADERS, type ParsedShiftSheet, type ShiftSheetIssue } from "./shift-sheet.parser.js";
import { missingShiftDays } from "./shift-schedule.validation.js";

export const MAX_SHIFT_SHEET_BYTES = 5 * 1024 * 1024;

export interface ShiftSectorReference { code: string; name: string; active: boolean; }
export interface ShiftSheetDownloadRow { codigo_setor: string; nome_setor: string; nome_turno: string; hora_inicio: string; hora_fim: string; dia_semana_iso: number; }
export interface ShiftSheetCurrentVersion { id: number; versionNumber: number; csvFormat: number; }
export type CsvShiftRange = { sectorCode: string; dayOfWeek: number; name: string; startsAt: string; endsAt: string };
export type CsvShiftChanges = {
  added: CsvShiftRange[]; removed: CsvShiftRange[];
  changed: { before: CsvShiftRange; after: CsvShiftRange }[];
  closedDays: { sectorCode: string; dayOfWeek: number }[];
  openedDays: { sectorCode: string; dayOfWeek: number }[];
};
export interface ShiftSheetRepository {
  sectors(): Promise<ShiftSectorReference[]>;
  transaction<T>(work: (repository: ShiftSheetRepository) => Promise<T>): Promise<T>;
  reviewTransaction<T>(work: (repository: ShiftSheetRepository) => Promise<T>): Promise<T>;
  currentVersion(): Promise<ShiftSheetCurrentVersion | null>;
  replaceCurrentSheet(rows: ParsedShiftSheet["rows"], importedAt: Date, userId?: number): Promise<{ versionId: number }>;
  recordUploadAttempt?(userId: number, result: "accepted" | "rejected", versionId: number | null, issues: ShiftSheetIssue[]): Promise<void>;
  currentSheetRows?(): Promise<ShiftSheetDownloadRow[]>;
}

export type ShiftSheetValidation = ParsedShiftSheet & { warnings: ShiftSheetIssue[] };

const REVIEW_LIFETIME_MS = 15 * 60 * 1000;
type ReviewReceipt = { v: 1; userId: number; baseVersionId: number | null; sha256: string; expiresAt: number };
const digest = (input: Uint8Array) => createHash("sha256").update(input).digest("hex");
const rangeKey = (range: CsvShiftRange) => `${range.sectorCode}\0${range.dayOfWeek}\0${range.name}\0${range.startsAt}\0${range.endsAt}`;
const dayKey = (day: { sectorCode: string; dayOfWeek: number }) => `${day.sectorCode}\0${day.dayOfWeek}`;

function csvChanges(current: readonly ShiftSheetDownloadRow[], proposed: readonly ParsedShiftSheet["rows"][number][]): CsvShiftChanges {
  const before = current.filter(row => row.nome_turno !== "FECHADO").map(row => ({ sectorCode: row.codigo_setor, dayOfWeek: row.dia_semana_iso, name: row.nome_turno, startsAt: row.hora_inicio, endsAt: row.hora_fim }));
  const after = proposed.filter(row => !row.closed).map(row => ({ sectorCode: row.codigo_setor, dayOfWeek: row.dayOfWeek, name: row.nome_turno, startsAt: row.hora_inicio, endsAt: row.hora_fim }));
  const beforeKeys = new Set(before.map(rangeKey)), afterKeys = new Set(after.map(rangeKey));
  const removedCandidates = before.filter(row => !afterKeys.has(rangeKey(row)));
  const addedCandidates = after.filter(row => !beforeKeys.has(rangeKey(row)));
  const changed: CsvShiftChanges["changed"] = [];
  const identity = (row: CsvShiftRange) => `${row.sectorCode}\0${row.dayOfWeek}\0${row.name}`;
  const addedByIdentity = new Map<string, { rows: CsvShiftRange[]; index: number }>();
  for (const row of addedCandidates) {
    const key = identity(row), bucket = addedByIdentity.get(key) ?? { rows: [], index: 0 };
    bucket.rows.push(row);
    addedByIdentity.set(key, bucket);
  }
  const matchedAdded = new Set<CsvShiftRange>(), matchedRemoved = new Set<CsvShiftRange>();
  for (const old of removedCandidates) {
    const bucket = addedByIdentity.get(identity(old));
    if (!bucket || bucket.index >= bucket.rows.length) continue;
    const replacement = bucket.rows[bucket.index++]!;
    changed.push({ before: old, after: replacement });
    matchedRemoved.add(old);
    matchedAdded.add(replacement);
  }
  const oldClosed = new Set(current.filter(row => row.nome_turno === "FECHADO").map(row => dayKey({ sectorCode: row.codigo_setor, dayOfWeek: row.dia_semana_iso })));
  const newClosed = new Set(proposed.filter(row => row.closed).map(row => dayKey({ sectorCode: row.codigo_setor, dayOfWeek: row.dayOfWeek })));
  return { added: addedCandidates.filter(row => !matchedAdded.has(row)), removed: removedCandidates.filter(row => !matchedRemoved.has(row)), changed,
    closedDays: proposed.filter(row => row.closed && !oldClosed.has(dayKey({ sectorCode: row.codigo_setor, dayOfWeek: row.dayOfWeek })))
      .map(row => ({ sectorCode: row.codigo_setor, dayOfWeek: row.dayOfWeek })),
    openedDays: current.filter(row => row.nome_turno === "FECHADO" && !newClosed.has(dayKey({ sectorCode: row.codigo_setor, dayOfWeek: row.dia_semana_iso })))
      .map(row => ({ sectorCode: row.codigo_setor, dayOfWeek: row.dia_semana_iso })),
  };
}

export class ShiftSheetService {
  constructor(private readonly repository: ShiftSheetRepository, private readonly reviewSecret: string, private readonly now = () => new Date()) {
    if (!reviewSecret) throw new Error("Chave de pré-validação do CSV não configurada.");
  }

  private sign(receipt: ReviewReceipt): string {
    const payload = Buffer.from(JSON.stringify(receipt)).toString("base64url");
    const signature = createHmac("sha256", this.reviewSecret).update(`shift-sheet-review.v1.${payload}`).digest("base64url");
    return `${payload}.${signature}`;
  }

  private verify(token: string, userId: number, expectedVersionId: number | null, input: Uint8Array): void {
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra !== undefined) throw new DomainError("SHIFT_REVIEW_INVALID", "Pré-validação inválida. Revise o CSV novamente.", 409);
    const actual = Buffer.from(signature, "base64url");
    const expected = createHmac("sha256", this.reviewSecret).update(`shift-sheet-review.v1.${payload}`).digest();
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new DomainError("SHIFT_REVIEW_INVALID", "Pré-validação inválida. Revise o CSV novamente.", 409);
    let receipt: ReviewReceipt;
    try { receipt = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as ReviewReceipt; }
    catch { throw new DomainError("SHIFT_REVIEW_INVALID", "Pré-validação inválida. Revise o CSV novamente.", 409); }
    if (receipt.v !== 1 || receipt.userId !== userId || receipt.baseVersionId !== expectedVersionId || receipt.sha256 !== digest(input) || !Number.isSafeInteger(receipt.expiresAt) || receipt.expiresAt <= this.now().getTime())
      throw new DomainError("SHIFT_REVIEW_INVALID", "O CSV, usuário, versão ou prazo não corresponde à pré-validação. Revise novamente.", 409);
  }

  async validate(input: Uint8Array): Promise<ShiftSheetValidation> {
    if (input.byteLength > MAX_SHIFT_SHEET_BYTES) {
      return { rows: [], issues: [{ reason: `arquivo excede ${MAX_SHIFT_SHEET_BYTES} bytes` }], warnings: [] };
    }
    const parsed = parseShiftSheet(input);
    const sectors = await this.repository.sectors();
    const sectorsByCode = new Map(sectors.map((sector) => [sector.code, sector]));
    const issues = [...parsed.issues];
    const warnings: ShiftSheetIssue[] = [];
    for (const row of parsed.rows) {
      const sector = sectorsByCode.get(row.codigo_setor);
      if (!sector || !sector.active) issues.push({ line: row.line, sectorCode: row.codigo_setor, reason: "código de setor desconhecido ou inativo" });
      else if (sector.name !== row.nome_setor) warnings.push({ line: row.line, sectorCode: row.codigo_setor, reason: "nome do setor diverge do cadastro" });
    }
    const activeCodes = new Set(sectors.filter((sector) => sector.active).map((sector) => sector.code));
    issues.push(...missingShiftDays(parsed.rows.map(row => ({ sectorCode: row.codigo_setor, dayOfWeek: row.dayOfWeek })), [...activeCodes], "dia_semana_iso"));
    return { rows: parsed.rows, issues, warnings };
  }

  async review(input: Uint8Array, userId: number) {
    return this.repository.reviewTransaction(async repository => {
      const current = await repository.currentVersion();
      const validation = await new ShiftSheetService(repository, this.reviewSecret, this.now).validate(input);
      const valid = validation.issues.length === 0;
      const legacy = current !== null && current.csvFormat !== 2;
      const warnings = [...validation.warnings];
      if (legacy) warnings.push({ reason: "A versão vigente é legada; diferenças por turno não podem ser calculadas com segurança." });
      if (valid && !legacy && current && !repository.currentSheetRows) throw new Error("Consulta da planilha vigente não configurada.");
      const previous = valid && !legacy && current ? await repository.currentSheetRows!() : [];
      const changes = valid && !legacy ? csvChanges(previous, validation.rows) : null;
      const affected = new Set<string>();
      if (changes) {
        for (const row of [...changes.added, ...changes.removed, ...changes.closedDays, ...changes.openedDays]) affected.add(row.sectorCode);
        for (const row of changes.changed) affected.add(row.after.sectorCode);
      } else for (const row of validation.rows) affected.add(row.codigo_setor);
      const expiresAt = valid ? this.now().getTime() + REVIEW_LIFETIME_MS : null;
      const sha256 = digest(input);
      return {
        valid, baseVersionId: current?.id ?? null, contentSha256: sha256,
        issues: validation.issues, warnings, affectedSectors: [...affected].sort(), changes,
        reviewToken: valid ? this.sign({ v: 1, userId, baseVersionId: current?.id ?? null, sha256, expiresAt: expiresAt! }) : null,
        reviewExpiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
      };
    });
  }

  async import(input: Uint8Array, userId: number, expectedVersionId: number | null, reviewToken: string): Promise<{ versionId: number; warnings: ShiftSheetIssue[] }> {
    this.verify(reviewToken, userId, expectedVersionId, input);
    const validation = await this.validate(input);
    if (validation.issues.length > 0) {
      if (this.repository.recordUploadAttempt) await this.repository.recordUploadAttempt(userId, "rejected", null, validation.issues);
      throw new DomainError("INVALID_SHIFT_SHEET", "A planilha contém erros impeditivos.", 400, validation.issues.map(({ line, field, sectorCode, reason }) => ({ line, field, sectorCode, message: reason })));
    }
    return this.repository.transaction(async (repository) => {
      this.verify(reviewToken, userId, expectedVersionId, input);
      const current = await repository.currentVersion();
      if ((current?.id ?? null) !== expectedVersionId) throw new DomainError("SHIFT_VERSION_CONFLICT", "A versão vigente mudou. Revise o CSV novamente.", 409,
        { expectedVersionId, currentVersionId: current?.id ?? null, currentVersionNumber: current?.versionNumber ?? null });
      const lockedValidation = await new ShiftSheetService(repository, this.reviewSecret, this.now).validate(input);
      if (lockedValidation.issues.length > 0) throw new DomainError("INVALID_SHIFT_SHEET", "A planilha contém erros impeditivos.", 400, lockedValidation.issues.map(({ line, field, sectorCode, reason }) => ({ line, field, sectorCode, message: reason })));
      let result: { versionId: number };
      try { result = await repository.replaceCurrentSheet(lockedValidation.rows, this.now(), userId); }
      catch (error) {
        if ((error as { code?: string }).code === "23514") throw new DomainError("SHIFT_SHEET_INCOMPLETE", "A lista de setores mudou durante a importação. Revise o CSV novamente.", 409);
        throw error;
      }
      if (repository.recordUploadAttempt) await repository.recordUploadAttempt(userId, "accepted", result.versionId, []);
      return { ...result, warnings: lockedValidation.warnings };
    });
  }

  async download(): Promise<Uint8Array> {
    if (!this.repository.currentSheetRows) throw new Error("Download de planilha não configurado.");
    const headers: readonly string[] = SHIFT_SHEET_HEADERS;
    const escape = (value: string | number): string => {
      const text = String(value);
      return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    const rows = await this.repository.currentSheetRows();
    if (rows.length === 0) throw new DomainError("SHIFT_SHEET_NOT_FOUND", "Não há planilha vigente para exportação.", 404);
    const content = [headers, ...rows.map((row) => headers.map((header) => escape(row[header as keyof ShiftSheetDownloadRow])))]
      .map((row) => row.join(";"))
      .join("\r\n");
    return new TextEncoder().encode(`\ufeff${content}\r\n`);
  }

  async template(): Promise<Uint8Array> {
    const sectors = (await this.repository.sectors()).filter((sector) => sector.active);
    const lines = [SHIFT_SHEET_HEADERS.join(";")];
    const escape = (value: string) => /[;"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    for (const sector of sectors) for (let day = 1; day <= 7; day++) lines.push(`${escape(sector.code)};${escape(sector.name)};FECHADO;00:00;00:00;${day}`);
    return new TextEncoder().encode(`\ufeff${lines.join("\r\n")}\r\n`);
  }
}
