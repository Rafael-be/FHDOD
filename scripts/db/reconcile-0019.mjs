import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_URL_MIGRATIONS;
const expectedDatabase = process.env.RECONCILE_EXPECTED_DATABASE;
if (!databaseUrl || !expectedDatabase) throw new Error("Informe DATABASE_URL_MIGRATIONS e RECONCILE_EXPECTED_DATABASE.");
const target = new URL(databaseUrl);
const local = new Set(["127.0.0.1", "localhost", "[::1]"]).has(target.hostname);
const projectRef = process.env.RECONCILE_EXPECTED_PROJECT_REF;
const remote = projectRef && process.env.RECONCILE_REMOTE_ACK === "SCHEMA_AND_BACKUP_VERIFIED" &&
  expectedDatabase === "postgres" && target.username === `postgres.${projectRef}` &&
  (target.hostname === `db.${projectRef}.supabase.co` || target.hostname.endsWith(".pooler.supabase.com"));
if (target.pathname !== `/${expectedDatabase}` || (!local && !remote))
  throw new Error("Destino não autorizado para reconciliação.");

const folder = resolve(process.cwd(), "src/db/migrations");
const sqlText = readFileSync(resolve(folder, "0019_fix_ombudsman_shift_reference.sql"), "utf8");
if (createHash("sha256").update(sqlText).digest("hex") !== "5b7af7e0a7e2de38927e6f130d0c44a6254856f9c2c556cdea2c5c661a92de33")
  throw new Error("O SQL histórico da 0019 mudou.");
const migrations = readMigrationFiles({ migrationsFolder: folder });
const migration = migrations[19];
if (!migration || migration.folderMillis !== 1795377610000 || migration.sql.length !== 4)
  throw new Error("Journal ou SQL da 0019 inesperado.");

const client = postgres(databaseUrl, { max: 1, ...(remote ? { ssl: "require" } : {}) });
try {
  await client.begin(async tx => {
    await tx`set local lock_timeout = '3s'`;
    await tx`set local statement_timeout = '15s'`;
    await tx`select pg_advisory_xact_lock(190022)`;
    const state = await tx`select current_database() as database`;
    if (state[0]?.database !== expectedDatabase) throw new Error("Banco de destino divergente.");
    const ledger = await tx`select hash, created_at as "createdAt" from drizzle.__drizzle_migrations order by created_at for update`;
    if (ledger.length !== 19 || ledger.some((row, index) => row.hash !== migrations[index]?.hash || Number(row.createdAt) !== migrations[index]?.folderMillis))
      throw new Error("Prefixo do ledger divergente.");
    const constraints = await tx`select conrelid::regclass::text as table_name, conname, pg_get_constraintdef(oid) as definition,
      convalidated, condeferrable, condeferred, confmatchtype, confupdtype, confdeltype
      from pg_constraint where conname in ('submission_session_shift_fk', 'ombudsman_ticket_shift_fk') order by conname`;
    const expected = ["ombudsman_tickets", "submission_sessions"];
    if (constraints.length !== 2 || constraints.some((row, index) =>
      row.table_name !== expected[index] ||
      row.definition !== "FOREIGN KEY (shift_range_id, shift_sheet_version_id, sector_id) REFERENCES sector_shift_ranges(id, shift_sheet_version_id, sector_id) ON DELETE RESTRICT" ||
      !row.convalidated || row.condeferrable || row.condeferred || row.confmatchtype !== "s" || row.confupdtype !== "a" || row.confdeltype !== "r"))
      throw new Error("As FKs não equivalem integralmente à 0019.");
    const objects = await tx`select relname from pg_class where relname in ('report_jobs', 'home_survey_campaigns')`;
    if (objects.length) throw new Error("Objetos posteriores já existem sem ledger.");
    await tx`insert into drizzle.__drizzle_migrations(hash,created_at) values(${migration.hash},${migration.folderMillis})`;
  });
  process.stdout.write("0019 reconciliada no banco local após validação de schema e ledger.\n");
} finally { await client.end({ timeout: 5 }); }
