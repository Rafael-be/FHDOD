import { publicWallRoutes, wallConfigRoutes } from "./modules/analytics/tv-wall.routes.js";
import type { TvWallService } from "./modules/analytics/tv-wall.service.js";
import type { AnalyticsService } from "./modules/analytics/analytics.service.js";
import { analyticsRoutes } from "./modules/analytics/analytics.routes.js";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import swaggerUi from "swagger-ui-express";
import type { AppConfig } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./shared/core.js";
import { httpRequestLogger } from "./shared/logger.js";
import type { AuthService } from "./modules/auth/auth.service.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { authenticate } from "./modules/auth/auth.middleware.js";
import { openapiDocument } from "./docs/openapi.js";
import type { AdminService } from "./modules/admin/admin.service.js";
import { adminRoutes } from "./modules/admin/admin.routes.js";
import type { AuditService } from "./modules/audit/audit.service.js";
import { auditRoutes } from "./modules/audit/audit.routes.js";
import type { HealthService } from "./modules/health/health.service.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import type { ContentService } from "./modules/content/content.service.js";
import { contentRoutes } from "./modules/content/content.routes.js";
import { performanceRequestLogger } from "./shared/performance.js";
import type { ShiftSheetService } from "./modules/shifts/shift-sheet.service.js";
import { shiftSheetRoutes } from "./modules/shifts/shift-sheet.routes.js";
import type { WeeklyShiftService } from "./modules/shifts/weekly-shifts.service.js";
import { weeklyShiftRoutes } from "./modules/shifts/weekly-shifts.routes.js";
import type { SubmissionService } from "./modules/submissions/submission.service.js";
import { submissionRoutes } from "./modules/submissions/submission.routes.js";
import { submissionAnswerRoutes } from "./modules/submissions/submission.answer.routes.js";
import { submissionRestartRoutes } from "./modules/submissions/submission.restart.routes.js";
import type { FormDraftService } from "./modules/submissions/form-draft.service.js";
import { formDraftRoutes } from "./modules/submissions/form-draft.routes.js";
import type { QuestionsService } from "./modules/questions/questions.service.js";
import { questionsRoutes } from "./modules/questions/questions.routes.js";
import type { SecurityRateLimiter } from "./security/rate-limiter.js";
import { rateLimitByIp } from "./security/rate-limit.middleware.js";
import type { OmbudsmanService } from "./modules/ombudsman/ombudsman.service.js";
import { ombudsmanRoutes } from "./modules/ombudsman/ombudsman.routes.js";
import type { ReportsService } from "./modules/reports/reports.service.js";
import { reportsRoutes } from "./modules/reports/reports.routes.js";
import type { ReportJobs } from "./modules/reports/report-jobs.js";
import type { HomeSurveyService } from "./modules/home-surveys/home-survey.service.js";
import { homeSurveyRoutes, publicHomeSurveyRoutes } from "./modules/home-surveys/home-survey.routes.js";

export interface AppDependencies {
  tvWallService?: TvWallService;
  analyticsService?: AnalyticsService;
  authService: AuthService;
  adminService?: AdminService;
  auditService?: AuditService;
  healthService?: HealthService;
  contentService?: ContentService;
  shiftSheetService?: ShiftSheetService;
  weeklyShiftService?: WeeklyShiftService;
  submissionService?: SubmissionService;
  formDraftService?: FormDraftService;
  questionsService?: QuestionsService;
  securityRateLimiter?: SecurityRateLimiter;
  ombudsmanService?: OmbudsmanService;
  reportsService?: ReportsService;
  reportJobs?: ReportJobs;
  homeSurveyService?: HomeSurveyService;
}

function validateRuntimeDependencies(
  config: AppConfig,
  dependencies: AppDependencies,
): void {
  if (config.NODE_ENV === "test") {
    return;
  }

  const missing = [
    !dependencies.adminService ? "adminService" : null,
    !dependencies.auditService ? "auditService" : null,
    !dependencies.healthService ? "healthService" : null,
    !dependencies.contentService ? "contentService" : null,
  ].filter((dependency): dependency is string => dependency !== null);

  if (missing.length > 0) {
    throw new Error(`Dependências obrigatórias ausentes: ${missing.join(", ")}.`);
  }
}

/** Creates the HTTP boundary; runtime dependencies must be composed explicitly. */
export function createApp(config: AppConfig, dependencies: AppDependencies) {
  validateRuntimeDependencies(config, dependencies);

  const {
    authService,
    adminService,
    auditService,
    healthService,
    contentService,
    shiftSheetService,
    weeklyShiftService,
    submissionService,
    formDraftService,
    questionsService,
    securityRateLimiter,
    ombudsmanService,
  } = dependencies;
  const app = express();
  const trustedProxies = config.TRUSTED_PROXY_CIDRS ?? [];
  app.set("trust proxy", trustedProxies.length > 0 ? trustedProxies : false);
  app.disable("x-powered-by");
  if (config.NODE_ENV !== "test") app.use(httpRequestLogger);
  app.use(helmet());
  app.use(cors({ origin: (origin, callback) => callback(null, !origin || origin === config.ALLOWED_ORIGIN), credentials: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"] }));
  app.use(express.json({ limit: "32kb" })); app.use(cookieParser());
  app.use(express.raw({ type: "application/octet-stream", limit: "5mb" }));
  app.use(performanceRequestLogger(config.NODE_ENV === "development" && config.PERFORMANCE_MEASUREMENTS));
  if (healthService) app.use(healthRoutes(healthService));
  else app.get("/health", (_request, response) => response.status(200).json({ data: { status: "ok" } }));
  app.use("/api/auth", authRoutes(authService, config, securityRateLimiter));
  if (submissionService) { app.use("/api", submissionRoutes(submissionService, securityRateLimiter, config.RATE_LIMIT_SUBMISSION_PER_IP)); app.use("/api", submissionAnswerRoutes(submissionService, securityRateLimiter, config.RATE_LIMIT_SUBMISSION_PER_IP)); app.use("/api", submissionRestartRoutes(submissionService, securityRateLimiter, config.RATE_LIMIT_SUBMISSION_PER_IP)); }
  if (contentService) app.use("/api", contentRoutes(contentService, authService));
  if (ombudsmanService) app.use("/api", ombudsmanRoutes(ombudsmanService, authService, securityRateLimiter, config.RATE_LIMIT_SUBMISSION_PER_IP));
  if (dependencies.homeSurveyService) app.use("/api", publicHomeSurveyRoutes(dependencies.homeSurveyService, securityRateLimiter, config.RATE_LIMIT_SUBMISSION_PER_IP));
  if (dependencies.tvWallService) {
    const publicWallMiddleware = securityRateLimiter
      ? rateLimitByIp(securityRateLimiter, "tv-wall-public", { limit: config.RATE_LIMIT_TV_WALL_PER_IP ?? 120, windowSeconds: 60 }, "TV_WALL_RATE_LIMITED", "Muitas solicitações ao TV Wall. Aguarde um momento.")
      : undefined;
    app.use("/api", publicWallRoutes(dependencies.tvWallService, publicWallMiddleware));
  }
  // Public routers terminate above; administrative modules share one authentication boundary.
  app.use("/api", authenticate(authService));
  if (adminService) {
    const adminMiddleware = securityRateLimiter
      ? rateLimitByIp(securityRateLimiter, "admin", { limit: config.RATE_LIMIT_ADMIN_PER_IP, windowSeconds: 60 }, "ADMIN_RATE_LIMITED", "Muitas solicitações administrativas. Aguarde um momento.")
      : (_request: express.Request, _response: express.Response, next: express.NextFunction) => next();
    app.use("/api", adminMiddleware, adminRoutes(adminService, authService));
  }
  if (shiftSheetService) app.use("/api", shiftSheetRoutes(shiftSheetService, authService));
  if (weeklyShiftService) app.use("/api", weeklyShiftRoutes(weeklyShiftService, authService));
  if (auditService) app.use("/api", auditRoutes(auditService));
  if (questionsService) app.use("/api", questionsRoutes(questionsService, authService));
  if (formDraftService) app.use("/api", formDraftRoutes(formDraftService, authService));
  if (dependencies.tvWallService) app.use("/api", wallConfigRoutes(dependencies.tvWallService, authService));
  if (dependencies.analyticsService) app.use("/api", analyticsRoutes(dependencies.analyticsService));
  if (dependencies.reportsService) app.use("/api", reportsRoutes(dependencies.reportsService, authService, dependencies.reportJobs));
  if (dependencies.homeSurveyService) app.use("/api", homeSurveyRoutes(dependencies.homeSurveyService, authService));
  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openapiDocument, { explorer: false }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
