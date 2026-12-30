// Start an ephemeral, password-protected native PostgreSQL cluster on loopback.
// Never connect to a supplied URL or an existing database, even for setup.
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const postgres = require('postgres');
const { installGameSchema, installCurrentMigrations } = require('./database-schema.cjs');

const host = '127.0.0.1';
function binary(name) {
  const file = process.platform === 'win32' ? name + '.exe' : name;
  if (process.env.PG_BIN) return path.resolve(process.env.PG_BIN, file);
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  try {
    const entry = require.resolve(`@embedded-postgres/${platform}-${process.arch}`);
    return path.resolve(path.dirname(entry), '../native/bin', file);
  } catch {
    return file; // PostgreSQL bin directory on PATH
  }
}

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, host, resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function withIsolatedPostgres(run, { max = 16, allowColdCopy = false, through, identity = false } = {}) {
  if (!Number.isInteger(max) || max < 1 || max > 80) throw new RangeError('max must be 1..80');
  const port = await availablePort();
  const user = 'postgres';
  const password = randomBytes(32).toString('hex');
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sueca-pg-'));
  const data = path.join(root, 'data');
  const pwfile = path.join(root, 'password');
  const log = path.join(root, 'postgres.log');
  const invoke = (name, args) => execFileSync(binary(name), args, {
    // On Windows a detached postmaster can otherwise inherit Node's pipes.
    windowsHide: true, cwd: root, stdio: name === 'pg_ctl' ? 'ignore' : ['ignore', 'pipe', 'pipe'], timeout: 90000,
  });
  let sql, restoredRoot;
  try {
    fs.writeFileSync(pwfile, password + '\n', { mode: 0o600 });
    invoke('initdb', ['-D', data, '--no-locale', '--encoding=UTF8', '-U', user,
      '-A', 'scram-sha-256', '--pwfile', pwfile]);
    fs.unlinkSync(pwfile);
    const settings = `-h ${host} -p ${port} -c wal_level=logical -c unix_socket_directories= -c max_connections=100`;
    invoke('pg_ctl', ['-D', data, '-l', log, '-o', settings, '-w', 'start']);
    sql = postgres({ host, port, user, password, database: 'postgres', ssl: false, max,
      onnotice() {}, connection: { application_name: 'sueca-local-test', statement_timeout: 30000 } });
    const [{ directory }] = await sql`SELECT current_setting('data_directory') AS directory`;
    if (fs.realpathSync(directory) !== fs.realpathSync(data)) throw new Error('Unexpected PostgreSQL data directory');
    const setup = await sql.reserve();
    try {
      const exec = source => setup.unsafe(source).simple();
      await installGameSchema(exec);
      await installCurrentMigrations(exec, { through, identity });
    } finally {
      setup.release();
    }
    if (allowColdCopy !== true) return await run(sql);
    // Explicit recovery exercise only. Keep the stopped source intact. The
    // restored directory is a different temporary cluster, never a caller URL.
    const restore = async transfer => {
      if (restoredRoot || typeof transfer !== 'function') throw Error('Invalid restore request');
      await sql.end({ timeout: 3 });
      sql = undefined;
      invoke('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
      if (fs.existsSync(path.join(data, 'postmaster.pid')) || fs.realpathSync(data) !== data)
        throw Error('Source cluster is not safely stopped');
      restoredRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sueca-pg-'));
      const restored = path.join(restoredRoot, 'data');
      await transfer({ source: data, backup: path.join(root, 'backup'), restored });
      if (fs.realpathSync(restored) !== restored || fs.existsSync(path.join(restored, 'postmaster.pid')))
        throw Error('Unexpected restore directory');
      invoke('pg_ctl', ['-D', restored, '-l', path.join(restoredRoot, 'postgres.log'), '-o', settings, '-w', 'start']);
      sql = postgres({ host, port, user, password, database: 'postgres', ssl: false, max,
        onnotice() {}, connection: { application_name: 'sueca-local-restore', statement_timeout: 30000 } });
      const [copy] = await sql`SELECT current_setting('data_directory') AS directory`;
      if (fs.realpathSync(copy.directory) !== restored) throw Error('Unexpected restored cluster');
      return sql;
    };
    return await run(sql, restore);
  } finally {
    await sql?.end({ timeout: 3 });
    for (const dir of [restoredRoot, root].filter(Boolean)) {
      const cluster = path.join(dir,'data');
      if (fs.existsSync(path.join(cluster, 'postmaster.pid'))) {
        invoke('pg_ctl', ['-D', cluster, '-m', 'fast', '-w', 'stop']);
      }
      // Only fresh children of the system temp directory belong to this run.
      if (fs.realpathSync(dir) === dir && path.dirname(dir) === fs.realpathSync(os.tmpdir())) {
        fs.rmSync(dir, { recursive: true, maxRetries: 3 });
      }
    }
  }
}

module.exports = { withIsolatedPostgres };
