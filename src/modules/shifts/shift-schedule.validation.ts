export type ShiftScheduleIssue = {
  line?: number;
  field?: string;
  sectorCode?: string;
  dayOfWeek?: number;
  rangeIndex?: number;
  reason: string;
};

export type ShiftScheduleInput = {
  sectorCode: string;
  dayOfWeek: number;
  name: string;
  startTime: string;
  endTime: string;
  line?: number;
  rangeIndex?: number;
};

export type ValidShiftScheduleRow<T extends ShiftScheduleInput> = T & {
  name: string;
  startsAt: number;
  endsAt: number;
  closed: boolean;
};

export function parseShiftTime(value: string): number | undefined {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return undefined;
  const [hour, minute] = value.split(":").map(Number);
  return hour! * 60 + minute!;
}

export function missingShiftDays(
  rows: readonly Pick<ShiftScheduleInput, "sectorCode" | "dayOfWeek">[],
  expectedSectorCodes: readonly string[],
  field = "dayOfWeek",
): ShiftScheduleIssue[] {
  const present = new Set(rows.map(row => `${row.sectorCode}:${row.dayOfWeek}`));
  const issues: ShiftScheduleIssue[] = [];
  for (const sectorCode of expectedSectorCodes) for (let day = 1; day <= 7; day++) {
    if (!present.has(`${sectorCode}:${day}`)) issues.push({ sectorCode, dayOfWeek: day, field, reason: `dia ${day} sem funcionamento ou FECHADO explícito` });
  }
  return issues;
}

export function validateShiftSchedule<T extends ShiftScheduleInput>(
  input: readonly T[],
  expectedSectorCodes: readonly string[] = [],
  fields = { day: "dayOfWeek", name: "name", start: "startTime", end: "endTime" },
): { rows: ValidShiftScheduleRow<T>[]; issues: ShiftScheduleIssue[] } {
  const rows: ValidShiftScheduleRow<T>[] = [];
  const issues: ShiftScheduleIssue[] = [];
  const seen = new Set<string>();

  for (const row of input) {
    const context = { line: row.line, sectorCode: row.sectorCode, dayOfWeek: row.dayOfWeek, rangeIndex: row.rangeIndex };
    const name = row.name.trim();
    const start = parseShiftTime(row.startTime);
    const end = parseShiftTime(row.endTime);
    if (!Number.isInteger(row.dayOfWeek) || row.dayOfWeek < 1 || row.dayOfWeek > 7)
      issues.push({ ...context, field: fields.day, reason: "dia da semana inválido" });
    if (!name) issues.push({ ...context, field: fields.name, reason: "campo obrigatório vazio" });
    if (start === undefined) issues.push({ ...context, field: fields.start, reason: "utilize o formato HH:mm" });
    if (end === undefined) issues.push({ ...context, field: fields.end, reason: "utilize o formato HH:mm" });
    if (!name || start === undefined || end === undefined || !Number.isInteger(row.dayOfWeek) || row.dayOfWeek < 1 || row.dayOfWeek > 7) continue;

    const closed = name === "FECHADO";
    if (closed ? start !== 0 || end !== 0 : start === end) {
      issues.push({ ...context, field: fields.end, reason: closed ? "FECHADO exige 00:00;00:00" : "hora inicial e final não podem ser iguais" });
      continue;
    }
    const key = `${row.sectorCode}:${row.dayOfWeek}:${name}:${start}:${end}`;
    if (seen.has(key)) {
      issues.push({ ...context, reason: "faixa duplicada" });
      continue;
    }
    seen.add(key);
    rows.push({ ...row, name, startsAt: start, endsAt: end, closed });
  }

  const groups = new Map<string, ValidShiftScheduleRow<T>[]>();
  for (const row of rows) {
    const key = `${row.sectorCode}:${row.dayOfWeek}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) if (group.some(row => row.closed) && (group.length !== 1 || !group[0]!.closed))
    issues.push({ line: group[0]!.line, sectorCode: group[0]!.sectorCode, dayOfWeek: group[0]!.dayOfWeek, rangeIndex: group[0]!.rangeIndex, reason: "FECHADO deve ser a única linha do dia" });

  const segments = new Map<string, { start: number; end: number; row: ValidShiftScheduleRow<T>; day: number }[]>();
  for (const row of rows.filter(row => !row.closed)) {
    const add = (day: number, start: number, end: number) => {
      if (start === end) return;
      const key = `${row.sectorCode}:${day}`;
      segments.set(key, [...(segments.get(key) ?? []), { start, end, row, day }]);
    };
    add(row.dayOfWeek, row.startsAt, row.endsAt > row.startsAt ? row.endsAt : 1440);
    if (row.endsAt < row.startsAt) add(row.dayOfWeek % 7 + 1, 0, row.endsAt);
  }
  for (const [key, entries] of segments) {
    entries.sort((a, b) => a.start - b.start || a.end - b.end);
    let end = 0;
    for (const entry of entries) {
      if (entry.start < end) issues.push({ line: entry.row.line, sectorCode: entry.row.sectorCode, dayOfWeek: entry.day, rangeIndex: entry.row.rangeIndex, reason: "sobreposição de faixas" });
      end = Math.max(end, entry.end);
    }
    if (groups.get(key)?.some(row => row.closed)) issues.push({ line: entries[0]!.row.line, sectorCode: entries[0]!.row.sectorCode, dayOfWeek: entries[0]!.day, rangeIndex: entries[0]!.row.rangeIndex, reason: "faixa invade dia FECHADO" });
  }
  issues.push(...missingShiftDays(rows, expectedSectorCodes, fields.day));
  return { rows, issues };
}
