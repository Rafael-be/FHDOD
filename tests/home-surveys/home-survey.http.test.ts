import express from "express";
import request from "supertest";
import { publicHomeSurveyRoutes } from "../../src/modules/home-surveys/home-survey.routes.js";
import type { HomeSurveyService } from "../../src/modules/home-surveys/home-survey.service.js";
import { errorHandler } from "../../src/shared/core.js";

const token = "a".repeat(43);

test("public home survey routes allow anonymous access and reject malformed tokens", async () => {
  const calls: string[] = [];
  const service = {
    publicForm: async (value: string) => { calls.push(`form:${value}`); return { campaignName: "Casa", expiresAt: "2050-01-03T00:00:00Z", questions: [] }; },
    submit: async (value: string) => { calls.push(`submit:${value}`); return { status: "responded" }; },
  } as unknown as HomeSurveyService;
  const app = express();
  app.use(express.json());
  app.use("/api", publicHomeSurveyRoutes(service));
  app.use("/api", (_req, res) => res.status(401).end());
  app.use(errorHandler);
  await request(app).get(`/api/public/home-surveys/${token}`).expect(200)
    .expect(({ body, headers }) => { expect(body.data.campaignName).toBe("Casa"); expect(headers["cache-control"]).toBe("no-store"); });
  await request(app).post(`/api/public/home-surveys/${token}/responses`)
    .send({ answers: [{ questionId: 1, status: "answered", score: 5 }] }).expect(201);
  await request(app).get("/api/public/home-surveys/bad-token").expect(400);
  expect(calls).toEqual([`form:${token}`, `submit:${token}`]);
});
