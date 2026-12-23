import request from "supertest";
import { createApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config/env.js";
import type { AuthService } from "../../src/modules/auth/auth.service.js";
import { WeeklyShiftService, type WeeklyShiftRepository } from "../../src/modules/shifts/weekly-shifts.service.js";

const config: AppConfig = { NODE_ENV: "test", PORT: 3000, DATABASE_URL: "postgres://api:pass@localhost/fhdod", ALLOWED_ORIGIN: "http://localhost:5173", JWT_SECRET: "12345678901234567890123456789012", JWT_ISSUER: "fhdod-api", JWT_AUDIENCE: "fhdod-web", PERFORMANCE_MEASUREMENTS: false };
const week = { days: [{ dayOfWeek: 1, isClosed: false, ranges: [{ name: "Dia", startsAt: "08:00", endsAt: "16:00" }] },
  ...Array.from({ length: 6 }, (_, index) => ({ dayOfWeek: index + 2, isClosed: true, ranges: [] }))] };
function server(role: "superuser" | "sector_manager") {
  const auth = { authenticate: async () => ({ userId: 1, sessionId: "test-session", role, mustChangePassword: false }), recoverCsrfForIdentity: async () => "valid-csrf" } as unknown as AuthService;
  const repository: WeeklyShiftRepository = {
    transaction: async work => work(repository),
    sector: async id => id === 1 ? { id, code: "uti", name: "UTI", active: true } : null,
    currentVersion: async () => ({ id: 2, versionNumber: 2, isCurrent: true, publishedAt: "2026-12-03T12:00:00Z", csvFormat: 2, publisherUserId: 1, source: "csv" }),
    version: async id => id === 2 ? { id, versionNumber: 2, isCurrent: true, publishedAt: "2026-12-03T12:00:00Z", csvFormat: 2, publisherUserId: 1, source: "csv" } : null,
    previousVersion: async () => null,
    days: async () => week.days.map(day => ({ dayOfWeek: day.dayOfWeek, isClosed: day.isClosed })),
    ranges: async () => [{ id: 7, dayOfWeek: 1, name: "Dia", startsAt: "08:00", endsAt: "16:00" }],
    versions: async () => ({ items: [], total: 0 }),
    incompleteSectors: async () => [],
    publishVersion: async () => ({ id: 3, versionNumber: 3, isCurrent: true, publishedAt: "2026-12-03T12:00:00Z", csvFormat: 2, publisherUserId: 1, source: "calendar" }),
  };
  return createApp(config, { authService: auth, weeklyShiftService: new WeeklyShiftService(repository) });
}

describe("weekly shifts HTTP", () => {
  it("restricts reads and validation to authenticated superusers", async () => {
    await request(server("superuser")).get("/api/sectors/1/shifts").expect(401);
    await request(server("sector_manager")).get("/api/sectors/1/shifts").set("Cookie", "access_token=valid").expect(403);
    await request(server("sector_manager")).get("/api/shift-sheets/current/metadata").set("Cookie", "access_token=valid").expect(403);
    await request(server("sector_manager")).post("/api/sectors/1/shifts/validate").set("Cookie", "access_token=valid").set("X-CSRF-Token", "valid-csrf").send(week).expect(403);
    await request(server("superuser")).post("/api/sectors/1/shifts/validate").set("Cookie", "access_token=valid").send(week).expect(403);
    await request(server("sector_manager")).post("/api/sectors/1/shifts/publish").set("Cookie", "access_token=valid").set("X-CSRF-Token", "valid-csrf").send({ ...week, expectedVersionId: 2 }).expect(403);
    await request(server("superuser")).post("/api/sectors/1/shifts/publish").set("Cookie", "access_token=valid").send({ ...week, expectedVersionId: 2 }).expect(403);
  });

  it("returns the published week, metadata, history and structured validation", async () => {
    const app = server("superuser"), cookie = "access_token=valid";
    const current = await request(app).get("/api/sectors/1/shifts").set("Cookie", cookie).expect(200);
    expect(current.body.data).toMatchObject({ status: "published", version: { id: 2 }, days: expect.any(Array) });
    expect(current.body.data.days).toHaveLength(7);
    await request(app).get("/api/sectors/1/shifts/versions/2").set("Cookie", cookie).expect(200);
    await request(app).get("/api/sectors/1/shifts/versions?page=1&pageSize=20").set("Cookie", cookie).expect(200).expect({ data: { items: [], total: 0, page: 1, pageSize: 20 } });
    await request(app).get("/api/shift-sheets/current/metadata").set("Cookie", cookie).expect(200).expect(response => expect(response.body.data).toMatchObject({ id: 2, source: "csv" }));
    const validation = await request(app).post("/api/sectors/1/shifts/validate").set("Cookie", cookie).set("X-CSRF-Token", "valid-csrf").send(week).expect(200);
    expect(validation.body.data).toMatchObject({ valid: true, baseVersionId: 2, issues: [] });
    const incomplete = await request(app).post("/api/sectors/1/shifts/validate").set("Cookie", cookie).set("X-CSRF-Token", "valid-csrf").send({ days: week.days.slice(0, 6) }).expect(200);
    expect(incomplete.body.data).toMatchObject({ valid: false, issues: expect.arrayContaining([expect.objectContaining({ dayOfWeek: 7 })]) });
    await request(app).get("/api/sectors/1/shifts/versions/99").set("Cookie", cookie).expect(404);
    await request(app).post("/api/sectors/1/shifts/publish").set("Cookie", cookie).set("X-CSRF-Token", "valid-csrf").send({ ...week, expectedVersionId: 1 }).expect(409);
    await request(app).post("/api/sectors/1/shifts/publish").set("Cookie", cookie).set("X-CSRF-Token", "valid-csrf").send({ ...week, expectedVersionId: 2 }).expect(200)
      .expect(response => expect(response.body.data).toMatchObject({ published: false, version: { id: 2 } }));
    await request(app).post("/api/sectors/1/shifts/publish").set("Cookie", cookie).set("X-CSRF-Token", "valid-csrf").send(week).expect(400);
  });
});
