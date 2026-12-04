/**
 * 起一个一次性的本地 PostgreSQL，用完就删。
 *
 * 为什么不用 embedded-postgres 的高层 API：
 *   initdb 无法在含中文的路径下完成初始化（post-bootstrap 阶段把 GBK 字节塞进 UTF8 库，
 *   报 FATAL: invalid byte sequence for encoding "UTF8": 0xb2）。
 *   所以这里先把原生二进制复制到纯 ASCII 目录，再自己 spawn initdb / postgres。
 *
 * 只依赖 embedded-postgres 带来的平台二进制包，不需要本机装 psql 或 docker。
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

const PLATFORM_PKG = (() => {
  const arch = os.arch();
  const platform = os.platform();
  if (platform === 'win32' && arch === 'x64') return '@embedded-postgres/windows-x64';
  if (platform === 'darwin') return `@embedded-postgres/darwin-${arch}`;
  if (platform === 'linux') return `@embedded-postgres/linux-${arch}`;
  return null;
})();

const isAscii = (p) => /^[\x00-\x7F]*$/.test(p);

/** 找一个纯 ASCII 的可写根目录，用来放二进制副本和数据目录。 */
async function asciiWorkspace() {
  const candidates = [
    process.env.WB_PG_ASCII_ROOT,
    path.join(os.tmpdir(), 'wb-pg-tmp'),
    IS_WIN ? 'C:\\wb-pg-tmp' : '/tmp/wb-pg-tmp',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (!isAscii(dir)) continue;
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.access(dir);
      return dir;
    } catch {
      // 没权限就换下一个
    }
  }
  throw new Error(
    '找不到可写的纯 ASCII 目录，Postgres 无法初始化。可设置环境变量 WB_PG_ASCII_ROOT 指向一个纯英文路径。'
  );
}

/** 载入平台二进制包，返回三个可执行文件路径与 native 根目录。 */
async function resolveBinaries() {
  if (!PLATFORM_PKG) {
    throw new Error(`不支持的平台 ${os.platform()}/${os.arch()}`);
  }
  let mod;
  try {
    mod = await import(PLATFORM_PKG);
  } catch (err) {
    throw new Error(
      `缺少 ${PLATFORM_PKG}，先执行 npm install。原始错误：${err.message}`
    );
  }
  return {
    initdb: mod.initdb,
    postgres: mod.postgres,
    pgCtl: mod.pg_ctl,
    nativeRoot: path.dirname(path.dirname(mod.initdb)),
    version: PLATFORM_PKG,
  };
}

/** 二进制所在路径含中文时，复制一份到 ASCII 目录并复用。 */
async function ensureAsciiBinaries(log) {
  const bin = await resolveBinaries();
  if (isAscii(bin.nativeRoot)) return bin;

  const ws = await asciiWorkspace();
  const cacheKey = `${os.platform()}-${os.arch()}-${bin.version.split('/').pop()}`;
  const target = path.join(ws, `bin-${cacheKey}`);

  if (existsSync(path.join(target, 'bin', `initdb${EXE}`))) {
    log(`  复用 ASCII 二进制副本 ${target}`);
  } else {
    log(`  当前路径含中文，复制 Postgres 二进制到 ${target}（约 113 MB，只需一次）`);
    const tmp = target + '.tmp';
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(tmp, { recursive: true });
    await fs.cp(bin.nativeRoot, tmp, { recursive: true });
    await fs.rm(target, { recursive: true, force: true });
    await fs.rename(tmp, target);
  }

  return {
    initdb: path.join(target, 'bin', `initdb${EXE}`),
    postgres: path.join(target, 'bin', `postgres${EXE}`),
    pgCtl: path.join(target, 'bin', `pg_ctl${EXE}`),
    nativeRoot: target,
    version: bin.version,
  };
}

function freePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

function run(cmd, args, { onLine, env, quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, ...env },
      // pg_ctl 会把句柄继承给 postgres，用 pipe 的话 'close' 永远不触发。
      // 这类命令的日志已经写进 -l 文件，直接丢弃 stdio。
      stdio: quiet ? ['ignore', 'ignore', 'ignore'] : ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const handle = (chunk) => {
      const text = chunk.toString('utf8');
      out += text;
      if (onLine) text.split(/\r?\n/).filter(Boolean).forEach(onLine);
    };
    if (!quiet) {
      child.stdout.on('data', handle);
      child.stderr.on('data', handle);
    }
    child.on('error', reject);
    // 用 exit 而不是 close：postgres 继承的句柄可能让 close 迟到
    child.on('exit', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`命令失败（退出码 ${code}）：${cmd}\n${out.trim().slice(0, 800)}`));
    });
  });
}

export { freePort };

/**
 * @returns {Promise<{connInfo: object, dataDir: string, stop: () => Promise<void>}>}
 */
export async function startLocalPg({
  user = 'postgres',
  password = 'postgres',
  database = 'app_test',
  log = () => {},
  verbose = false,
} = {}) {
  const bin = await ensureAsciiBinaries(log);
  const ws = await asciiWorkspace();

  const port = await freePort();
  const dataDir = path.join(ws, `data-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);

  const passwordFile = path.join(ws, `pw-${Date.now()}.txt`);
  await fs.writeFile(passwordFile, password + '\n');

  try {
    await run(
      bin.initdb,
      [
        `--pgdata=${dataDir}`,
        '--auth=password',
        `--username=${user}`,
        `--pwfile=${passwordFile}`,
        '--lc-messages=C',
        '--locale=C',
        '--encoding=UTF8',
      ],
      { onLine: verbose ? (l) => log(l) : undefined, env: { LC_MESSAGES: 'C', LC_ALL: 'C' } }
    );
  } finally {
    await fs.rm(passwordFile, { force: true });
  }

  // Windows 上必须以非管理员令牌启动：pg_ctl 会用 CreateRestrictedToken 降权，
  // 直接 spawn postgres.exe 会被拒绝（"Execution of PostgreSQL by a user with
  // administrative permissions is not permitted"）。所以统一走 pg_ctl。
  const logFile = path.join(dataDir, 'server.log');
  await run(
    bin.pgCtl,
    [
      '-D',
      dataDir,
      '-l',
      logFile,
      '-o',
      `-p ${port} -c listen_addresses=127.0.0.1 -c fsync=off`,
      '-w',
      '-t',
      '60',
      'start',
    ],
    { env: { LC_ALL: 'C', LC_MESSAGES: 'C' }, quiet: true }
  );

  const connInfo = {
    host: '127.0.0.1',
    port,
    user,
    password,
    database: 'postgres', // 先连默认库，再建测试库
  };

  const { Client } = await import('pg');

  // pg_ctl -w 已经等过一次，这里再兜一层，防止端口就绪但数据库还在恢复
  const deadline = Date.now() + 30_000;
  let lastErr;
  for (;;) {
    const c = new Client(connInfo);
    try {
      await c.connect();
      await c.end();
      break;
    } catch (err) {
      lastErr = err;
      await c.end().catch(() => {});
      if (Date.now() > deadline) {
        const tail = await fs.readFile(logFile, 'utf8').catch(() => '');
        throw new Error(`Postgres 30 秒内没有就绪：${lastErr?.message}\n${tail.slice(-800)}`);
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  // 建测试库
  {
    const c = new Client(connInfo);
    await c.connect();
    try {
      await c.query(`create database ${database}`);
    } finally {
      await c.end();
    }
  }

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (verbose) {
      const tail = await fs.readFile(logFile, 'utf8').catch(() => '');
      if (tail) log(tail);
    }
    // immediate 会回滚未提交事务，对一次性测试库正合适
    await run(bin.pgCtl, ['-D', dataDir, '-m', 'immediate', '-w', '-t', '30', 'stop'], {
      env: { LC_ALL: 'C', LC_MESSAGES: 'C' },
      quiet: true,
    }).catch(() => {});
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  };

  return {
    connInfo: { ...connInfo, database },
    dataDir,
    stop,
  };
}
