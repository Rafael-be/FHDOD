import { config } from 'dotenv';
import { spawn } from 'node:child_process';
import postgres from 'postgres';

config({ quiet: true });
const local = config({ path: '.env.development.local', override: true, quiet: true });
if (local.error) throw new Error('Configuração PostgreSQL local ausente.');

const admin = new URL(process.env.LOCAL_DATABASE_URL ?? '');
const test = new URL(process.env.DATABASE_URL_TEST ?? '');
const development = new URL(process.env.DATABASE_URL ?? '');
if (admin.hostname !== '127.0.0.1' || admin.port !== '54334'
    || admin.pathname !== '/fhdod_test' || admin.username !== 'fhdod_admin'
    || test.toString() !== admin.toString()
    || development.host !== admin.host || development.pathname !== '/fhdod_dev'
    || development.username !== 'fhdod_api') {
  throw new Error('As URLs locais de teste e desenvolvimento não correspondem aos bancos esperados.');
}
const runtime = new URL(development);
runtime.pathname = '/fhdod_test';
const sql = postgres(admin.toString(), { max: 1, connect_timeout: 5 });
try {
  const [state] = await sql`select current_database() as database,
    current_setting('fhdod.disposable', true) as marker`;
  if (state?.database !== 'fhdod_test' || state.marker !== 'true')
    throw new Error('O banco de testes não possui o marcador descartável.');
} finally {
  await sql.end({ timeout: 5 });
}

const child = spawn(process.execPath, [
  '--experimental-vm-modules', './node_modules/jest/bin/jest.js', '--runInBand', ...process.argv.slice(2),
], { stdio: 'inherit', env: {
  ...process.env, DATABASE_URL: runtime.toString(), DATABASE_URL_TEST: admin.toString(),
  LOCAL_DATABASE_URL: admin.toString(), POSTGRES_INTEGRATION_TESTS: 'true', REPORT_WORKER_ENABLED: 'false',
} });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => { process.exitCode = code ?? 1; });
