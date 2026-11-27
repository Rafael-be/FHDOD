import express from "express";
import request from "supertest";
import { reportsRoutes } from "../../src/modules/reports/reports.routes.js";
import type { ReportJobs } from "../../src/modules/reports/report-jobs.js";
import type { ReportsService } from "../../src/modules/reports/reports.service.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";
import { errorHandler } from "../../src/shared/core.js";

const id = "a8578f9e-83c3-4a06-ae38-92f454480613";
function app() {
  const observed: unknown[] = [];
  const jobs = {
    create: async (actor: unknown, input: unknown) => { observed.push({ actor, input }); return { jobId: id, status: "pending", attempts: 0, expiresAt: "2050-01-02T00:00:00Z" }; },
    status: async () => ({ jobId: id, status: "completed", attempts: 1, expiresAt: "2050-01-02T00:00:00Z" }),
    download: async () => ({ bytes: Buffer.from("%PDF-1.3"), filename: "fhdod-relatorio-geral-2050-01.pdf", format: "pdf" }),
    result: async () => ({ title: "Prévia pronta" }),
  } as unknown as ReportJobs;
  const service = { types: () => [], preview: async () => ({}) } as unknown as ReportsService;
  const auth = { recoverCsrfForIdentity: async () => "csrf-test" } as unknown as AuthService;
  const server = express(); server.use(express.json());
  server.use((req, _res, next) => { if (req.headers["x-test-identity"]) req.identity = { userId: 1, sessionId: "test", role: "superuser", mustChangePassword: false }; next(); });
  server.use(reportsRoutes(service, auth, jobs)); server.use(errorHandler);
  return { server, observed };
}

test("creates a job with 202 and serves status and completed PDF through private routes", async () => {
  const { server, observed } = app();
  const body = { type: "general", format: "pdf", from: "2050-01-01", to: "2050-01-02" };
  await request(server).post("/reports/jobs").send(body).expect(401);
  await request(server).post("/reports/jobs").set("x-test-identity", "yes").send(body).expect(403);
  const created = await request(server).post("/reports/jobs").set("x-test-identity", "yes").set("x-csrf-token", "csrf-test").send(body).expect(202);
  expect(created.body.data).toMatchObject({ jobId: id, status: "pending" });
  expect(created.headers["cache-control"]).toBe("no-store");
  expect(observed[0]).toMatchObject({ input: { type: "general", format: "pdf", from: "2050-01-01T03:00:00.000Z", to: "2050-01-03T03:00:00.000Z" } });
  await request(server).get(`/reports/jobs/${id}`).set("x-test-identity", "yes").expect(200).expect(({ body }) => expect(body.data.status).toBe("completed"));
  const download = await request(server).get(`/reports/jobs/${id}/download`).set("x-test-identity", "yes").expect(200);
  expect(download.headers["content-type"]).toContain("application/pdf");
  expect(download.headers["content-disposition"]).toContain("fhdod-relatorio-geral-2050-01.pdf");
  expect(download.headers["cache-control"]).toBe("no-store");
  await request(server).get("/reports/jobs/invalid").set("x-test-identity", "yes").expect(400);
  await request(server).post("/reports/preview/jobs").set("x-test-identity", "yes").set("x-csrf-token", "csrf-test")
    .send({ type: "general", from: "2050-01-01", to: "2050-01-02" }).expect(202);
  expect(observed[1]).toMatchObject({ input: { format: "json" } });
  await request(server).get(`/reports/jobs/${id}/result`).set("x-test-identity", "yes").expect(200, { data: { title: "Prévia pronta" } });
});
