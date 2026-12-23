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
  const wallMetrics = jest.fn(async () => ({ completionRate: 50, npsMean: 7.25,
    npsGroups: { promoters: 40, passives: 30, detractors: 30 }, totalEvaluations: 5,
    evaluationTrend: [{ date: "2050-01-02", count: 5 }],
    availability: { completionRate: "available", npsMean: "available", npsGroups: "available",
      totalEvaluations: "available", evaluationTrend: "available" } }));
  const service = new TvWallService(sql, { wallMetrics } as unknown as AnalyticsRepository);
  jest.spyOn(service, "configuration").mockResolvedValue({ indicators: ["npsMean"], sectorIds: [2, 3], periodDays: 1, refreshSeconds: 30 });
  const now = new Date("2050-01-02T03:00:00Z");
  const changed = jest.fn();
  try {
    const close = await service.subscribe(changed);
    await Promise.all([service.display(now), service.display(now)]);
    expect(wallMetrics).toHaveBeenCalledTimes(1);
    expect(wallMetrics).toHaveBeenCalledWith(expect.anything(), [2, 3]);
    notify("4");
    await jest.advanceTimersByTimeAsync(250);
    expect(changed).not.toHaveBeenCalled();
    notify("2"); notify("2"); notify("3");
    await jest.advanceTimersByTimeAsync(250);
    expect(changed).toHaveBeenCalledTimes(1);
    await service.display(now);
    expect(wallMetrics).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(changed).toHaveBeenCalledTimes(2);
    await service.display(new Date(now.getTime() + 30_000));
    expect(wallMetrics).toHaveBeenCalledTimes(3);
    close();
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
