import { Router } from "express";
import type { AuthService } from "../auth/auth.service.js";
import { csrfProtection, requireRole } from "../auth/auth.middleware.js";
import { downloadRequest, reportRequest, previewJobRequest } from "./reports.schemas.js";
import type { ReportsService } from "./reports.service.js";
import { writeReportPdf } from "./reports.pdf.js";
import { renderReportXlsx } from "./reports.xlsx.js";
import type { ReportJobs } from "./report-jobs.js";
import { z } from "zod";

export function reportsRoutes(service:ReportsService,auth:AuthService,jobs?:ReportJobs):Router {
  const router=Router();router.use("/reports",requireRole("superuser","sector_manager"));
  router.get("/reports/types",(req,res)=>{res.set("Cache-Control","no-store").json({data:service.types(req.identity!)});});
  router.post("/reports/preview",csrfProtection(auth),async(req,res,next)=>{try{
    const model=await service.preview(req.identity!,reportRequest.parse(req.body));
    res.set("Cache-Control","no-store").json({data:model});
  }catch(error){next(error);}});
  if (jobs) {
    const jobId=z.uuid();
    router.post("/reports/jobs",csrfProtection(auth),async(req,res,next)=>{try{
      const created=await jobs.create(req.identity!,downloadRequest.parse(req.body));
      res.status(202).set("Cache-Control","no-store").json({data:created});
    }catch(error){next(error);}});
    router.post("/reports/preview/jobs",csrfProtection(auth),async(req,res,next)=>{try{
      const created=await jobs.create(req.identity!,previewJobRequest.parse(req.body));
      res.status(202).set("Cache-Control","no-store").json({data:created});
    }catch(error){next(error);}});
    router.get("/reports/jobs/:jobId",async(req,res,next)=>{try{
      const status=await jobs.status(req.identity!,jobId.parse(req.params.jobId));
      res.set("Cache-Control","no-store").json({data:status});
    }catch(error){next(error);}});
    router.get("/reports/jobs/:jobId/download",async(req,res,next)=>{try{
      const file=await jobs.download(req.identity!,jobId.parse(req.params.jobId));
      res.set({"Content-Type":file.format==="pdf"?"application/pdf":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition":`attachment; filename="${file.filename}"`,"Cache-Control":"no-store"}).send(file.bytes);
    }catch(error){next(error);}});
    router.get("/reports/jobs/:jobId/result",async(req,res,next)=>{try{
      const model=await jobs.result(req.identity!,jobId.parse(req.params.jobId));
      res.set("Cache-Control","no-store").json({data:model});
    }catch(error){next(error);}});
  }
  router.post("/reports/download",csrfProtection(auth),async(req,res,next)=>{try{
    const input=downloadRequest.parse(req.body);const model=await service.preview(req.identity!,input);
    const month=input.from.slice(0,7);const suffix=input.sectorId?`setor-${input.sectorId}`:({general:"geral",sector:"setor",questions:"perguntas",ombudsman:"ouvidoria"} as const)[input.type];
    const file=`fhdod-relatorio-${suffix}-${month}.${input.format}`;
    if(input.format==="xlsx"){
      const bytes=await renderReportXlsx(model);res.set({"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition":`attachment; filename="${file}"`,"Cache-Control":"no-store"}).send(bytes);return;
    }
    res.set({"Content-Type":"application/pdf","Content-Disposition":`attachment; filename="${file}"`,"Cache-Control":"no-store"});
    await writeReportPdf(model,res);
  }catch(error){if(res.headersSent){res.destroy(error instanceof Error?error:undefined);return;}next(error);}});
  return router;
}
