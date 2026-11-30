import { createApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config/env.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";
import type { TvWallService } from "../../src/modules/analytics/tv-wall.service.js";

it("sends the latest indicators on every SSE connection and cleans up disconnected viewers", async () => {
  let viewers = 0;
  let closed = 0;
  const wall = {
    display: async () => ({ periodDays: 1, refreshSeconds: 30, indicators: [{ id: "nps", value: 10 }] }),
    subscribe: async () => { viewers++; return () => { viewers--; closed++; }; },
  } as unknown as TvWallService;
  const auth = {} as AuthService;
  const app = createApp({ NODE_ENV: "test" } as AppConfig, { authService: auth, tvWallService: wall });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing local server address");
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const response = await fetch(`http://127.0.0.1:${address.port}/api/public/tv-wall/events`, { signal: controller.signal });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const reader = response.body!.getReader();
      const first = new TextDecoder().decode((await reader.read()).value);
      expect(first).toContain("event: indicators");
      expect(first).toContain('"value":10');
      controller.abort();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(viewers).toBe(0);
    }
    expect(closed).toBe(2);
  } finally { server.close(); }
});
