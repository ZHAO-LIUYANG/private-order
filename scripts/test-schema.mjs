#!/usr/bin/env node
/**
 * 在一个干净的本地 PostgreSQL 里把 schema.sql 跑一遍，并做权限 / 状态机断言。
 *
 *   node scripts/test-schema.mjs              # 起临时库、跑完、销毁
 *   node scripts/test-schema.mjs --verbose    # 打出 initdb / postgres 日志
 *   node scripts/test-schema.mjs --keep       # 跑完不删数据目录，方便手工连进去看
 *
 * 不需要本机装 psql，也不需要 docker：直接用 embedded-postgres 带的原生二进制。
 * 退出码 0 = 全部通过，1 = 有失败。
 */

import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { startLocalPg } from './lib/local-pg.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
const schemaPath = join(repoRoot, 'schema.sql');

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const verbose = args.includes('--verbose');

const PG_USER = 'postgres';
const PG_PASS = 'postgres';
const DB_NAME = 'app_test';

// ---------------------------------------------------------------- 输出

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

let passed = 0;
const failures = [];

const log = (msg = '') => process.stdout.write(msg + '\n');

async function ok(name, fn) {
  try {
    const detail = await fn();
    passed++;
    log(`  ${C.green('PASS')}  ${name}${detail ? C.dim('  · ' + detail) : ''}`);
  } catch (err) {
    failures.push({ name, error: err });
    log(`  ${C.red('FAIL')}  ${name}`);
    log(`        ${C.red(String(err.message).split('\n')[0])}`);
  }
}

/** 断言必须抛错，且错误信息包含 expect 片段。 */
async function shouldFail(name, expect, fn) {
  try {
    await fn();
    failures.push({ name, error: new Error('本应被拒绝，但执行成功了') });
    log(`  ${C.red('FAIL')}  ${name}`);
    log(`        ${C.red('本应被拒绝，但执行成功了')}`);
  } catch (err) {
    const msg = String(err.message || err);
    if (expect && !msg.includes(expect)) {
      failures.push({ name, error: err });
      log(`  ${C.red('FAIL')}  ${name}`);
      log(`        ${C.red(`错误信息不含 "${expect}"：${msg.split('\n')[0]}`)}`);
      return;
    }
    passed++;
    log(`  ${C.green('PASS')}  ${name}${C.dim('  · ' + (msg.split('\n')[0] || '').slice(0, 70))}`);
  }
}

// ---------------------------------------------------------------- 连接

let connInfo;

function newClient() {
  return new Client(connInfo);
}

/** 以某个身份跑一段逻辑：传 null 为超级用户直连，否则 set role 模拟匿名 / 登录用户。 */
async function as(role, uid, fn) {
  const c = newClient();
  await c.connect();
  try {
    if (role) await c.query(`set role ${role}`);
    // auth.uid() 读这个 session 变量；对 SECURITY DEFINER 函数同样可见
    await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
    return await fn(c);
  } finally {
    await c.end().catch(() => {});
  }
}

const anon = (fn) => as('anon', '', fn);
const user = (uid, fn) => as('authenticated', uid, fn);
const root = (fn) => as(null, '', fn);

// ---------------------------------------------------------------- 托管平台预置物

/**
 * 托管平台（Supabase / WorkBuddy 云服务）自带 auth.uid() 和 anon / authenticated 两个角色。
 * 普通 PostgreSQL 没有，这里补上，让 schema.sql 原样可跑。
 */
const BOOTSTRAP_SQL = `
create schema if not exists auth;

create or replace function auth.uid() returns text
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '') $$;

grant usage on schema auth to public;
grant execute on function auth.uid() to public;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

grant usage on schema public to anon, authenticated;
`;

async function exec(sql) {
  const c = newClient();
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

async function execWith(sql, params) {
  const c = newClient();
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}

// ---------------------------------------------------------------- 主流程

async function main() {
  log(C.bold('\n私藏点单 · schema.sql 端到端自检'));

  const schemaSql = await readFile(schemaPath, 'utf8');

  log('启动临时 PostgreSQL…');
  const pg = await startLocalPg({
    user: PG_USER,
    password: PG_PASS,
    database: DB_NAME,
    verbose,
    log: (m) => log(C.dim(m)),
  });
  connInfo = pg.connInfo;

  log(C.dim(`  127.0.0.1:${pg.connInfo.port} / ${DB_NAME}\n`));

  try {
    // ---------- 1. 初始化
    log(C.bold('1. 初始化'));

    await ok('预置 auth.uid() 与 anon / authenticated 角色', async () => {
      await exec(BOOTSTRAP_SQL);
    });

    await ok('schema.sql 首次执行无报错', async () => {
      await exec(schemaSql);
    });

    // README 承诺"脚本可重复执行"，得验
    await ok('schema.sql 重复执行无报错（幂等）', async () => {
      await exec(schemaSql);
    });

    await ok('表、函数、触发器齐全', async () => {
      const { rows: t } = await execWith(
        `select tablename from pg_tables where schemaname = 'public' order by tablename`
      );
      const tables = t.map((r) => r.tablename);
      for (const name of ['menu_items', 'orders', 'space_members', 'spaces']) {
        if (!tables.includes(name)) throw new Error(`缺表 ${name}`);
      }
      const { rows: f } = await execWith(
        `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' order by proname`
      );
      const fns = f.map((r) => r.proname);
      for (const name of [
        'act_on_order',
        'create_couple_space',
        'is_space_member',
        'join_couple_space',
        'preserve_order_identity',
        'refresh_invite_code',
      ]) {
        if (!fns.includes(name)) throw new Error(`缺函数 ${name}`);
      }
      const { rows: tr } = await execWith(`select tgname from pg_trigger where not tgisinternal`);
      if (!tr.some((r) => r.tgname === 'orders_preserve_identity')) {
        throw new Error('缺触发器 orders_preserve_identity');
      }
      return `${tables.length} 表 / ${fns.length} 函数 / ${tr.length} 触发器`;
    });

    await ok('4 张表都启用了 RLS', async () => {
      const { rows } = await execWith(
        `select relname, relrowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relkind = 'r'`
      );
      const off = rows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
      if (off.length) throw new Error(`未启用 RLS：${off.join(', ')}`);
      return `${rows.length} 张表全部开启`;
    });

    await ok('authenticated 对 orders 没有 UPDATE 权限', async () => {
      const { rows } = await execWith(
        `select has_table_privilege('authenticated', 'public.orders', 'UPDATE') as can_update,
                has_table_privilege('authenticated', 'public.orders', 'INSERT') as can_insert`
      );
      if (rows[0].can_update) throw new Error('authenticated 竟然能 UPDATE orders');
      if (!rows[0].can_insert) throw new Error('authenticated 不能 INSERT orders，点单会失败');
    });

    // ---------- 2. 匿名
    log('\n' + C.bold('2. 匿名角色'));

    await shouldFail('anon 读 orders 被拒', 'permission denied', () =>
      anon((c) => c.query('select * from public.orders'))
    );

    await shouldFail('anon 调 create_couple_space 被拒', 'permission denied', () =>
      anon((c) => c.query(`select public.create_couple_space('我们', '甲')`))
    );

    // ---------- 3. 空间
    log('\n' + C.bold('3. 双人空间'));

    let spaceId;
    let inviteCode;

    await ok('A 建空间，A 成为 host', async () => {
      spaceId = await user('user-a', async (c) => {
        const { rows } = await c.query(`select public.create_couple_space('两个人的食堂', '阿屿') as id`);
        return rows[0].id;
      });
      const { rows } = await execWith(
        `select s.invite_code, m.role from public.spaces s
         join public.space_members m on m.space_id = s.id where s.id = $1`,
        [spaceId]
      );
      if (rows.length !== 1) throw new Error(`成员数应为 1，实际 ${rows.length}`);
      if (rows[0].role !== 'host') throw new Error(`角色应为 host，实际 ${rows[0].role}`);
      inviteCode = rows[0].invite_code;
      if (!/^[0-9A-Z]{6}$/.test(inviteCode)) throw new Error(`邀请码格式不对：${inviteCode}`);
      return `space=${spaceId} code=${inviteCode}`;
    });

    await shouldFail('未登录调用被拒', '请先登录', () =>
      as('authenticated', '', (c) => c.query(`select public.create_couple_space('x', 'y')`))
    );

    await ok('B 用邀请码加入（大小写不敏感）', async () => {
      const id = await user('user-b', async (c) => {
        const { rows } = await c.query(`select public.join_couple_space($1, '小满') as id`, [
          inviteCode.toLowerCase(),
        ]);
        return rows[0].id;
      });
      if (String(id) !== String(spaceId)) throw new Error(`加入到了错误的空间 ${id}`);
    });

    await shouldFail('C 再加入被拒（已满两人）', '已经有两个人了', () =>
      user('user-c', (c) => c.query(`select public.join_couple_space($1, '丙')`, [inviteCode]))
    );

    await shouldFail('A 再建一个空间被拒', '已经加入一个双人空间', () =>
      user('user-a', (c) => c.query(`select public.create_couple_space('第二个', '阿屿')`))
    );

    await ok('B 重复加入同一空间是幂等的', async () => {
      const id = await user('user-b', async (c) => {
        const { rows } = await c.query(`select public.join_couple_space($1, '小满') as id`, [inviteCode]);
        return rows[0].id;
      });
      if (String(id) !== String(spaceId)) throw new Error('应返回原空间 id');
    });

    // ---------- 4. 菜单
    log('\n' + C.bold('4. 菜单'));

    let itemId;

    await ok('A 新建菜单（带小红书链接）', async () => {
      itemId = await user('user-a', async (c) => {
        const { rows } = await c.query(
          `insert into public.menu_items (space_id, title, category, icon, note_url)
           values ($1, '番茄牛腩', '晚饭', 'bowl', 'https://www.xiaohongshu.com/explore/abc123')
           returning id`,
          [spaceId]
        );
        return rows[0].id;
      });
    });

    await shouldFail('非 https 的笔记链接被约束拦下', 'violates check constraint', () =>
      user('user-a', (c) =>
        c.query(
          `insert into public.menu_items (space_id, title, note_url)
           values ($1, '违规链接', 'http://xiaohongshu.com/x')`,
          [spaceId]
        )
      )
    );

    await ok('非成员看不到这个空间的菜单', async () => {
      const n = await user('user-c', async (c) => {
        const { rows } = await c.query('select count(*)::int as n from public.menu_items');
        return rows[0].n;
      });
      if (n !== 0) throw new Error(`非成员读到了 ${n} 条菜单`);
    });

    await ok('B 改不动 A 的菜单', async () => {
      const n = await user('user-b', async (c) => {
        const { rowCount } = await c.query(`update public.menu_items set title = '被改了' where id = $1`, [
          itemId,
        ]);
        return rowCount;
      });
      if (n !== 0) throw new Error(`影响了 ${n} 行，应该 0 行`);
    });

    await ok('B 删不掉 A 的菜单', async () => {
      const n = await user('user-b', async (c) => {
        const { rowCount } = await c.query(`delete from public.menu_items where id = $1`, [itemId]);
        return rowCount;
      });
      if (n !== 0) throw new Error(`删掉了 ${n} 行`);
    });

    // ---------- 5. 订单状态机
    log('\n' + C.bold('5. 订单状态机'));

    const newOrder = (uid) =>
      user(uid, async (c) => {
        const { rows } = await c.query(
          `insert into public.orders (space_id, items, time_slot, note)
           values ($1, $2::jsonb, '今晚', '少放辣') returning id`,
          [spaceId, JSON.stringify([{ title: '番茄牛腩', icon: 'bowl' }])]
        );
        return rows[0].id;
      });

    const act = (uid, orderId, op, note = null, stars = null) =>
      user(uid, async (c) => {
        // 注意：不能用 select (f()).* —— PG 会把函数按展开的字段数重复调用，
        // 第一次改状态、第二次就撞状态机报错。row_to_json 只求值一次。
        const { rows } = await c.query(`select row_to_json(public.act_on_order($1, $2, $3, $4)) as o`, [
          orderId,
          op,
          note,
          stars,
        ]);
        return rows[0].o;
      });

    let orderId;

    await ok('B 下单，初始 pending', async () => {
      orderId = await newOrder('user-b');
      const { rows } = await execWith('select status from public.orders where id = $1', [orderId]);
      if (rows[0].status !== 'pending') throw new Error(`状态 ${rows[0].status}`);
    });

    await shouldFail('点单人不能自己接单', '不能接单', () => act('user-b', orderId, 'accept'));

    await ok('A 接单 → accepted', async () => {
      const o = await act('user-a', orderId, 'accept');
      if (o.status !== 'accepted') throw new Error(`状态 ${o.status}`);
    });

    await shouldFail('pending 状态不能直接完成', '不能完成', async () => {
      const id = await newOrder('user-b');
      await act('user-a', id, 'complete');
    });

    await ok('B（点单人）也能把已接单推到 preparing', async () => {
      const o = await act('user-b', orderId, 'preparing');
      if (o.status !== 'preparing') throw new Error(`状态 ${o.status}`);
    });

    // 线上真实踩过的坑：参数 note 与 orders.note 同名，报 column reference is ambiguous
    await ok('A 完成订单并写入完成留言', async () => {
      const o = await act('user-a', orderId, 'complete', '汤收得很浓');
      if (o.status !== 'completed') throw new Error(`状态 ${o.status}`);
      if (o.completion_note !== '汤收得很浓') throw new Error(`留言是 ${o.completion_note}`);
      if (!o.completed_at) throw new Error('completed_at 没写');
    });

    await ok('B 也能收尾（accepted 直接 completed）', async () => {
      const id = await newOrder('user-b');
      await act('user-a', id, 'accept');
      const o = await act('user-b', id, 'complete');
      if (o.status !== 'completed') throw new Error(`状态 ${o.status}`);
    });

    await shouldFail('已完成再完成被拒', '不能完成', () => act('user-a', orderId, 'complete'));

    // ---------- 6. 评分
    log('\n' + C.bold('6. 评分'));

    await shouldFail('接单人不能评分', '不能评分', () => act('user-a', orderId, 'rate', null, 5));

    await shouldFail('评分必须是 1–5', '1 到 5', () => act('user-b', orderId, 'rate', null, 6));

    await ok('点单人打 4 星并补记', async () => {
      const o = await act('user-b', orderId, 'rate', '下次多放汤', 4);
      if (o.rating !== 4) throw new Error(`rating=${o.rating}`);
      if (o.completion_note !== '下次多放汤') throw new Error('评分时补记没写进去');
    });

    await shouldFail('不能重复评分', '不能评分', () => act('user-b', orderId, 'rate', null, 5));

    // ---------- 7. 婉拒 / 撤销
    log('\n' + C.bold('7. 婉拒与撤销'));

    await shouldFail('婉拒不留言被拒', '请留一句话', async () => {
      const id = await newOrder('user-b');
      await act('user-a', id, 'decline', '   ');
    });

    await ok('A 婉拒并留言', async () => {
      const id = await newOrder('user-b');
      const o = await act('user-a', id, 'decline', '今晚加班，明天做');
      if (o.status !== 'declined') throw new Error(`状态 ${o.status}`);
      if (o.response_note !== '今晚加班，明天做') throw new Error('留言没写进去');
    });

    await ok('点单 5 分钟内可撤销', async () => {
      const id = await newOrder('user-b');
      const o = await act('user-b', id, 'cancel');
      if (o.status !== 'cancelled') throw new Error(`状态 ${o.status}`);
    });

    await shouldFail('超过 5 分钟不能撤销', '5 分钟', async () => {
      const id = await newOrder('user-b');
      await execWith(`update public.orders set created_at = now() - interval '6 minutes' where id = $1`, [
        id,
      ]);
      await act('user-b', id, 'cancel');
    });

    await shouldFail('接单人不能替对方撤销', '5 分钟', async () => {
      const id = await newOrder('user-b');
      await act('user-a', id, 'cancel');
    });

    // ---------- 8. 越权防护
    log('\n' + C.bold('8. 越权防护'));

    await shouldFail('客户端直接 UPDATE 订单状态被拒', 'permission denied', () =>
      user('user-a', (c) =>
        c.query(`update public.orders set status = 'completed' where id = $1`, [orderId])
      )
    );

    await shouldFail('不能替别人下单（owner_id 对不上）', 'row-level security', () =>
      user('user-c', (c) =>
        c.query(`insert into public.orders (space_id, owner_id, items) values ($1, 'user-a', '[]'::jsonb)`, [
          spaceId,
        ])
      )
    );

    await shouldFail('订单归属不可改写（触发器）', '归属不可修改', () =>
      root((c) => c.query(`update public.orders set space_id = space_id + 1 where id = $1`, [orderId]))
    );

    await shouldFail('不支持的订单操作被拒', '不支持', () => act('user-a', orderId, 'teleport'));

    await shouldFail('非成员操作别人的订单被拒', '订单不存在', () => act('user-c', orderId, 'complete'));

    await shouldFail('完成留言超 200 字被拒', '200', () => act('user-a', orderId, 'complete', 'x'.repeat(201)));

    // ---------- 9. 邀请码
    log('\n' + C.bold('9. 邀请码'));

    await shouldFail('B（非创建人）刷新邀请码被拒', '只有空间创建人', () =>
      user('user-b', (c) => c.query(`select public.refresh_invite_code($1)`, [spaceId]))
    );

    await shouldFail('满员后不能再刷新邀请码', '已经入席', () =>
      user('user-a', (c) => c.query(`select public.refresh_invite_code($1)`, [spaceId]))
    );

    await ok('清掉第二位成员后，创建人可刷新邀请码', async () => {
      // 模拟"对方退出"：客户端没有这个入口，直接造场景
      await execWith(`delete from public.space_members where space_id = $1 and role = 'partner'`, [
        spaceId,
      ]);
      const row = await user('user-a', async (cl) => {
        const { rows } = await cl.query(`select row_to_json(public.refresh_invite_code($1)) as s`, [spaceId]);
        return rows[0].s;
      });
      if (row.invite_code === inviteCode) throw new Error('邀请码没变');
      inviteCode = row.invite_code;
    });

    await ok('刷新后有效期重置为 48 小时', async () => {
      const { rows } = await execWith(
        `select invite_expires_at > now() + interval '47 hours' as fresh from public.spaces where id = $1`,
        [spaceId]
      );
      if (!rows[0].fresh) throw new Error('过期时间没刷新');
    });

    await execWith(`update public.spaces set invite_expires_at = now() - interval '1 minute' where id = $1`, [
      spaceId,
    ]);

    await shouldFail('过期邀请码加入被拒', '无效或已过期', () =>
      user('user-d', (cl) => cl.query(`select public.join_couple_space($1, '丁')`, [inviteCode]))
    );

    // ---------- 汇总
    log('\n' + C.bold('结果'));
    if (failures.length === 0) {
      log(C.green(`  ${passed} 项全部通过`));
      log(C.dim('  schema.sql 可以直接用于新环境。\n'));
    } else {
      log(C.red(`  ${passed} 通过，${failures.length} 失败\n`));
      for (const f of failures) {
        log(C.red(`  · ${f.name}`));
        log(C.dim(`    ${(f.error.stack || f.error.message).split('\n').slice(0, 3).join('\n    ')}`));
      }
      log('');
    }
  } finally {
    if (keep) {
      log(C.dim(`数据目录保留在 ${pg.dataDir}（端口 ${pg.connInfo.port}），记得手动停掉`));
    } else {
      await pg.stop();
    }
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((err) => {
  log(C.red('\n自检脚本自身出错：'));
  log(err.stack || String(err));
  process.exit(1);
});
