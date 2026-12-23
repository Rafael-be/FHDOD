import { jest } from "@jest/globals";
import type postgres from "postgres";
import { TvWallService } from "../../src/modules/analytics/tv-wall.service.js";
import type { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";

const settings = { indicators: ["completionRate", "npsMean", "npsGroups"] as ("completionRate" | "npsMean" | "npsGroups")[], sectorIds: [7], periodDays: 7, refreshSeconds: 60 };
function fixture(value: unknown) {
  let current = settings;
  let configurationReads = 0, metricReads = 0;
  const sql = (async (parts: TemplateStringsArray) => {
    if (parts[0]?.includes("update tv_wall_configuration")) return [{ settings: current }];
    configurationReads++;
    return [{ settings: current }];
  }) as unknown as postgres.Sql;
  const analytics = { wallMetrics: async (filter: unknown, sectors: unknown) => {
    metricReads++;
    const window = filter as { from: string; to: string };
    expect(window.to).toMatch(/^2026-11-27T12:00:/);
    expect(new Date(window.to).getTime() - new Date(window.from).getTime()).toBe(7 * 86_400_000);
    expect(sectors).toEqual([7]);
    return { totalEvaluations: 0, evaluationTrend: [], ...(value as object), availability: {
      completionRate: value && typeof value === "object" && "completionRate" in value && value.completionRate !== null ? "available" : "no_data",
      npsMean: value && typeof value === "object" && "npsMean" in value && value.npsMean !== null ? "available" : "no_data",
      npsGroups: value && typeof value === "object" && "npsGroups" in value && value.npsGroups !== null ? "available" : "no_data",
      totalEvaluations: "available", evaluationTrend: "available",
    } };
  } } as AnalyticsRepository;
  return { service: new TvWallService(sql, analytics), readings: () => ({ configurationReads, metricReads }), change: (next: typeof settings) => { current = next; } };
}

test("returns only valid, finite contract values and keeps semantic nulls", async () => {
  const { service, readings } = fixture({ completionRate: null, npsMean: 7.25, npsGroups: { promoters: 20, passives: 40, detractors: 40 } });
  const now = new Date("2026-11-27T12:00:00Z");
  const expected = { refreshSeconds: 60, periodDays: 7, indicators: [
    { id: "completionRate", value: null, status: "no_data" }, { id: "npsMean", value: 7.3, status: "available" },
    { id: "npsGroups", value: { promoters: 20, passives: 40, detractors: 40 }, status: "available" },
  ] };
  expect(await service.display(now)).toEqual(expected);
  expect(await service.display(new Date(now.getTime() + 10_000))).toEqual(expected);
  expect(readings()).toEqual({ configurationReads: 2, metricReads: 1 });
  expect(await service.display(new Date(now.getTime() + 31_000))).toEqual(expected);
  expect(readings()).toEqual({ configurationReads: 3, metricReads: 2 });
});

test.each([
  { completionRate: Number.NaN, npsMean: null, npsGroups: null },
  { completionRate: Infinity, npsMean: null, npsGroups: null },
  { completionRate: 20, npsMean: "8", npsGroups: null },
  { completionRate: 20, npsMean: null },
  { completionRate: 20, npsMean: null, npsGroups: { promoters: 30, passives: null, detractors: 70 } },
  { completionRate: 20, npsMean: null, npsGroups: null, totalEvaluations: -1 },
])("rejects malformed aggregates without emitting apparently valid indicators", async value => {
  const { service, readings } = fixture(value);
  const now = new Date("2026-11-27T12:00:00Z");
  await expect(service.display(now)).rejects.toThrow("Agregados inválidos");
  await expect(service.display(now)).rejects.toThrow("Agregados inválidos");
  expect(readings().metricReads).toBe(2);
});

test("does not turn a failed aggregate query into zero and retries on the next request", async () => {
  let calls = 0;
  const sql = (async () => [{ settings }]) as unknown as postgres.Sql;
  const analytics = { wallMetrics: async () => {
    calls++;
    if (calls === 1) throw new Error("database unavailable");
    return { completionRate: null, npsMean: null, npsGroups: null, totalEvaluations: 0, evaluationTrend: [],
      availability: { completionRate: "no_data", npsMean: "no_data", npsGroups: "no_data",
        totalEvaluations: "available", evaluationTrend: "available" } };
  } } as AnalyticsRepository;
  const service = new TvWallService(sql, analytics);
  const now = new Date("2026-11-27T12:00:00Z");
  await expect(service.display(now)).rejects.toThrow("database unavailable");
  expect((await service.display(now)).indicators).toEqual([
    { id: "completionRate", value: null, status: "no_data" }, { id: "npsMean", value: null, status: "no_data" }, { id: "npsGroups", value: null, status: "no_data" },
  ]);
  expect(calls).toBe(2);
});

test("an empty administrative selection publishes no indicators or sector aggregates", async () => {
  const empty = { ...settings, indicators: [], sectorIds: [] };
  const sql = (async () => [{ settings: empty }]) as unknown as postgres.Sql;
  const wallMetrics = jest.fn(async () => { throw new Error("unexpected aggregate"); });
  const service = new TvWallService(sql, { wallMetrics } as unknown as AnalyticsRepository);
  expect(await service.display()).toEqual({ refreshSeconds: 60, periodDays: 7, indicators: [] });
  expect(wallMetrics).not.toHaveBeenCalled();
});

test("reads a published legacy NPS selection as NPS mean without changing stored settings", async () => {
  const legacy = { ...settings, indicators: ["nps", "npsGroups"] };
  const sql = (async () => [{ settings: legacy }]) as unknown as postgres.Sql;
  const wallMetrics = jest.fn(async () => ({ completionRate: 100, npsMean: 0, npsGroups: { promoters: 0, passives: 0, detractors: 100 },
    totalEvaluations: 1, evaluationTrend: [{ date: "2026-11-27", count: 1 }],
    availability: { completionRate: "available", npsMean: "available", npsGroups: "available",
      totalEvaluations: "available", evaluationTrend: "available" } }));
  const service = new TvWallService(sql, { wallMetrics } as unknown as AnalyticsRepository);
  expect((await service.configuration()).indicators).toEqual(["npsMean", "npsGroups"]);
  expect((await service.display(new Date("2026-11-27T12:00:00Z"))).indicators).toEqual([
    { id: "npsMean", value: 0, status: "available" },
    { id: "npsGroups", value: { promoters: 0, passives: 0, detractors: 100 }, status: "available" },
  ]);
  expect(legacy.indicators).toEqual(["nps", "npsGroups"]);
});
