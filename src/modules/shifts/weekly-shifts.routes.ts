import { Router } from "express";
import { z } from "zod";
import { csrfProtection, requireRole } from "../auth/auth.middleware.js";
import type { AuthService } from "../auth/auth.service.js";
import type { WeeklyShiftService } from "./weekly-shifts.service.js";

const id = z.coerce.number().int().positive();
const week = z.object({ days: z.array(z.object({
  dayOfWeek: z.number().int(), isClosed: z.boolean(),
  ranges: z.array(z.object({ name: z.string(), startsAt: z.string(), endsAt: z.string() }).strict()),
}).strict()).max(30) }).strict();

export function weeklyShiftRoutes(service: WeeklyShiftService, auth: AuthService): Router {
  const router = Router();
  router.use("/sectors/:id/shifts", requireRole("superuser"));
  router.get("/sectors/:id/shifts", async (request, response, next) => {
    try { response.json({ data: await service.week(id.parse(request.params.id)) }); } catch (error) { next(error); }
  });
  router.get("/sectors/:id/shifts/versions", async (request, response, next) => {
    try {
      const pagination = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }).parse(request.query);
      response.json({ data: await service.versions(id.parse(request.params.id), pagination.page, pagination.pageSize) });
    } catch (error) { next(error); }
  });
  router.get("/sectors/:id/shifts/versions/:versionId", async (request, response, next) => {
    try { response.json({ data: await service.versionDetail(id.parse(request.params.id), id.parse(request.params.versionId)) }); } catch (error) { next(error); }
  });
  router.post("/sectors/:id/shifts/validate", csrfProtection(auth), async (request, response, next) => {
    try { response.json({ data: await service.validate(id.parse(request.params.id), week.parse(request.body)) }); } catch (error) { next(error); }
  });
  router.post("/sectors/:id/shifts/publish", csrfProtection(auth), async (request, response, next) => {
    try {
      const body = week.extend({ expectedVersionId: id.nullable() }).parse(request.body);
      response.json({ data: await service.publish(id.parse(request.params.id), body.expectedVersionId, { days: body.days }, request.identity!.userId) });
    } catch (error) { next(error); }
  });
  router.get("/shift-sheets/current/metadata", requireRole("superuser"), async (_request, response, next) => {
    try { response.json({ data: await service.metadata() }); } catch (error) { next(error); }
  });
  return router;
}
