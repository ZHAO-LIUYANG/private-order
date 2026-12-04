-- ============================================================
-- 私藏点单 · 数据库结构
--
-- 目标环境：WorkBuddy 云服务（托管 PostgreSQL），已内置 auth.uid()。
-- 若移植到普通 PostgreSQL，需要自行实现 auth.uid()，例如：
--     create schema if not exists auth;
--     create function auth.uid() returns text
--       language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '') $$;
--
-- 设计要点：
--   1. 所有业务表都带 space_id，靠 RLS 做空间级隔离，前端"藏起来"不算权限。
--   2. 订单状态只能通过 act_on_order() 流转，客户端没有 orders 的 UPDATE 权限。
--   3. spaces / space_members 的写入只发生在 SECURITY DEFINER 函数内部。
-- ============================================================

-- ---------- 表 ----------

create table if not exists public.spaces (
  id                bigint generated always as identity primary key,
  owner_id          text not null default auth.uid(),
  name              text not null check (char_length(name) between 1 and 24),
  invite_code       text not null unique check (char_length(invite_code) = 6),
  invite_expires_at timestamptz not null default (now() + interval '48 hours'),
  created_at        timestamptz not null default now()
);

create table if not exists public.space_members (
  id         bigint generated always as identity primary key,
  space_id   bigint not null references public.spaces(id) on delete cascade,
  owner_id   text not null default auth.uid(),
  nickname   text not null check (char_length(nickname) between 1 and 12),
  role       text not null default 'partner' check (role in ('host', 'partner')),
  created_at timestamptz not null default now(),
  unique (space_id, owner_id)
);

create table if not exists public.menu_items (
  id           bigint generated always as identity primary key,
  space_id     bigint not null references public.spaces(id) on delete cascade,
  owner_id     text not null default auth.uid(),
  owner_name   text,
  title        text not null check (char_length(title) between 1 and 40),
  category     text not null default '心愿' check (char_length(category) between 1 and 12),
  description  text check (description is null or char_length(description) <= 200),
  icon         text not null default 'spark'
                 check (icon in ('bowl', 'cup', 'spark', 'home', 'gift', 'heart')),
  duration     text check (duration is null or char_length(duration) <= 20),
  note_url     text check (
                 note_url is null
                 or (char_length(note_url) between 8 and 600 and note_url like 'https://%')
               ),
  is_available boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.orders (
  id              bigint generated always as identity primary key,
  space_id        bigint not null references public.spaces(id) on delete cascade,
  owner_id        text not null default auth.uid(),
  owner_name      text,
  items           jsonb not null check (jsonb_typeof(items) = 'array'),
  schedule_date   date not null default current_date,
  time_slot       text not null default '今晚'
                    check (time_slot in ('今早', '今午', '今晚', '明早', '明午', '明晚', '随时')),
  note            text check (note is null or char_length(note) <= 200),
  status          text not null default 'pending'
                    check (status in ('pending', 'accepted', 'preparing',
                                      'completed', 'declined', 'cancelled')),
  response_note   text check (response_note is null or char_length(response_note) <= 200),
  rating          integer check (rating is null or rating between 1 and 5),
  completion_note text check (completion_note is null or char_length(completion_note) <= 200),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz
);

-- ---------- 索引 ----------

create index if not exists space_members_owner_idx on public.space_members (owner_id);
create index if not exists menu_items_space_idx   on public.menu_items (space_id, created_at desc);
create index if not exists orders_space_idx       on public.orders (space_id, created_at desc);

-- ---------- 函数 ----------

-- 判断当前用户是否属于某个空间。所有 RLS 策略都依赖它。
create or replace function public.is_space_member(target_space_id bigint)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1 from space_members
    where space_id = target_space_id and owner_id = auth.uid()
  )
$$;

-- 创建双人空间，并把创建人写成 host。
create or replace function public.create_couple_space(space_name text, member_nickname text)
returns bigint
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  new_id bigint;
  new_code text;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  if char_length(trim(space_name)) not between 1 and 24
     or char_length(trim(member_nickname)) not between 1 and 12 then
    raise exception '空间名或昵称长度不合适';
  end if;

  -- 一个账号只能在一个双人空间里
  if exists (select 1 from space_members where owner_id = auth.uid()) then
    raise exception '你已经加入一个双人空间';
  end if;

  loop
    new_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from spaces where invite_code = new_code);
  end loop;

  insert into spaces (name, invite_code) values (trim(space_name), new_code)
  returning id into new_id;

  insert into space_members (space_id, nickname, role)
  values (new_id, trim(member_nickname), 'host');

  return new_id;
end
$$;

-- 用邀请码加入。48 小时后失效，一个空间最多两人。
create or replace function public.join_couple_space(invite text, member_nickname text)
returns bigint
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  target_id bigint;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  if char_length(trim(member_nickname)) not between 1 and 12 then
    raise exception '昵称需为 1 到 12 个字';
  end if;

  select id into target_id
  from spaces
  where invite_code = upper(trim(invite)) and invite_expires_at > now()
  for update;

  if target_id is null then raise exception '邀请码无效或已过期'; end if;

  if exists (select 1 from space_members
             where space_id = target_id and owner_id = auth.uid()) then
    return target_id;
  end if;

  if exists (select 1 from space_members where owner_id = auth.uid()) then
    raise exception '你已经加入另一个空间';
  end if;

  if (select count(*) from space_members where space_id = target_id) >= 2 then
    raise exception '这个空间已经有两个人了';
  end if;

  insert into space_members (space_id, nickname, role)
  values (target_id, trim(member_nickname), 'partner');

  return target_id;
end
$$;

-- 邀请码过期后重新生成。只有空间创建人可以调用。
create or replace function public.refresh_invite_code(target_space_id bigint)
returns spaces
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  target spaces;
  new_code text;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;

  select * into target from spaces
  where id = target_space_id and owner_id = auth.uid()
  for update;

  if not found then raise exception '只有空间创建人可以更新邀请码'; end if;
  if (select count(*) from space_members where space_id = target.id) >= 2 then
    raise exception '两个人已经入席，无需更新邀请码';
  end if;

  loop
    new_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from spaces where invite_code = new_code);
  end loop;

  update spaces
  set invite_code = new_code, invite_expires_at = now() + interval '48 hours'
  where id = target.id
  returning * into target;

  return target;
end
$$;

-- 订单唯一的状态入口。
-- 注意 #variable_conflict：参数名 note 与 orders.note 同名，
-- 不加这一行会在 UPDATE 时报 "column reference note is ambiguous"。
create or replace function public.act_on_order(
  target_order_id bigint,
  operation text,
  note text default null,
  stars integer default null
)
returns orders
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
#variable_conflict use_variable
declare
  target orders;
  is_owner boolean;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  if note is not null and char_length(note) > 200 then
    raise exception '留言不能超过 200 字';
  end if;

  select * into target from public.orders
  where id = target_order_id and is_space_member(space_id)
  for update;

  if not found then raise exception '订单不存在或你已退出这个空间'; end if;

  is_owner := target.owner_id = auth.uid();

  case operation
    when 'accept' then
      if is_owner or target.status <> 'pending' then
        raise exception '当前订单不能接单';
      end if;
      update public.orders set status = 'accepted'
      where id = target.id returning * into target;

    when 'decline' then
      if is_owner or target.status <> 'pending' then
        raise exception '当前订单不能婉拒';
      end if;
      if nullif(trim(note), '') is null then
        raise exception '婉拒时请留一句话';
      end if;
      update public.orders set status = 'declined', response_note = trim(note)
      where id = target.id returning * into target;

    when 'preparing' then
      if target.status <> 'accepted' then
        raise exception '只有已接单的任务可以开始准备';
      end if;
      update public.orders set status = 'preparing'
      where id = target.id returning * into target;

    when 'complete' then
      if target.status not in ('accepted', 'preparing') then
        raise exception '当前订单不能完成';
      end if;
      update public.orders
      set status = 'completed',
          completion_note = nullif(trim(note), ''),
          completed_at = now()
      where id = target.id returning * into target;

    when 'cancel' then
      if not is_owner or target.status <> 'pending'
         or target.created_at < now() - interval '5 minutes' then
        raise exception '只能在提交后的 5 分钟内撤销待回应订单';
      end if;
      update public.orders set status = 'cancelled'
      where id = target.id returning * into target;

    when 'rate' then
      if not is_owner or target.status <> 'completed' or target.rating is not null then
        raise exception '当前订单不能评分';
      end if;
      if stars is null or stars not between 1 and 5 then
        raise exception '评分需为 1 到 5 星';
      end if;
      update public.orders
      set rating = stars,
          completion_note = coalesce(nullif(trim(note), ''), completion_note)
      where id = target.id returning * into target;

    else
      raise exception '不支持的订单操作';
  end case;

  return target;
end
$function$;

-- 订单归属不可改写，同时维护 updated_at。
create or replace function public.preserve_order_identity()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
begin
  if new.space_id is distinct from old.space_id
     or new.owner_id is distinct from old.owner_id then
    raise exception '订单归属不可修改';
  end if;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists orders_preserve_identity on public.orders;
create trigger orders_preserve_identity
  before update on public.orders
  for each row execute function public.preserve_order_identity();

-- ---------- 行级安全 ----------

alter table public.spaces        enable row level security;
alter table public.space_members enable row level security;
alter table public.menu_items    enable row level security;
alter table public.orders        enable row level security;

drop policy if exists spaces_select_member on public.spaces;
create policy spaces_select_member on public.spaces
  for select to authenticated using (is_space_member(id));

drop policy if exists members_select_space on public.space_members;
create policy members_select_space on public.space_members
  for select to authenticated using (is_space_member(space_id));

drop policy if exists menu_select_space on public.menu_items;
create policy menu_select_space on public.menu_items
  for select to authenticated using (is_space_member(space_id));

drop policy if exists menu_insert_member on public.menu_items;
create policy menu_insert_member on public.menu_items
  for insert to authenticated
  with check (is_space_member(space_id) and owner_id = auth.uid());

drop policy if exists menu_update_own on public.menu_items;
create policy menu_update_own on public.menu_items
  for update to authenticated
  using (is_space_member(space_id) and owner_id = auth.uid())
  with check (is_space_member(space_id) and owner_id = auth.uid());

drop policy if exists menu_delete_own on public.menu_items;
create policy menu_delete_own on public.menu_items
  for delete to authenticated
  using (is_space_member(space_id) and owner_id = auth.uid());

drop policy if exists orders_select_space on public.orders;
create policy orders_select_space on public.orders
  for select to authenticated using (is_space_member(space_id));

-- 只允许创建订单；状态变更必须走 act_on_order()
drop policy if exists orders_insert_member on public.orders;
create policy orders_insert_member on public.orders
  for insert to authenticated
  with check (is_space_member(space_id) and owner_id = auth.uid());

-- ---------- 权限 ----------

-- 函数不对公众开放，只给已登录用户
revoke execute on function public.is_space_member(bigint)                             from public;
revoke execute on function public.create_couple_space(text, text)                     from public;
revoke execute on function public.join_couple_space(text, text)                        from public;
revoke execute on function public.refresh_invite_code(bigint)                          from public;
revoke execute on function public.act_on_order(bigint, text, text, integer)            from public;

grant execute on function public.is_space_member(bigint)                     to authenticated;
grant execute on function public.create_couple_space(text, text)             to authenticated;
grant execute on function public.join_couple_space(text, text)               to authenticated;
grant execute on function public.refresh_invite_code(bigint)                 to authenticated;
grant execute on function public.act_on_order(bigint, text, text, integer)   to authenticated;

-- 匿名角色不参与任何读写
revoke all on public.spaces        from anon;
revoke all on public.space_members from anon;
revoke all on public.menu_items    from anon;
revoke all on public.orders        from anon;

-- 表级权限收到最小：spaces / space_members 只读，订单只增不改
revoke insert, update, delete, truncate on public.spaces        from authenticated;
revoke insert, update, delete, truncate on public.space_members from authenticated;
revoke delete, truncate                 on public.orders        from authenticated;

grant select on public.spaces        to authenticated;
grant select on public.space_members to authenticated;
grant select, insert on public.orders to authenticated;
grant select, insert, update, delete on public.menu_items to authenticated;

-- 匿名角色同样不能执行函数（函数内部也会拒绝，这里是双保险）
revoke execute on function public.is_space_member(bigint)                     from anon;
revoke execute on function public.create_couple_space(text, text)             from anon;
revoke execute on function public.join_couple_space(text, text)               from anon;
revoke execute on function public.refresh_invite_code(bigint)                 from anon;
revoke execute on function public.act_on_order(bigint, text, text, integer)   from anon;
