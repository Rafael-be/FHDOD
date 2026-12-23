import { parentPort, workerData } from "node:worker_threads";
import postgres from "postgres";
import { AnalyticsRepository } from "../analytics/analytics.repository.js";
import { AnalyticsService } from "../analytics/analytics.service.js";
import { ReportsRepository } from "./reports.repository.js";
import { ReportsService } from "./reports.service.js";
import { renderPdf, type JobRequest } from "./report-jobs.js";
import { renderReportXlsx } from "./reports.xlsx.js";
import type { AuthIdentity } from "../auth/auth.service.js";

const { databaseUrl, actor, input } = workerData as { databaseUrl: string; actor: AuthIdentity; input: JobRequest };
const sql = postgres(databaseUrl, { max: 3, prepare: false, connection: { statement_timeout: 90_000 } });
try {
  const repository = new AnalyticsRepository(sql);
  const service = new ReportsService(new ReportsRepository(sql), new AnalyticsService(repository), repository);
  const model = await service.preview(actor, input);
  const bytes = input.format === "pdf" ? await renderPdf(model) : input.format === "xlsx" ? await renderReportXlsx(model) : Buffer.from(JSON.stringify(model));
  parentPort?.postMessage({ bytes });
} catch (error) {
  parentPort?.postMessage({ error: error instanceof Error ? error.name : "UnknownError" });
} finally {
  await sql.end({ timeout: 5 });
}
