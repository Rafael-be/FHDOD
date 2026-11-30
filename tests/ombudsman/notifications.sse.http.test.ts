import { createApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config/env.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";
import type { OmbudsmanService } from "../../src/modules/ombudsman/ombudsman.service.js";

it("requires authentication and restores the unseen count on each SSE reconnection", async () => {
  let viewers = 0;
  let unseenCount = 3;
  const service = {
    notifications: async () => ({ unseenCount, toastsEnabled: false }),
    subscribe: async () => { viewers++; return () => { viewers--; }; },
  } as unknown as OmbudsmanService;
  const auth = {
    authenticate: async () => ({ userId: 1, sessionId: "test", role: "superuser", mustChangePassword: false }),
  } as unknown as AuthService;
  const app = createApp({ NODE_ENV: "test" } as AppConfig, { authService: auth, ombudsmanService: service });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing local server address");
    const endpoint = `http://127.0.0.1:${address.port}/api/ombudsman/notifications/events`;
    expect((await fetch(endpoint)).status).toBe(401);
    for (const count of [3, 5]) {
      unseenCount = count;
      const controller = new AbortController();
      const response = await fetch(endpoint, { headers: { Cookie: "access_token=test" }, signal: controller.signal });
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      const first = new TextDecoder().decode((await reader.read()).value);
      expect(first).toContain("event: notification");
      expect(first).toContain(`"count":${count}`);
      expect(first).toContain('"recovery":true');
      controller.abort();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(viewers).toBe(0);
    }
  } finally { server.close(); }
});
