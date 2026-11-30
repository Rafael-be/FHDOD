import { Router } from "express";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { requireRole, csrfProtection } from "../auth/auth.middleware.js";
import { tvSettings, type TvWallService } from "./tv-wall.service.js";
import type { RequestHandler } from "express";

export function publicWallRoutes(service: TvWallService, limiter?: RequestHandler) {
  const router = Router();
  const selection = z.strictObject({ sectorIds: z.string().regex(/^\d+(,\d+)*$/).transform(value => [...new Set(value.split(",").map(Number))])
    .pipe(z.array(z.number().int().positive()).min(1).max(200)).optional() });
  router.get("/public/tv-wall", limiter ?? ((_req, _res, next) => next()), async (req, res) => {
    const selected = selection.parse(req.query);
    res.set("Cache-Control", "no-store").json({ data: await service.display(new Date(), selected.sectorIds) });
  });
  router.get("/public/tv-wall/events", limiter ?? ((_req, _res, next) => next()), async (req, res, next) => {
    let cleanup: (() => void) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    try {
      const selected = selection.parse(req.query);
      const initial = await service.display(new Date(), selected.sectorIds);
      res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.flushHeaders();
      res.on("close", () => { cleanup?.(); if (heartbeat) clearInterval(heartbeat); });
      const send = async () => {
        try { res.write(`event: indicators\ndata: ${JSON.stringify(await service.display(new Date(), selected.sectorIds))}\n\n`); }
        catch { res.write("event: refresh-error\ndata: {}\n\n"); }
      };
      res.write(`event: indicators\ndata: ${JSON.stringify(initial)}\n\n`);
      cleanup = await service.subscribe(() => { void send(); });
      if (res.destroyed) { cleanup(); return; }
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
