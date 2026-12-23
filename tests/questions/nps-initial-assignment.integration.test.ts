import "dotenv/config";
import postgres from "postgres";
import { jest } from "@jest/globals";
import { QuestionsRepository } from "../../src/modules/questions/questions.repository.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const testUrl = testDatabaseUrl();
const runtimeUrl = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(testUrl, runtimeUrl) ? describe : describe.skip;

jest.setTimeout(15_000);

integration("initial NPS assignment without global NPS", () => {
  it("assigns and publishes only eligible sectors, while preserving invalid candidates", async () => {
    await assertDisposableTestDatabase(testUrl!, runtimeUrl!);
    const sql = postgres(testUrl!, { max: 1 });
    const rollback = new Error("rollback NPS initial assignment fixture");
    try {
      await expect(sql.begin(async (transaction) => {
        const db = transaction as unknown as postgres.Sql;
        const [actor] = await db<{ id: number }[]>`insert into users(role_id,full_name,email,password_hash)
          select id,'NPS initial fixture',${crypto.randomUUID() + "@test.invalid"},'not-a-login-hash' from roles where code='superuser' returning id`;
        const sectorIds: number[] = [];
        for (const name of ["A", "B", "C", "invalid"]) {
          const [sector] = await db<{ id: number }[]>`insert into sectors(code,name) values (${crypto.randomUUID()},${"NPS " + name}) returning id`;
          sectorIds.push(sector!.id);
        }
        const [standard] = await db<{ id: number }[]>`insert into questions(question_kind,scope,is_nps,display_order,created_by_user_id)
          values ('standard','all_sectors',false,1,${actor!.id}) returning id`;
        await db`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id)
          values (${standard!.id},1,'Pergunta padrão',true,${actor!.id})`;
        await db`insert into question_sector_assignments(question_id,sector_id,assignment_source,display_order,assigned_by_user_id)
          values (${standard!.id},${sectorIds[0]},'global',1,${actor!.id}),(${standard!.id},${sectorIds[1]},'global',1,${actor!.id})`;
        const [local] = await db<{ id: number }[]>`insert into questions(question_kind,scope,sector_id,is_nps,display_order,created_by_user_id)
          values ('sector','sector_only',${sectorIds[0]},false,1,${actor!.id}) returning id`;
        await db`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id)
          values (${local!.id},1,'Pergunta local',true,${actor!.id})`;
        const [existingNps] = await db<{ id: number }[]>`insert into questions(question_kind,scope,is_nps,display_order,created_by_user_id)
          values ('standard','selected_sectors',true,2147483647,${actor!.id}) returning id`;
        await db`insert into question_versions(question_id,version_number,text,is_current,created_by_user_id)
          values (${existingNps!.id},1,'NPS vigente B',true,${actor!.id})`;
        await db`insert into sector_nps_assignments(sector_id,question_id,assignment_source,assigned_by_user_id)
          values (${sectorIds[1]},${existingNps!.id},'specific',${actor!.id})`;

        async function currentForm(sectorId: number, items: Array<{ questionId: number; questionVersionId: number; kind: "sector" | "standard"; nps: boolean; text: string }>) {
          const [version] = await db<{ id: number }[]>`insert into submission_form_versions(sector_id,version_number,fingerprint,published_at)
            values (${sectorId},1,${crypto.randomUUID()},now()) returning id`;
          for (const [index, item] of items.entries()) await db`insert into submission_form_questions(form_version_id,question_id,question_version_id,position,question_kind,is_nps,text)
            values (${version!.id},${item.questionId},${item.questionVersionId},${index + 1},${item.kind},${item.nps},${item.text})`;
          await db`insert into sector_current_forms(sector_id,form_version_id,revision) values (${sectorId},${version!.id},1)`;
          return version!.id;
        }
        async function draftForm(sectorId: number, items: Array<{ questionId: number; questionVersionId: number; kind: "sector" | "standard"; nps: boolean; text: string }>) {
          const [draft] = await db<{ id: number }[]>`insert into submission_form_drafts(sector_id,revision,updated_by_user_id) values (${sectorId},1,${actor!.id}) returning id`;
          for (const [index, item] of items.entries()) await db`insert into submission_form_draft_questions(draft_id,question_id,source_question_version_id,position,question_kind,is_nps,text)
            values (${draft!.id},${item.questionId},${item.questionVersionId},${index + 1},${item.kind},${item.nps},${item.text})`;
          return draft!.id;
        }
        const [standardVersion] = await db<{ id: number }[]>`select id from question_versions where question_id=${standard!.id}`;
        const [localVersion] = await db<{ id: number }[]>`select id from question_versions where question_id=${local!.id}`;
        const [existingNpsVersion] = await db<{ id: number }[]>`select id from question_versions where question_id=${existingNps!.id}`;
        await draftForm(sectorIds[0]!, [
          { questionId: local!.id, questionVersionId: localVersion!.id, kind: "sector", nps: false, text: "Pergunta local" },
          { questionId: standard!.id, questionVersionId: standardVersion!.id, kind: "standard", nps: false, text: "Pergunta padrão" },
        ]);
        const oldB = await currentForm(sectorIds[1]!, [
          { questionId: standard!.id, questionVersionId: standardVersion!.id, kind: "standard", nps: false, text: "Pergunta padrão" },
          { questionId: existingNps!.id, questionVersionId: existingNpsVersion!.id, kind: "standard", nps: true, text: "NPS vigente B" },
        ]);
        const invalid = await draftForm(sectorIds[3]!, [
          { questionId: local!.id, questionVersionId: localVersion!.id, kind: "sector", nps: false, text: "Pergunta local" },
        ]);

        const repository = new QuestionsRepository(db);
        const candidate = await repository.createNps("NPS inicial", "selected_sectors", [sectorIds[0]!, sectorIds[1]!], actor!.id);
        const [newA] = await db<{ id: number }[]>`select form_version_id as id from sector_current_forms where sector_id=${sectorIds[0]}`;
        expect(newA!.id).toEqual(expect.any(Number));
        expect(await db`select 1 from submission_form_questions where form_version_id=${newA!.id} and question_id=${candidate.id} and is_nps=true`).toHaveLength(1);
        expect(await db`select count(*)::int from submission_form_questions where form_version_id=${newA!.id} and is_nps=true`).toEqual([{ count: 1 }]);
        expect((await db<{ id: number }[]>`select form_version_id as id from sector_current_forms where sector_id=${sectorIds[1]}`)[0]!.id).toBe(oldB);
        expect(await db`select 1 from sector_nps_assignments where sector_id=${sectorIds[1]} and question_id=${candidate.id} and ended_at is null`).toHaveLength(0);
        expect(await db`select 1 from sector_nps_assignments where sector_id=${sectorIds[0]} and question_id=${candidate.id} and ended_at is null`).toHaveLength(1);
        expect(await db`select 1 from sector_nps_assignments where sector_id=${sectorIds[2]} and question_id=${candidate.id} and ended_at is null`).toHaveLength(0);

        const invalidCandidate = await repository.createNps("NPS candidato inválido", "selected_sectors", [sectorIds[3]!], actor!.id);
        expect(await db`select 1 from sector_current_forms where sector_id=${sectorIds[3]}`).toHaveLength(0);
        expect(await db`select 1 from submission_form_drafts where id=${invalid}`).toHaveLength(1);
        expect(await db`select 1 from sector_nps_assignments where sector_id=${sectorIds[3]} and question_id=${invalidCandidate.id} and ended_at is null`).toHaveLength(1);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
});
