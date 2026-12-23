import { TvWallService } from "./modules/analytics/tv-wall.service.js";
import { AnalyticsService } from "./modules/analytics/analytics.service.js";
import { AnalyticsRepository } from "./modules/analytics/analytics.repository.js";
import "dotenv/config";
import type { Server } from "node:http";
import { loadConfig } from "./config/env.js";
import { createDatabase } from "./db/client.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { PostgresAuthRepository } from "./modules/auth/auth.repository.js";
import { SystemClock } from "./shared/core.js";
import { createApp } from "./app.js";
import { AdminRepository } from "./modules/admin/admin.repository.js";
import { AdminService } from "./modules/admin/admin.service.js";
import { AuditRepository } from "./modules/audit/audit.repository.js";
import { AuditService } from "./modules/audit/audit.service.js";
import { HealthRepository } from "./modules/health/health.repository.js";
import { HealthService } from "./modules/health/health.service.js";
import { ContentRepository } from "./modules/content/content.repository.js";
import { ContentService } from "./modules/content/content.service.js";
import { PostgresShiftSheetRepository } from "./modules/shifts/shift-sheet.repository.js";
import { PostgresWeeklyShiftRepository } from "./modules/shifts/weekly-shifts.repository.js";
import { WeeklyShiftService } from "./modules/shifts/weekly-shifts.service.js";
import { ShiftSheetService } from "./modules/shifts/shift-sheet.service.js";
import { PostgresSubmissionRepository } from "./modules/submissions/submission.repository.js";
import { SubmissionService } from "./modules/submissions/submission.service.js";
import { publishedFormCache } from "./modules/submissions/form-cache.js";
import { FormDraftService } from "./modules/submissions/form-draft.service.js";
import { QuestionsRepository } from "./modules/questions/questions.repository.js";
import { QuestionsService } from "./modules/questions/questions.service.js";
import { RedisCacheService } from "./cache/cache.service.js";
import { NodeRedisClient } from "./cache/redis.client.js";
import { SecurityRateLimiter } from "./security/rate-limiter.js";
import { OmbudsmanRepository } from "./modules/ombudsman/ombudsman.repository.js";
import { OmbudsmanService } from "./modules/ombudsman/ombudsman.service.js";
import { ReportsRepository } from "./modules/reports/reports.repository.js";
import { ReportsService } from "./modules/reports/reports.service.js";
import { ReportJobs, ReportJobWorker, createThreadReportProcessor } from "./modules/reports/report-jobs.js";
import { HomeSurveyService } from "./modules/home-surveys/home-survey.service.js";
import {
  logServerShutdownTimedOut,
  logServerStarted,
  logServerStartupFailed,
  logServerStopped,
  logServerStopping,
} from "./shared/logger.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

async function startServer(): Promise<void> {
  const config = loadConfig();
  publishedFormCache.setTracing(config.NODE_ENV === "development" && config.PERFORMANCE_MEASUREMENTS);
  const database = createDatabase(config);
  const redis = config.CACHE_ENABLED || config.SECURITY_REDIS_ENABLED ? new NodeRedisClient(config) : undefined;
  const cache = new RedisCacheService(redis, config.CACHE_ENABLED, config.CACHE_QUESTIONS_TTL_SECONDS);
  const securityRateLimiter = new SecurityRateLimiter(redis, config.SECURITY_REDIS_ENABLED, config.JWT_SECRET);
  const clock = new SystemClock();
  const healthService = new HealthService(new HealthRepository(database.client));

  try {
    await healthService.ready();
  } catch (error) {
    await database.close();
    logServerStartupFailed(error);
    process.exitCode = 1;
    return;
  }

  if (redis) void redis.connect().catch(() => {
    process.stderr.write(`${JSON.stringify({ level: "warn", event: "cache.redis_unavailable" })}\n`);
  });

  const authService = new AuthService(
    new PostgresAuthRepository(database.client),
    clock,
    config,
  );
  const analytics = new AnalyticsRepository(database.client);
  const reportsService = new ReportsService(new ReportsRepository(database.client), new AnalyticsService(analytics), analytics);
  const reportJobs = new ReportJobs(database.client, reportsService);
  const reportWorker = config.REPORT_WORKER_ENABLED
    ? new ReportJobWorker(new ReportJobs(database.client, reportsService, createThreadReportProcessor(config.DATABASE_URL)))
    : undefined;
  const app = createApp(config, {
    authService,
    adminService: new AdminService(
      new AdminRepository(database.client),
      clock,
      config.PERFORMANCE_MEASUREMENTS,
      new QuestionsRepository(database.client),
    ),
    auditService: new AuditService(new AuditRepository(database.client)),
    healthService,
    analyticsService: new AnalyticsService(analytics),
    reportsService,
    reportJobs,
    homeSurveyService: new HomeSurveyService(database.client, config.JWT_SECRET),
    tvWallService: new TvWallService(database.client, analytics),
    contentService: new ContentService(new ContentRepository(database.client)),
    shiftSheetService: new ShiftSheetService(new PostgresShiftSheetRepository(database.client), config.JWT_SECRET, clock.now.bind(clock)),
    weeklyShiftService: new WeeklyShiftService(new PostgresWeeklyShiftRepository(database.client)),
    submissionService: new SubmissionService(new PostgresSubmissionRepository(database.client, config.NODE_ENV === "development" && config.PERFORMANCE_MEASUREMENTS), clock, undefined, config.NODE_ENV === "development" && config.PERFORMANCE_MEASUREMENTS),
    formDraftService: new FormDraftService(database.client, cache),
    questionsService: new QuestionsService(new QuestionsRepository(database.client), cache),
    securityRateLimiter,
    ombudsmanService: new OmbudsmanService(new OmbudsmanRepository(database.client), clock),
  });
  const server = app.listen(config.PORT, () => logServerStarted(config.PORT));
  reportWorker?.start();

  let stopping = false;

  async function shutdown(signal: "SIGINT" | "SIGTERM"): Promise<void> {
    if (stopping) {
      return;
    }

    stopping = true;
    reportWorker?.stop();
    logServerStopping(signal);

    const timeout = setTimeout(() => {
      logServerShutdownTimedOut(SHUTDOWN_TIMEOUT_MS);
      server.closeAllConnections();
      process.exitCode = 1;
    }, SHUTDOWN_TIMEOUT_MS);
    timeout.unref();

    try {
      await closeServer(server);
      if(config.PERFORMANCE_MEASUREMENTS) process.stdout.write(JSON.stringify({level:"info",event:"cache.metrics",...cache.metrics()})+"\n");
      await redis?.close();
      await database.close();
      logServerStopped();
    } catch (error) {
      logServerStartupFailed(error);
      process.exitCode = 1;
    } finally {
      clearTimeout(timeout);
    }
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      void shutdown(signal);
    });
  }
}

void startServer();
