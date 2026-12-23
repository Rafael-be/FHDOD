import { spawn } from "node:child_process";

const database = process.env.MIGRATION_DATABASE ?? "fhdod_dev";
if (!new Set(["fhdod_dev", "fhdod_test"]).has(database)) {
  throw new Error("MIGRATION_DATABASE deve ser fhdod_dev ou fhdod_test.");
}

const user = process.env.POSTGRES_USER;
const password = process.env.POSTGRES_PASSWORD;
if (!user || !password) throw new Error("Credenciais administrativas locais ausentes.");

const url = new URL(`postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@db:5432/${database}`);
process.env.DATABASE_URL_MIGRATIONS = url.toString();

const target = process.argv[2] === "check" ? "src/db/migration-check.ts" : "src/db/migrate.ts";
const child = spawn(process.execPath, ["--import", "tsx", target], { stdio: "inherit", env: process.env });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
