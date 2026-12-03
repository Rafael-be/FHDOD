import { jest } from "@jest/globals";
import type postgres from "postgres";
import { TvWallService } from "../../src/modules/analytics/tv-wall.service.js";
import type { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";

it("reuses one aggregate for multiple viewers and refreshes after grouped database changes", async () => {
  jest.useFakeTimers();
  let notify!: (value: string) => void;
  const unlisten = jest.fn(async () => undefined);
  const sql = { listen: async (_channel: string, callback: (value: string) => void) => {
    notify = callback; return { unlisten };
  } } as unknown as postgres.Sql;
  const wallMetrics = jest.fn(async () => ({ completionRate: 50, nps: 10,
    npsGroups: { promoters: 40, passives: 30, detractors: 30 }, availability: { completionRate: "available", nps: "available", npsGroups: "available" } }));
  const service = new TvWallService(sql, { wallMetrics } as unknown as AnalyticsRepository);
  jest.spyOn(service, "configuration").mockResolvedValue({ indicators: ["nps"], sectorIds: [2, 3], periodDays: 1, refreshSeconds: 30 });
  const now = new Date("2050-01-02T03:00:00Z");
  const changed = jest.fn();
  try {
    const close = await service.subscribe(changed);
    await Promise.all([service.display(now, [2]), service.display(now, [2])]);
    expect(wallMetrics).toHaveBeenCalledTimes(1);
    await expect(service.display(now, [4])).rejects.toMatchObject({ code: "TV_WALL_SECTOR_INVALID" });
    notify("2"); notify("2"); notify("3");
    await jest.advanceTimersByTimeAsync(3_000);
    expect(changed).toHaveBeenCalledTimes(1);
    await service.display(now, [2]);
    expect(wallMetrics).toHaveBeenCalledTimes(2);
    close();
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
