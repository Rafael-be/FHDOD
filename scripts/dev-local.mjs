import { config } from 'dotenv';
import { spawn } from 'node:child_process';
import postgres from 'postgres';
config({ quiet: true });
const local = config({ path: '.env.development.local', override: true, quiet: true });
if (local.error) throw new Error('Crie .env.development.local com as conexões PostgreSQL locais. Consulte README.');
function connection(name) {
  try { return new URL(local.parsed?.[name] ?? ''); }
  catch { throw new Error(`Conexão local inválida em ${name}.`); }
}
for (const name of ['DATABASE_URL', 'DATABASE_URL_MIGRATIONS', 'DATABASE_URL_TEST', 'LOCAL_DATABASE_URL']) {
  const target = connection(name);
  if (!['localhost','127.0.0.1','[::1]'].includes(target.hostname))
    throw new Error(`${name} precisa apontar explicitamente para PostgreSQL local.`);
}
const runtime = connection('DATABASE_URL');
const migrations = connection('DATABASE_URL_MIGRATIONS');
const test = connection('DATABASE_URL_TEST');
const isolated = connection('LOCAL_DATABASE_URL');
if (runtime.host !== migrations.host || runtime.pathname !== migrations.pathname || runtime.username !== 'fhdod_api'
    || migrations.username === runtime.username)
  throw new Error('As conexões locais devem usar o mesmo banco e runtime fhdod_api.');
if (test.host !== runtime.host || isolated.host !== runtime.host
    || test.pathname !== '/fhdod_test' || isolated.pathname !== '/fhdod_test'
    || test.username === 'fhdod_api' || isolated.username === 'fhdod_api')
  throw new Error('As conexões de testes devem usar fhdod_test local com papel administrativo.');
const command=process.argv[2]??'server';
if(!['server','migrate','check'].includes(command)) throw new Error('Comando local inválido.');
const database = runtime.pathname.slice(1);
if (!['fhdod_dev', 'fhdod_test'].includes(database) || (command === 'migrate' && database !== 'fhdod_test'))
  throw new Error('Servidor local exige fhdod_dev ou fhdod_test; migrations locais exigem fhdod_test. A referência é protegida.');
const sql = postgres(runtime.toString(), { max: 1, connect_timeout: 5 });
try {
  const [identity] = await sql.begin(async (tx) => {
    await tx`set transaction read only`;
    return tx`select current_database() as database, current_user as role,
      current_setting('fhdod.disposable', true) as disposable`;
  });
  if (identity.database !== database || identity.role !== 'fhdod_api'
      || (database === 'fhdod_test') !== (identity.disposable === 'true'))
    throw new Error('Identidade ou marcador do banco local incompatível com o modo selecionado.');
} finally {
  await sql.end({ timeout: 1 });
}
process.env.REPORT_WORKER_ENABLED = local.parsed?.REPORT_WORKER_ENABLED ?? 'false';
delete process.env.AUDIT_RETENTION_DATABASE_URL;
console.log(JSON.stringify({command,event:'development.local_database',host:runtime.hostname,port:runtime.port||'5432',database,role:runtime.username,reportWorker:process.env.REPORT_WORKER_ENABLED}));
if (command === 'check') process.exit(0);
const child = spawn(process.execPath, ['--import','tsx',command==='migrate'?'src/db/migrate.ts':'src/server.ts'], {stdio:'inherit',env:process.env});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=> child.kill(signal));
child.on('exit',code=>{process.exitCode=code??1;});
