import { Router } from "express";
import { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import { csrfProtection, requireRole } from "../auth/auth.middleware.js";
import { rateLimitByIp } from "../../security/rate-limit.middleware.js";
import type { SecurityRateLimiter } from "../../security/rate-limiter.js";
import type { HomeSurveyService } from "./home-survey.service.js";

const uuid = z.uuid();
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const id = z.number().int().positive().max(2147483647);
const campaignInput = z.strictObject({
  name: z.string().trim().min(1).max(160),
  sectorIds: z.array(id).min(1).max(50).refine(ids => new Set(ids).size === ids.length),
  questions: z.array(z.strictObject({ sectorId: id, questionId: id, questionVersionId: id })).max(1000)
    .refine(items => new Set(items.map(item => `${item.sectorId}:${item.questionId}:${item.questionVersionId}`)).size === items.length).optional(),
});
const answersInput = z.strictObject({ answers: z.array(z.strictObject({
  questionId: id, status: z.enum(["answered", "skipped"]), score: z.number().int().min(0).max(10).nullable(),
})).min(1).max(1000) });

export function publicHomeSurveyRoutes(service: HomeSurveyService, limiter?: SecurityRateLimiter, limit = 180): Router {
  const router = Router();
  if (limiter) router.use("/public/home-surveys", rateLimitByIp(limiter, "home-survey-public", { limit, windowSeconds: 60 }, "SUBMISSION_RATE_LIMITED", "Muitas solicitações. Aguarde um momento."));
  router.get("/public/home-surveys/:token", async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await service.publicForm(token.parse(req.params.token)) }); }
    catch (error) { next(error); }
  });
  router.post("/public/home-surveys/:token/responses", async (req, res, next) => {
    try { res.status(201).set("Cache-Control", "no-store").json({ data: await service.submit(token.parse(req.params.token), answersInput.parse(req.body).answers) }); }
    catch (error) { next(error); }
  });
  return router;
}

export function homeSurveyRoutes(service: HomeSurveyService, auth: AuthService): Router {
  const router = Router();
  router.use("/home-surveys", requireRole("superuser", "sector_manager"));
  router.get("/home-surveys/campaigns", async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await service.listCampaigns(req.identity!) }); }
    catch (error) { next(error); }
  });
  router.post("/home-surveys/campaigns", csrfProtection(auth), async (req, res, next) => {
    try { res.status(201).set("Cache-Control", "no-store").json({ data: await service.createCampaign(req.identity!, campaignInput.parse(req.body)) }); }
    catch (error) { next(error); }
  });
  router.get("/home-surveys/campaigns/:campaignId", async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await service.campaignDetail(req.identity!, uuid.parse(req.params.campaignId)) }); }
    catch (error) { next(error); }
  });
  router.get("/home-surveys/campaigns/:campaignId/invites", async (req, res, next) => {
    try { res.set("Cache-Control", "no-store").json({ data: await service.listInvites(req.identity!, uuid.parse(req.params.campaignId)) }); }
    catch (error) { next(error); }
  });
  router.post("/home-surveys/campaigns/:campaignId/invites", csrfProtection(auth), async (req, res, next) => {
    try {
      const count = z.strictObject({ count: z.number().int().min(1).max(100) }).parse(req.body).count;
      res.status(201).set("Cache-Control", "no-store").json({ data: await service.createInvites(req.identity!, uuid.parse(req.params.campaignId), count) });
    } catch (error) { next(error); }
  });
  router.post("/home-surveys/invites/:inviteId/send", csrfProtection(auth), async (req, res, next) => {
    try { z.strictObject({}).parse(req.body); res.set("Cache-Control", "no-store").json({ data: await service.markSent(req.identity!, uuid.parse(req.params.inviteId)) }); }
    catch (error) { next(error); }
  });
  router.post("/home-surveys/invites/:inviteId/revoke", csrfProtection(auth), async (req, res, next) => {
    try { z.strictObject({}).parse(req.body); res.set("Cache-Control", "no-store").json({ data: await service.revoke(req.identity!, uuid.parse(req.params.inviteId)) }); }
    catch (error) { next(error); }
  });
  router.get("/home-surveys/campaigns/:campaignId/statistics", async (req, res, next) => {
    try {
      const query = z.strictObject({ sectorId: z.coerce.number().int().positive().optional() }).parse(req.query);
      res.set("Cache-Control", "no-store").json({ data: await service.statistics(req.identity!, uuid.parse(req.params.campaignId), query.sectorId) });
    } catch (error) { next(error); }
  });
  return router;
}
