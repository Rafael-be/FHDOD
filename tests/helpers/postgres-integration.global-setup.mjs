import "dotenv/config";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";
import postgres from "postgres";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function integrationTestFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return integrationTestFiles(path);
    return entry.name.endsWith(".integration.test.ts") ? [path] : [];
  });
}

function assertPostgresSuitesUseTheCentralGuard() {
  const unguarded = integrationTestFiles(join(process.cwd(), "tests"))
    .filter((path) => {
      const source = readFileSync(path, "utf8");
      return source.includes("postgres(") && !source.includes("usesIsolatedDatabase(");
    });
  if (unguarded.length > 0) {
    throw new Error(
      `Suites PostgreSQL sem o guard central: ${unguarded.join(", ")}`,
    );
  }
}

function effectivePort(url) {
  return url.port || "5432";
}

function validUrls(adminUrl, runtimeUrl) {
  if (!adminUrl || !runtimeUrl) return false;
  try {
    const admin = new URL(adminUrl);
    const runtime = new URL(runtimeUrl);
    return localHosts.has(admin.hostname)
      && localHosts.has(runtime.hostname)
      && admin.hostname === runtime.hostname
      && effectivePort(admin) === effectivePort(runtime)
      && admin.pathname === "/fhdod_test"
      && runtime.pathname === "/fhdod_test"
      && decodeURIComponent(runtime.username) === "fhdod_api";
  } catch {
    return false;
  }
}

export default async function setupPostgresIntegrationTests() {
  assertPostgresSuitesUseTheCentralGuard();
  if (process.env.POSTGRES_INTEGRATION_TESTS !== "true") return;

  const adminUrl = process.env.LOCAL_DATABASE_URL ?? process.env.DATABASE_URL_TEST;
  const runtimeUrl = process.env.DATABASE_URL;
  if (!validUrls(adminUrl, runtimeUrl)) {
    throw new Error("POSTGRES_INTEGRATION_TESTS=true exige URLs locais compatíveis para fhdod_test.");
  }

  const admin = postgres(adminUrl, { max: 1 });
  const runtime = postgres(runtimeUrl, { max: 1 });
  try {
    const [adminState] = await admin`select current_database() as database, current_setting('fhdod.disposable', true) as marker`;
    const [runtimeState] = await runtime`select current_database() as database, current_user as role, current_setting('fhdod.disposable', true) as marker`;
    if (
      adminState?.database !== "fhdod_test"
      || runtimeState?.database !== "fhdod_test"
      || runtimeState?.role !== "fhdod_api"
      || adminState?.marker !== "true"
      || runtimeState?.marker !== "true"
    ) {
      throw new Error("Banco de integração não possui o marcador descartável aprovado.");
    }
    // A schema-only clone omits bootstrap rows required by production services.
    // Reuse the canonical role/permission seed only after the disposable guard.
    const bootstrap = readFileSync(join(process.cwd(), "src/db/bootstrap/FHDOD.sql"), "utf8");
    const start = bootstrap.indexOf("INSERT INTO public.roles (code, name)");
    const end = bootstrap.indexOf("-- A sessão de planilha inicial", start);
    if (start < 0 || end < 0) throw new Error("Seed estático de papéis não encontrado.");
    await admin.begin(async tx => {
      await tx.unsafe(bootstrap.slice(start, end));
      await tx`insert into dashboard_summary_state(singleton_id) values (1)
        on conflict (singleton_id) do nothing`;
      await tx`insert into tv_wall_configuration(id, settings)
        values (1, '{"indicators":[],"sectorIds":[],"periodDays":7,"refreshSeconds":60}'::jsonb)
        on conflict (id) do nothing`;
      // A valid, synthetic policy is shared reference data for HTTP fixtures.
      await tx`
        insert into users(role_id, full_name, email, password_hash)
        select id, 'Integration fixture', 'integration-reference@test.invalid', 'not-a-login-hash'
        from roles where code='superuser' and not exists
          (select 1 from users where lower(btrim(email))='integration-reference@test.invalid')`;
      const [fixtureUser] = await tx`select id from users where email='integration-reference@test.invalid'`;
      const [page] = await tx`
        insert into content_pages(slug,title) values ('lgpd','Política sintética de testes')
        on conflict (slug) do update set slug=excluded.slug returning id`;
      const [valid] = await tx`select id from content_page_versions
        where page_id=${page.id} and is_current=true and length(btrim(content))>0 limit 1`;
      if (!valid) {
        await tx`update content_page_versions set is_current=false where page_id=${page.id} and is_current=true`;
        await tx`insert into content_page_versions(page_id,version_number,content,is_current,created_by_user_id)
          select ${page.id},coalesce(max(version_number),0)+1,'Política sintética de testes.',true,${fixtureUser.id}
          from content_page_versions where page_id=${page.id}`;
      }
    });
  } finally {
    await Promise.all([admin.end({ timeout: 5 }), runtime.end({ timeout: 5 })]);
  }
}
