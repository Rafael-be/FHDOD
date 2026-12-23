import { Router } from "express";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireRole, csrfProtection } from "../auth/auth.middleware.js";
import { tvSettings, type TvWallService } from "./tv-wall.service.js";
import type { RequestHandler } from "express";

export function publicWallRoutes(service: TvWallService, limiter?: RequestHandler) {
  const router = Router();
  const selection = z.strictObject({});
  router.get("/public/tv-wall", limiter ?? ((_req, _res, next) => next()), async (req, res) => {
    selection.parse(req.query);
    res.set("Cache-Control", "no-store").json({ data: await service.display(new Date()) });
  });
  router.get("/public/tv-wall/events", limiter ?? ((_req, _res, next) => next()), async (req, res, next) => {
    let cleanup: (() => void) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    try {
      selection.parse(req.query);
      let initialized = false;
      let changed = false;
      let lastData = "";
      const send = async () => {
        try {
          const data = JSON.stringify(await service.display(new Date()));
          if (data !== lastData && !res.destroyed) {
            lastData = data;
            res.write(`event: indicators\ndata: ${data}\n\n`);
          }
        }
        catch { res.write("event: refresh-error\ndata: {}\n\n"); }
      };
      cleanup = await service.subscribe(() => { if (initialized) void send(); else changed = true; });
      res.on("close", () => { cleanup?.(); if (heartbeat) clearInterval(heartbeat); });
      if (res.destroyed) { cleanup(); return; }
      const initial = await service.display(new Date());
      if (res.destroyed) return;
      res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.flushHeaders();
      lastData = JSON.stringify(initial);
      res.write(`event: indicators\ndata: ${lastData}\n\n`);
      initialized = true;
      if (changed) void send();
      heartbeat = setInterval(() => res.write(": keepalive\n\n"), 25_000);
    } catch (error) { cleanup?.(); if (heartbeat) clearInterval(heartbeat); next(error); }
  });
  return router;
}

export function wallConfigRoutes(service: TvWallService, auth: AuthService) {
  const router = Router();
  router.route("/tv-wall/config")
    .get(requireRole("superuser"), async (_req, res) => {
      res.set("Cache-Control", "no-store").json({ data: await service.configuration() });
    })
    .put(requireRole("superuser"), csrfProtection(auth), async (req, res) => {
      res.set("Cache-Control", "no-store").json({ data: await service.configure(tvSettings.parse(req.body)) });
    });
  return router;
}
