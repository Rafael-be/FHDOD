import postgres from "postgres";
import { QuestionsRepository } from "../../src/modules/questions/questions.repository.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";
import { createFormFixture } from "../helpers/form-fixture.js";
const url=testDatabaseUrl(),runtime=process.env.DATABASE_URL;
const integration=usesIsolatedDatabase(url,runtime)?describe:describe.skip;
integration('catalogue and immutable publications',()=>{
  it('persists standard/NPS catalogue entries without publishing or changing snapshots',async()=>{
    await assertDisposableTestDatabase(url!,runtime!);
    const sql=postgres(url!,{max:1});const rollback=new Error('rollback');
    try { await expect(sql.begin(async tx=>{
      const db=tx as unknown as postgres.Sql;
      const [user]=await db<{id:number}[]>`insert into users(role_id,full_name,email,password_hash) select id,'Fixture catalogue',${crypto.randomUUID()+'@test.invalid'},'not-a-login-hash' from roles where code='superuser' returning id`;
      const [sector]=await db<{id:number}[]>`insert into sectors(code,name) values (${crypto.randomUUID()},'Fixture catalogue') returning id`;
      const before=await db`select * from sector_current_forms order by sector_id`;
      const snapshots=await db`select * from submission_form_questions order by form_version_id,position`;
      await db`set local role fhdod_api`;
      const repo=new QuestionsRepository(db);
      const standard=await repo.createStandard('Nouvelle question','selected_sectors',[sector!.id],user!.id);
      const nps=await repo.createNps('NPS fixture','selected_sectors',[sector!.id],user!.id);
      expect(standard).toMatchObject({text:'Nouvelle question',isNps:false});
      expect(nps).toMatchObject({text:'NPS fixture',isNps:true});
      const listed=await repo.listCatalog({sectorId:sector!.id,limit:25,offset:0});
      expect(listed.find(item=>item.id===standard.id)?.questionVersionId).toEqual(expect.any(Number));
      expect(listed.find(item=>item.id===nps.id)?.questionVersionId).toEqual(expect.any(Number));
      expect(await db`select * from sector_current_forms order by sector_id`).toEqual(before);
      expect(await db`select * from submission_form_questions order by form_version_id,position`).toEqual(snapshots);
      throw rollback;
    })).rejects.toBe(rollback); } finally { await sql.end({timeout:5}); }
  });
});

integration('automatic publication of newly published standard questions',()=>{
  it('adds a new selected question to the current form in the same transaction',async()=>{
    await assertDisposableTestDatabase(url!,runtime!);
    const fixture=await createFormFixture(url!,runtime!);
    const sql=postgres(url!,{max:1});const rollback=new Error('rollback automatic publication');
    try { await expect(sql.begin(async tx=>{
      const db=tx as unknown as postgres.Sql;
      const [before]=await db<{id:number;versionNumber:number}[]>`select f.id,f.version_number as "versionNumber" from sector_current_forms c join submission_form_versions f on f.id=c.form_version_id where c.sector_id=${fixture.sectorId}`;
      const repo=new QuestionsRepository(db);
      const question=await repo.createStandard('Nova automática','selected_sectors',[fixture.sectorId],fixture.adminId);
      const [after]=await db<{id:number}[]>`select form_version_id as id from sector_current_forms where sector_id=${fixture.sectorId}`;
      expect(after!.id).not.toBe(before!.id);
      expect(await db`select 1 from submission_form_questions where form_version_id=${after!.id} and question_id=${question.id}`).toHaveLength(1);
      expect(await db`select version_number from submission_form_versions where id=${before!.id}`).toHaveLength(1);
      throw rollback;
    })).rejects.toBe(rollback); } finally { await sql.end({timeout:5}); await fixture.cleanup(); }
  });
});
