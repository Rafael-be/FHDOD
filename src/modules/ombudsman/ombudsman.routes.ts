import { Router } from "express";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { authenticate, csrfProtection, requireRole } from "../auth/auth.middleware.js";
import type { SecurityRateLimiter } from "../../security/rate-limiter.js";
import { rateLimitByIp } from "../../security/rate-limit.middleware.js";
import type { OmbudsmanService } from "./ombudsman.service.js";
import { ticketStatuses, ticketTypes } from "./ombudsman.repository.js";
import { optionalBrazilianPhone } from "./ombudsman.validation.js";

const id=z.coerce.number().int().positive();
const create=z.strictObject({sectorId:id,ticketType:z.enum(ticketTypes),body:z.string().trim().min(1).max(300),phone:optionalBrazilianPhone,acceptedPolicyVersionId:id.optional(),policyAccepted:z.literal(true)});
const filters=z.object({sectorId:id.optional(),ticketType:z.enum(ticketTypes).optional(),status:z.enum(ticketStatuses).optional(),view:z.enum(["recent","all","open","in_progress","resolved"]).optional(),from:z.iso.datetime({offset:true}).optional(),to:z.iso.datetime({offset:true}).optional(),page:z.coerce.number().int().positive().default(1),pageSize:z.coerce.number().int().min(1).max(100).default(20)});
export function ombudsmanRoutes(service:OmbudsmanService,auth:AuthService,limiter?:SecurityRateLimiter,publicLimit=180):Router {
  const router=Router();
  const publicLimiter=limiter ? rateLimitByIp(limiter,"ombudsman-public",{limit:publicLimit,windowSeconds:60},"OMBUDSMAN_RATE_LIMITED","Muitas solicitações. Aguarde um momento.") : (_req:import("express").Request,_res:import("express").Response,next:import("express").NextFunction)=>next();
  router.post("/public/ombudsman/tickets",publicLimiter,async(req,res,next)=>{try{const input=create.parse(req.body);res.status(201).json({data:await service.create(input)});}catch(error){next(error);}});
  const admin=Router(); admin.use(authenticate(auth),requireRole("superuser"));
  admin.get("/tickets",async(req,res,next)=>{try{res.json({data:await service.list(req.identity!,filters.parse(req.query))});}catch(error){next(error);}});
  admin.get("/tickets/:id",async(req,res,next)=>{try{res.json({data:await service.get(req.identity!,id.parse(req.params.id))});}catch(error){next(error);}});
  admin.patch("/tickets/:id/status",csrfProtection(auth),async(req,res,next)=>{try{const body=z.strictObject({status:z.enum(ticketStatuses)}).parse(req.body);res.json({data:await service.updateStatus(req.identity!,id.parse(req.params.id),body.status)});}catch(error){next(error);}});
  admin.get("/tickets/:id/comments",async(req,res,next)=>{try{res.json({data:await service.comments(req.identity!,id.parse(req.params.id),z.object({page:z.coerce.number().int().positive().default(1),pageSize:z.coerce.number().int().min(1).max(100).default(100)}).parse(req.query))});}catch(error){next(error);}});
  admin.post("/tickets/:id/comments",csrfProtection(auth),async(req,res,next)=>{try{const body=z.strictObject({body:z.string().trim().min(1).max(2000)}).parse(req.body);res.status(201).json({data:await service.addComment(req.identity!,id.parse(req.params.id),body.body)});}catch(error){next(error);}});
  admin.get("/notifications", async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await service.notifications(req.identity!) }); }
    catch (error) { next(error); }
  });
  admin.post("/notifications/seen", csrfProtection(auth), async (req, res, next) => {
    try { res.json({ data: await service.markNotificationsSeen(req.identity!) }); }
    catch (error) { next(error); }
  });
  admin.put("/notifications/preferences", csrfProtection(auth), async (req, res, next) => {
    try {
      const body = z.strictObject({ toastsEnabled: z.boolean() }).parse(req.body);
      res.json({ data: await service.setToastsEnabled(req.identity!, body.toastsEnabled) });
    } catch (error) { next(error); }
  });
  admin.get("/notifications/events", async (req, res, next) => {
    let cleanup: (() => void) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    try {
      const actor = req.identity!;
      const state = await service.notifications(actor);
      res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.flushHeaders();
      res.on("close", () => { cleanup?.(); if (heartbeat) clearInterval(heartbeat); });
      res.write(`event: notification\ndata: ${JSON.stringify({ type: "ombudsman.recovery", count: state.unseenCount,
        grouped: false, recovery: true, toastsEnabled: state.toastsEnabled })}\n\n`);
      cleanup = await service.subscribe(actor, change => {
        void service.notifications(actor).then(latest => {
          res.write(`event: notification\ndata: ${JSON.stringify({ ...change, grouped: change.count > 1,
            recovery: false, unseenCount: latest.unseenCount, toastsEnabled: latest.toastsEnabled })}\n\n`);
        }).catch(() => res.write("event: refresh-error\ndata: {}\n\n"));
      });
      if (res.destroyed) { cleanup(); return; }
      heartbeat = setInterval(() => res.write(": keepalive\n\n"), 25_000);
    } catch (error) {
      cleanup?.();
      if (heartbeat) clearInterval(heartbeat);
      next(error);
    }
  });
  router.use("/ombudsman",admin);
  return router;
}
