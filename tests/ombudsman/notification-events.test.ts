import { jest } from "@jest/globals";
import { OmbudsmanService } from "../../src/modules/ombudsman/ombudsman.service.js";
import type { OmbudsmanRepository } from "../../src/modules/ombudsman/ombudsman.repository.js";
import type { Clock } from "../../src/shared/core.js";

it("groups unique new tickets and status changes in one short notification window", async () => {
  jest.useFakeTimers();
  let notify!: (value: string) => void;
  const unlisten = jest.fn(async () => undefined);
  const repository = { onChanged: async (callback: (value: string) => void) => {
    notify = callback; return { unlisten };
  } } as unknown as OmbudsmanRepository;
  const service = new OmbudsmanService(repository, { now: () => new Date() } as Clock);
  const actor = { userId: 1, sessionId: "test", role: "superuser" as const, mustChangePassword: false };
  const received: unknown[] = [];
  try {
    const close = await service.subscribe(actor, change => received.push(change));
    notify("new:1"); notify("new:1"); notify("new:2"); notify("updated:3");
    await jest.advanceTimersByTimeAsync(2_999);
    expect(received).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(received).toEqual([{ type: "ombudsman.new", count: 2 }, { type: "ombudsman.updated", count: 1 }]);
    close();
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
