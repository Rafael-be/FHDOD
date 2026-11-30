import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import type { AuthIdentity } from "../../src/modules/auth/auth.service.js";
import { DomainError } from "../../src/shared/core.js";
import { ReportJobs } from "../../src/modules/reports/report-jobs.js";
import type { ReportsService, ReportModel } from "../../src/modules/reports/reports.service.js";
import { usesIsolatedDatabase, testDatabaseUrl, assertDisposableTestDatabase } from "../helpers/database.js";

const adminUrl = testDatabaseUrl(), runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(adminUrl, runtimeUrl) ? describe : describe.skip;
const actor: AuthIdentity = { userId: 1, sessionId: "test", role: "superuser", mustChangePassword: false };
const from = "2050-01-01T00:00:00.000Z", to = "2050-01-02T00:00:00.000Z";
const model: ReportModel = { type: "general", title: "Experiência do paciente", filters: { from, to, sectorId: null, sectorName: null, timeZone: "America/Sao_Paulo" },
  generatedAt: "2050-01-03T00:00:00.000Z", indicators: { started: 2 }, tables: {}, recordCount: 2, warnings: [], minimumResponses: 5 };

integration("persistent report jobs on a disposable local PostgreSQL", () => {
  const schema = `report_test_${randomUUID().replaceAll("-", "")}`;
  const sql = postgres(adminUrl!, { max: 1, prepare: false });
  let service: ReportsService;
  let jobs: ReportJobs;
  beforeAll(async () => {
    await assertDisposableTestDatabase(adminUrl!, runtimeUrl!);
    await sql.unsafe(`create schema ${schema}`);
    await sql.unsafe(`set search_path to ${schema},public`);
    await sql.unsafe("do $$ begin if not exists (select 1 from pg_roles where rolname='fhdod_api') then create role fhdod_api; end if; end $$");
    await sql.unsafe("create table roles (id integer primary key, code text not null)");
    await sql.unsafe("create table users (id integer primary key, role_id integer not null references roles(id), deleted_at timestamptz)");
    await sql.unsafe("insert into roles values (1,'superuser')");
    await sql.unsafe("insert into users values (1,1,null),(2,1,null)");
    const migration = await readFile("src/db/migrations/0020_report_jobs.sql", "utf8");
    for (const statement of migration.split("--> statement-breakpoint").map(part => part.trim()).filter(Boolean)) await sql.unsafe(statement);
    service = { authorize: async () => undefined, preview: async () => model } as unknown as ReportsService;
    jobs = new ReportJobs(sql, service);
  });
  afterAll(async () => { await sql.unsafe(`drop schema if exists ${schema} cascade`); await sql.end({ timeout: 5 }); });

  test("deduplicates concurrent creation, renders PDF, restricts owners and expires stored bytes", async () => {
    const input = { type: "general" as const, format: "pdf" as const, from, to };
    const created = await Promise.all(Array.from({ length: 5 }, () => jobs.create(actor, input)));
    expect(new Set(created.map(row => row.jobId)).size).toBe(1);
    expect(created[0]).toMatchObject({ status: "pending", attempts: 0 });
    await expect(jobs.status({ ...actor, userId: 2 }, created[0]!.jobId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await jobs.processOne()).toBe(true);
    expect(await jobs.status(actor, created[0]!.jobId)).toMatchObject({ status: "completed", attempts: 1 });
    const file = await jobs.download(actor, created[0]!.jobId);
    expect(file.bytes.subarray(0, 8).toString()).toBe("%PDF-1.3");
    await expect(jobs.download({ ...actor, userId: 2 }, created[0]!.jobId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await sql`update report_jobs set expires_at=now()-interval '1 second' where id=${created[0]!.jobId}`;
    expect(await jobs.status(actor, created[0]!.jobId)).toMatchObject({ status: "expired" });
    await jobs.sweep();
    const [expired] = await sql`select content,status from report_jobs where id=${created[0]!.jobId}`;
    expect(expired).toMatchObject({ content: null, status: "expired" });
    await expect(jobs.download(actor, created[0]!.jobId)).rejects.toMatchObject({ code: "REPORT_EXPIRED" });
  });

  test("renders XLSX and recovers a stale processing lease", async () => {
    const created = await jobs.create(actor, { type: "general", format: "xlsx", from, to });
    const claim = await jobs.claim();
    expect(claim?.id).toBe(created.jobId);
    await sql`update report_jobs set lease_until=now()-interval '1 second' where id=${created.jobId}`;
    expect(await jobs.processOne()).toBe(true);
    expect(await jobs.status(actor, created.jobId)).toMatchObject({ status: "completed", attempts: 2 });
    const file = await jobs.download(actor, created.jobId);
    expect(file.bytes.subarray(0, 2).toString()).toBe("PK");
  });

  test("generates a JSON preview without holding the creation request open", async () => {
    const created = await jobs.create(actor, { type: "general", format: "json", from, to });
    expect(created.status).toBe("pending");
    await expect(jobs.result(actor, created.jobId)).rejects.toMatchObject({ code: "REPORT_NOT_READY" });
    await jobs.processOne();
    expect(await jobs.result(actor, created.jobId)).toEqual(model);
    await expect(jobs.download(actor, created.jobId)).rejects.toMatchObject({ code: "REPORT_FORMAT_INVALID" });
  });

  test("claims a queued job once across connections and skips its locked row", async () => {
    const otherSql = postgres(adminUrl!, { max: 1, prepare: false });
    try {
      await otherSql.unsafe(`set search_path to ${schema},public`);
      const other = new ReportJobs(otherSql, service);
      const created = await jobs.create(actor, { type: "general", format: "json", from, to: "2050-01-04T00:00:00.000Z" });
      const [first, second] = await Promise.all([jobs.claim(), other.claim()]);
      expect([first?.id, second?.id].filter(Boolean)).toEqual([created.jobId]);
      expect(await other.claim()).toBeNull();
      const [row] = await sql`select status,attempts from report_jobs where id=${created.jobId}`;
      expect(row).toMatchObject({ status: "processing", attempts: 1 });
      await sql`update report_jobs set expires_at=now()-interval '1 second' where id=${created.jobId}`;
      await jobs.sweep();
    } finally { await otherSql.end({ timeout: 5 }); }
  });

  test("recovers an interrupted worker without allowing its late result to overwrite the winner", async () => {
    const otherSql = postgres(adminUrl!, { max: 1, prepare: false });
    try {
      await otherSql.unsafe(`set search_path to ${schema},public`);
      let start!: () => void;
      let release!: () => void;
      const started = new Promise<void>(resolve => { start = resolve; });
      const blocked = new Promise<void>(resolve => { release = resolve; });
      const slow = new ReportJobs(sql, service, async () => {
        start(); await blocked;
        return Buffer.from(JSON.stringify({ ...model, generatedAt: "slow" }));
      });
      const recovered = new ReportJobs(otherSql, service, async () =>
        Buffer.from(JSON.stringify({ ...model, generatedAt: "recovered" })));
      const created = await jobs.create(actor, { type: "sector", sectorId: 1, format: "json", from,
        to: "2050-01-05T00:00:00.000Z" });
      const first = slow.processOne();
      await started;
      expect(await recovered.processOne()).toBe(false);
      await sql`update report_jobs set lease_until=now()-interval '1 second' where id=${created.jobId}`;
      expect(await recovered.processOne()).toBe(true);
      release();
      expect(await first).toBe(true);
      expect(await jobs.status(actor, created.jobId)).toMatchObject({ status: "completed", attempts: 2 });
      expect((await jobs.result(actor, created.jobId)).generatedAt).toBe("recovered");
      const [row] = await sql`select content_length,octet_length(content) actual_length from report_jobs where id=${created.jobId}`;
      expect(row.content_length).toBe(row.actual_length);
    } finally { await otherSql.end({ timeout: 5 }); }
  });

  test("retains valid and failed jobs, clears expired bytes, then removes old metadata after restart", async () => {
    const valid = await jobs.create(actor, { type: "general", format: "json", from, to: "2050-01-06T00:00:00.000Z" });
    await jobs.processOne();
    const expiring = await jobs.create(actor, { type: "general", format: "json", from, to: "2050-01-07T00:00:00.000Z" });
    await jobs.processOne();
    const old = await jobs.create(actor, { type: "general", format: "json", from, to: "2050-01-08T00:00:00.000Z" });
    await jobs.processOne();
    const failed = await jobs.create(actor, { type: "general", format: "json", from, to: "2050-01-09T00:00:00.000Z" });
    await sql`update report_jobs set status='failed',error_message='Synthetic failure' where id=${failed.jobId}`;
    await sql`update report_jobs set expires_at=now()-interval '1 second' where id=${expiring.jobId}`;
    await sql`update report_jobs set expires_at=now()-interval '25 hours' where id=${old.jobId}`;
    const restarted = new ReportJobs(sql, service);
    await restarted.sweep();
    const rows = await sql`select id,status,content,content_length from report_jobs
      where id=any(${[valid.jobId,expiring.jobId,old.jobId,failed.jobId]}::uuid[])`;
    expect(rows.find(row => row.id === valid.jobId)).toMatchObject({ status: "completed", content_length: expect.any(Number) });
    expect(rows.find(row => row.id === expiring.jobId)).toMatchObject({ status: "expired", content: null, content_length: null });
    expect(rows.find(row => row.id === failed.jobId)).toMatchObject({ status: "failed", content: null });
    expect(rows.find(row => row.id === old.jobId)).toBeUndefined();
  });

  test("does not publish bytes when a job expires during rendering", async () => {
    let start!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const processing = new ReportJobs(sql, service, async () => {
      start(); await blocked; return Buffer.from(JSON.stringify(model));
    });
    const created = await jobs.create(actor, { type: "questions", format: "json", from,
      to: "2050-01-10T00:00:00.000Z" });
    const active = processing.processOne();
    await started;
    await sql`update report_jobs set expires_at=now()-interval '1 second' where id=${created.jobId}`;
    release();
    await active;
    await new ReportJobs(sql, service).sweep();
    const [row] = await sql`select status,content from report_jobs where id=${created.jobId}`;
    expect(row).toMatchObject({ status: "expired", content: null });
    await expect(jobs.result(actor, created.jobId)).rejects.toMatchObject({ code: "REPORT_EXPIRED" });
  });

  test("retries transient errors at most three times and reports a safe failure", async () => {
    service.preview = async () => { throw new Error("secret connection details"); };
    const created = await jobs.create(actor, { type: "questions", format: "pdf", from, to });
    for (let attempt = 1; attempt <= 3; attempt++) {
      await jobs.processOne();
      const status = await jobs.status(actor, created.jobId);
      expect(status).toMatchObject({ status: attempt < 3 ? "pending" : "failed", attempts: attempt });
      if (attempt < 3) await sql`update report_jobs set next_attempt_at=now() where id=${created.jobId}`;
    }
    expect((await jobs.status(actor, created.jobId)).message).not.toContain("secret");
    await expect(jobs.download(actor, created.jobId)).rejects.toMatchObject({ code: "REPORT_NOT_READY" });
  });

  test("fails definitive authorization errors without retry", async () => {
    service.authorize = async () => { throw new DomainError("FORBIDDEN", "Acesso não permitido.", 403); };
    const input = { type: "ombudsman" as const, format: "pdf" as const, from, to };
    await expect(jobs.create(actor, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("marks exhausted interrupted work failed and removes expired metadata after retention", async () => {
    service.authorize = async () => undefined;
    const created = await jobs.create(actor, { type: "sector", sectorId: 1, format: "pdf", from, to });
    await sql`update report_jobs set status='processing', attempts=3, lease_until=now()-interval '1 second' where id=${created.jobId}`;
    await jobs.sweep();
    expect(await jobs.status(actor, created.jobId)).toMatchObject({ status: "failed", attempts: 3 });
    await sql`update report_jobs set expires_at=now()-interval '25 hours' where id=${created.jobId}`;
    await jobs.sweep();
    await expect(jobs.status(actor, created.jobId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
