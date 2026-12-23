import "dotenv/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import postgres from "postgres";
import { testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const testUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(testUrl, runtimeUrl) ? describe : describe.skip;

const rollbackMarker = "ROLLBACK_RLS_POLICY_TEST";

integration("runtime RLS policies", () => {
  it("preserves the complete Phase 1 through Phase 3 policy set when the Phase 1 migration is replayed", async () => {
    const sql = postgres(testUrl!, { max: 1 });
    const migration = await readFile(resolve(process.cwd(), "src/db/migrations/0000_enforce_runtime_rls_policies.sql"), "utf8");

    try {
      const baseline = await sql<{ tablename: string; policyname: string; cmd: string; roles: string[]; qual: string | null; with_check: string | null }[]>`
        select tablename, policyname, cmd, roles, qual, with_check
        from pg_policies
        where schemaname = 'public' and policyname like 'fhdod_api_%'
        order by tablename, policyname
      `;
      await expect(sql.begin(async (tx) => {
        await tx.unsafe(migration);
        await tx.unsafe(migration);

        const policies = await tx<typeof baseline>`
          select tablename, policyname, cmd, roles, qual, with_check
          from pg_policies
          where schemaname = 'public' and policyname like 'fhdod_api_%'
          order by tablename, policyname
        `;
        expect(policies).toEqual(baseline);
        // The total is a security invariant: an unexpected policy can widen access.
        expect(policies).toHaveLength(104);
        expect(policies).toEqual(expect.arrayContaining([
          expect.objectContaining({ tablename: "ombudsman_ticket_comments", policyname: "fhdod_api_ombudsman_comments_select", cmd: "SELECT", roles: ["fhdod_api"] }),
          expect.objectContaining({ tablename: "ombudsman_ticket_comments", policyname: "fhdod_api_ombudsman_comments_insert", cmd: "INSERT", roles: ["fhdod_api"] }),
        ]));
        expect(policies.every((policy) => policy.roles.includes("fhdod_api"))).toBe(true);
        expect(policies.some((policy) => policy.cmd === "ALL" || (policy.cmd === "DELETE" &&
          !["submission_form_drafts", "submission_form_draft_questions", "submission_form_version_favorites", "report_jobs"].includes(policy.tablename)))).toBe(false);
        expect(policies).toEqual(expect.arrayContaining([
          expect.objectContaining({ tablename: "submission_session_questions", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "submission_answers", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "users", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "users", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "users", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "auth_sessions", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "auth_sessions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "auth_sessions", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "audit_logs", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "content_page_versions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "sector_shift_ranges", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "sector_shift_days", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "sector_shift_days", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "ombudsman_tickets", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "ombudsman_tickets", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "ombudsman_tickets", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "questions", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "questions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "questions", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "question_versions", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "question_sector_assignments", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "sector_nps_assignments", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "submission_sessions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "submission_answers", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "submission_form_versions", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "submission_form_versions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "submission_form_questions", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "submission_form_questions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "submission_form_answers", cmd: "SELECT" }),
          expect.objectContaining({ tablename: "submission_form_answers", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "submission_form_answers", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "submission_form_drafts", cmd: "DELETE" }),
          expect.objectContaining({ tablename: "submission_form_draft_questions", cmd: "INSERT" }),
          expect.objectContaining({ tablename: "sector_current_forms", cmd: "UPDATE" }),
          expect.objectContaining({ tablename: "report_jobs", cmd: "DELETE" }),
        ]));

        throw new Error(rollbackMarker);
      })).rejects.toThrow(rollbackMarker);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
});
