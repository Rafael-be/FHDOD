import { missingShiftDays, validateShiftSchedule, type ShiftScheduleInput } from "../../src/modules/shifts/shift-schedule.validation.js";

const row = (dayOfWeek: number, name: string, startTime: string, endTime: string): ShiftScheduleInput =>
  ({ sectorCode: "uti", dayOfWeek, name, startTime, endTime });
const closed = (dayOfWeek: number) => row(dayOfWeek, "FECHADO", "00:00", "00:00");

describe("shared weekly shift validation", () => {
  it("accepts seven explicit days, gaps, adjacent shifts and an overnight range", () => {
    const week = [row(1, "Dia", "08:00", "12:00"), row(1, "Tarde", "12:00", "16:00"),
      row(1, "Noite", "22:00", "02:00"), row(2, "Dia", "08:00", "16:00"),
      ...[3, 4, 5, 6, 7].map(closed)];
    const result = validateShiftSchedule(week, ["uti"]);
    expect(result.issues).toEqual([]);
    expect(result.rows).toHaveLength(9);
    expect(result.rows[2]).toMatchObject({ startsAt: 1320, endsAt: 120, closed: false });
  });

  it("identifies missing days without treating a gap as closed", () => {
    expect(missingShiftDays([row(1, "Dia", "08:00", "12:00")], ["uti"]))
      .toEqual(expect.arrayContaining([expect.objectContaining({ dayOfWeek: 2, field: "dayOfWeek" })]));
    expect(validateShiftSchedule([row(1, "Dia", "08:00", "12:00")], ["uti"]).issues).toHaveLength(6);
  });

  it("rejects duplicates, invalid times and a closed day with another range", () => {
    const result = validateShiftSchedule([row(1, "Dia", "08:00", "12:00"), row(1, "Dia", "08:00", "12:00"),
      closed(2), row(2, "Noite", "22:00", "02:00"), row(3, "Inválido", "24:00", "02:00")]);
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: "faixa duplicada", dayOfWeek: 1 }),
      expect.objectContaining({ reason: "FECHADO deve ser a única linha do dia", dayOfWeek: 2 }),
      expect.objectContaining({ field: "startTime", dayOfWeek: 3 }),
    ]));
  });

  it("detects overlap from Sunday into Monday and a shift invading FECHADO", () => {
    const overlap = validateShiftSchedule([row(7, "Noite", "22:00", "06:00"), row(1, "Manhã", "05:00", "12:00")]);
    expect(overlap.issues).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "sobreposição de faixas", dayOfWeek: 1 })]));
    const closedDay = validateShiftSchedule([row(7, "Noite", "22:00", "06:00"), closed(1)]);
    expect(closedDay.issues).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "faixa invade dia FECHADO", dayOfWeek: 1 })]));
  });

  it("retains range position for structured calendar errors", () => {
    const result = validateShiftSchedule([{ ...row(4, "Dia", "09:00", "09:00"), rangeIndex: 2 }]);
    expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ dayOfWeek: 4, rangeIndex: 2, field: "endTime" })]));
  });
});
