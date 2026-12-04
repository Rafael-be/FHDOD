import { z } from "zod";
import { validateShiftSchedule, type ShiftScheduleIssue, type ShiftScheduleInput } from "./shift-schedule.validation.js";

export const SHIFT_SHEET_HEADERS = ["codigo_setor", "nome_setor", "nome_turno", "hora_inicio", "hora_fim", "dia_semana_iso"] as const;
const rowSchema = z.object({ codigo_setor: z.string().trim().min(1), nome_setor: z.string().trim().min(1), nome_turno: z.string().trim().min(1), hora_inicio: z.string().trim().min(1), hora_fim: z.string().trim().min(1), dia_semana_iso: z.string().trim().min(1) });
export type ShiftSheetRow = z.infer<typeof rowSchema> & { line: number; startsAt: number; endsAt: number; dayOfWeek: number; closed: boolean };
export type ShiftSheetIssue = ShiftScheduleIssue;
export type ParsedShiftSheet = { rows: ShiftSheetRow[]; issues: ShiftSheetIssue[] };

function parseLine(line: string): { values: string[]; error?: string } {
  const values: string[] = []; let current = "", quoted = false, closed = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quoted) {
      if (char === '"') { if (line[index + 1] === '"') { current += '"'; index++; } else { quoted = false; closed = true; } }
      else current += char;
    } else if (char === ";") { values.push(current); current = ""; closed = false; }
    else if (char === '"') { if (current || closed) return { values, error: "aspas em posição inválida" }; quoted = true; }
    else { if (closed) return { values, error: "aspas em posição inválida" }; current += char; }
  }
  if (quoted) return { values, error: "aspas não terminadas" };
  values.push(current); return { values };
}

export function parseShiftSheet(input: Uint8Array): ParsedShiftSheet {
  if (!input.length) return { rows: [], issues: [{ reason: "arquivo vazio" }] };
  if (input[0] !== 0xef || input[1] !== 0xbb || input[2] !== 0xbf) return { rows: [], issues: [{ reason: "arquivo deve usar UTF-8 com BOM" }] };
  let content: string;
  try { content = new TextDecoder("utf-8", { fatal: true }).decode(input); }
  catch { return { rows: [], issues: [{ reason: "codificação UTF-8 inválida" }] }; }
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 2) return { rows: [], issues: [{ reason: "arquivo sem dados" }] };
  const header = parseLine(lines[0]!);
  if (header.error || header.values.map(value => value.trim()).join(";") !== SHIFT_SHEET_HEADERS.join(";")) return { rows: [], issues: [{ line: 1, reason: "estrutura de colunas inválida" }] };

  type Candidate = ShiftScheduleInput & { value: z.infer<typeof rowSchema>; line: number };
  const candidates: Candidate[] = [];
  const issues: ShiftSheetIssue[] = [];
  for (let index = 1; index < lines.length; index++) {
    if (!lines[index]!.trim()) continue;
    const line = index + 1, csv = parseLine(lines[index]!);
    if (csv.error || csv.values.length !== SHIFT_SHEET_HEADERS.length) { issues.push({ line, reason: csv.error ?? "quantidade de colunas inválida" }); continue; }
    const parsed = rowSchema.safeParse(Object.fromEntries(SHIFT_SHEET_HEADERS.map((key, i) => [key, csv.values[i] ?? ""])));
    if (!parsed.success) { for (const error of parsed.error.issues) issues.push({ line, field: String(error.path[0]), reason: "campo obrigatório vazio" }); continue; }
    const value = parsed.data;
    candidates.push({ value, line, sectorCode: value.codigo_setor, dayOfWeek: /^[1-7]$/.test(value.dia_semana_iso) ? Number(value.dia_semana_iso) : Number.NaN, name: value.nome_turno, startTime: value.hora_inicio, endTime: value.hora_fim });
  }
  const validation = validateShiftSchedule(candidates, [], { day: "dia_semana_iso", name: "nome_turno", start: "hora_inicio", end: "hora_fim" });
  return {
    rows: validation.rows.map(row => ({ ...row.value, line: row.line, startsAt: row.startsAt, endsAt: row.endsAt, dayOfWeek: row.dayOfWeek, closed: row.closed })),
    issues: [...issues, ...validation.issues],
  };
}
