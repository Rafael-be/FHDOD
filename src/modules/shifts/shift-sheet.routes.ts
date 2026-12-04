import { Router } from "express";
import { DomainError } from "../../shared/core.js";
import { csrfProtection, requireRole } from "../auth/auth.middleware.js";
import type { AuthService } from "../auth/auth.service.js";
import type { ShiftSheetService } from "./shift-sheet.service.js";

export function shiftSheetRoutes(service: ShiftSheetService, auth: AuthService): Router {
  const router = Router();
  router.use("/shift-sheets", requireRole("superuser"));
  router.post("/shift-sheets/validate", csrfProtection(auth), async (request, response, next) => {
    try {
      if (!Buffer.isBuffer(request.body)) throw new DomainError("INVALID_SHIFT_SHEET_BODY", "Envie a planilha como corpo binário.", 400);
      response.set("Cache-Control", "no-store").json({ data: await service.review(new Uint8Array(request.body), request.identity!.userId) });
    } catch (error) { next(error); }
  });
  router.get("/shift-sheets/template", async (_request, response, next) => {
    try {
      const csv = await service.template();
      response.status(200).type("text/csv; charset=utf-8").set("Content-Disposition", "attachment; filename=modelo-horarios.csv").send(Buffer.from(csv));
    } catch (error) { next(error); }
  });
  router.get("/shift-sheets/current/export", async (_request, response, next) => {
    try {
      const csv = await service.download();
      response.status(200).type("text/csv; charset=utf-8").set("Content-Disposition", "attachment; filename=planilha-horarios.csv").send(Buffer.from(csv));
    } catch (error) { next(error); }
  });
  router.get("/shift-sheets", async (_request, response, next) => {
    try {
      const csv = await service.download();
      response.status(200).type("text/csv; charset=utf-8").set("Content-Disposition", "attachment; filename=planilha-turnos.csv").send(Buffer.from(csv));
    } catch (error) {
      next(error);
    }
  });
  router.post("/shift-sheets", csrfProtection(auth), async (request, response, next) => {
    try {
      if (!Buffer.isBuffer(request.body)) {
        response.status(400).json({ error: { code: "INVALID_SHIFT_SHEET_BODY", message: "Envie a planilha como corpo binário." } });
        return;
      }
      const expectedHeader = request.get("X-Expected-Shift-Version");
      const reviewToken = request.get("X-Shift-Sheet-Review-Token");
      if (!expectedHeader || !/^(0|[1-9]\d*)$/.test(expectedHeader) || !Number.isSafeInteger(Number(expectedHeader)))
        throw new DomainError("SHIFT_PRECONDITION_REQUIRED", "Informe X-Expected-Shift-Version (0 quando não houver versão vigente).", 428);
      if (!reviewToken) throw new DomainError("SHIFT_REVIEW_REQUIRED", "Pré-valide o CSV e informe X-Shift-Sheet-Review-Token.", 428);
      const result = await service.import(new Uint8Array(request.body), request.identity!.userId, Number(expectedHeader) || null, reviewToken);
      response.status(201).json({ data: result });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
