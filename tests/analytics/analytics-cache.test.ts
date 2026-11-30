import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { jest } from "@jest/globals";
import type { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";

it("shares concurrent calculations, scopes the cache by actor, and invalidates after a database event", async () => {
  let changed: (() => void) | undefined;
  let calculations = 0;
  const repository = {
    onChanged: async (callback: () => void) => { changed = callback; },
    sectorIds: async (userId: number) => userId === 1 ? [2] : [3],
    dashboard: async () => { calculations++; return { sessions: { started: calculations } }; },
  } as unknown as AnalyticsRepository;
  const service = new AnalyticsService(repository);
  const filter = { from: "2050-01-01T00:00:00Z", to: "2050-01-02T00:00:00Z" };
  const actor = (userId: number) => ({ userId, sessionId: "test", role: "sector_manager" as const, mustChangePassword: false });
  const [a, b] = await Promise.all([service.dashboard(actor(1), filter), service.dashboard(actor(1), filter)]);
  expect(a).toEqual(b);
  expect(calculations).toBe(1);
  await service.dashboard(actor(2), filter);
  expect(calculations).toBe(2);
  changed?.();
  await service.dashboard(actor(1), filter);
  expect(calculations).toBe(3);
  await service.dashboard(actor(1), filter, true);
  expect(calculations).toBe(4);
  jest.useFakeTimers();
  try {
    await service.dashboard(actor(1), filter);
    await jest.advanceTimersByTimeAsync(30 * 60_000 + 1);
    await service.dashboard(actor(1), filter);
    expect(calculations).toBe(5);
  } finally { jest.useRealTimers(); }
});
