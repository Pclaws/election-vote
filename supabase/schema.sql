-- ============================================================================
-- Election Vote - database schema (Supabase / Postgres)
-- Run once in a new Supabase project (SQL Editor), then set the setup key:
--   update app_private.setup_state
--      set key_hash = extensions.crypt('YOUR-LONG-SETUP-KEY', extensions.gen_salt('bf'))
--    where id = 1;
-- Design: tables are closed to the public (RLS on, no policies). The app only
-- talks to the database through the functions below (RPC). Ballots never hold
-- a voter id, a timestamp or an insertion-order hint.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;
create schema if not exists app_private;

-- ---------------------------------------------------------------- tables ----
create table if not exists public.elections (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  config jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','open','closed')),
  opens_at timestamptz,
  closes_at timestamptz,
  extended boolean not null default false,
  results_released boolean not null default false,
  key_a_hash text not null,
  key_b_hash text not null,
  extra_key_hashes text[] not null default '{}',   -- optional admins C, D, E (max 5 admins in total)
  adm_fail int not null default 0,
  adm_locked_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.voters (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references public.elections(id) on delete cascade,
  num int not null,
  name text not null,
  phone text not null default '',
  active boolean not null default true,
  token_hash text unique,
  pin_hash text,
  fails int not null default 0,
  locked boolean not null default false,
  voted boolean not null default false,
  sent boolean not null default false
);
create index if not exists voters_election_idx on public.voters(election_id);

create table if not exists public.ballots (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references public.elections(id) on delete cascade,
  choices jsonb not null,
  receipt text not null,
  unique (election_id, receipt)
);

create table if not exists public.audit_log (
  id bigserial primary key,
  election_id uuid references public.elections(id) on delete cascade,
  at timestamptz not null default now(),
  actor text,
  action text not null,
  detail jsonb
);

create table if not exists app_private.setup_state (
  id int primary key default 1 check (id = 1),
  key_hash text,
  fail int not null default 0,
  locked_until timestamptz
);
insert into app_private.setup_state(id) values (1) on conflict do nothing;

alter table public.elections enable row level security;
alter table public.voters    enable row level security;
alter table public.ballots   enable row level security;
alter table public.audit_log enable row level security;
revoke all on public.elections, public.voters, public.ballots, public.audit_log from anon, authenticated;
revoke all on all tables in schema app_private from public, anon, authenticated;
revoke all on schema app_private from public, anon, authenticated;

-- --------------------------------------------------------------- helpers ----
create or replace function app_private.h(p text) returns text
language sql immutable as $$ select encode(extensions.digest(p, 'sha256'), 'hex') $$;

create or replace function app_private.eff_status(e public.elections) returns text
language sql stable as $$
  select case
    when e.status = 'draft' then 'draft'
    when e.status = 'closed' then 'closed'
    when e.closes_at is not null and now() >= e.closes_at then 'closed'
    when e.opens_at is not null and now() < e.opens_at then 'scheduled'
    else 'open' end $$;

create or replace function app_private.log(p_id uuid, p_actor text, p_action text, p_detail jsonb default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log(election_id, actor, action, detail) values (p_id, p_actor, p_action, p_detail) $$;

create or replace function app_private.slot_of(e public.elections, k text) returns text
language sql stable as $$
  select case
    when k is null or k = '' then null
    when e.key_a_hash = extensions.crypt(k, e.key_a_hash) then 'A'
    when e.key_b_hash = extensions.crypt(k, e.key_b_hash) then 'B'
    else (select chr(66 + x.i::int) from unnest(e.extra_key_hashes) with ordinality as x(h, i)
          where x.h = extensions.crypt(k, x.h) limit 1) end $$;

create or replace function app_private.fail(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.elections set
    adm_fail = case when adm_fail + 1 >= 10 then 0 else adm_fail + 1 end,
    adm_locked_until = case when adm_fail + 1 >= 10 then now() + interval '15 minutes' else adm_locked_until end
  where id = p_id $$;

-- one admin key -> 'A' | 'B' | 'bad_key' | 'locked' | 'not_found'
create or replace function app_private.auth1(p_id uuid, p_key text) returns text
language plpgsql security definer set search_path = public as $$
declare e public.elections; s text;
begin
  select * into e from public.elections where id = p_id;
  if not found then return 'not_found'; end if;
  if e.adm_locked_until is not null and e.adm_locked_until > now() then return 'locked'; end if;
  s := app_private.slot_of(e, p_key);
  if s is null then perform app_private.fail(p_id); return 'bad_key'; end if;
  if e.adm_fail <> 0 or e.adm_locked_until is not null then
    update public.elections set adm_fail = 0, adm_locked_until = null where id = p_id;
  end if;
  return s;
end $$;

-- both admin keys (two different admins) -> 'ok' | 'bad_key' | 'same_admin' | 'locked' | 'not_found'
create or replace function app_private.auth2(p_id uuid, k1 text, k2 text) returns text
language plpgsql security definer set search_path = public as $$
declare e public.elections; s1 text; s2 text;
begin
  select * into e from public.elections where id = p_id;
  if not found then return 'not_found'; end if;
  if e.adm_locked_until is not null and e.adm_locked_until > now() then return 'locked'; end if;
  s1 := app_private.slot_of(e, k1);
  s2 := app_private.slot_of(e, k2);
  if s1 is null or s2 is null then perform app_private.fail(p_id); return 'bad_key'; end if;
  if s1 = s2 then return 'same_admin'; end if;
  if e.adm_fail <> 0 or e.adm_locked_until is not null then
    update public.elections set adm_fail = 0, adm_locked_until = null where id = p_id;
  end if;
  return 'ok';
end $$;

create or replace function app_private.setup_ok(p text) returns boolean
language plpgsql security definer set search_path = public as $$
declare s app_private.setup_state;
begin
  select * into s from app_private.setup_state where id = 1;
  if s.key_hash is null then return false; end if;
  if s.locked_until is not null and s.locked_until > now() then return false; end if;
  if p is not null and p <> '' and s.key_hash = extensions.crypt(p, s.key_hash) then
    update app_private.setup_state set fail = 0, locked_until = null where id = 1;
    return true;
  end if;
  update app_private.setup_state set
    fail = case when fail + 1 >= 10 then 0 else fail + 1 end,
    locked_until = case when fail + 1 >= 10 then now() + interval '15 minutes' else locked_until end
  where id = 1;
  return false;
end $$;

create or replace function app_private.cfg_error(c jsonb) returns text
language plpgsql immutable as $$
declare p jsonb; c2 jsonb; ids text[] := '{}'; cids text[];
begin
  if jsonb_typeof(c->'positions') is distinct from 'array' or jsonb_array_length(c->'positions') = 0 then
    return 'no_positions';
  end if;
  for p in select value from jsonb_array_elements(c->'positions') loop
    if coalesce(p->>'id','') = '' or coalesce(p->>'name','') = '' then return 'bad_position'; end if;
    if (p->>'id') = any(ids) then return 'dup_position'; end if;
    ids := ids || (p->>'id');
    if coalesce(p->>'type','') not in ('candidates','yesno') then return 'bad_type'; end if;
    if jsonb_typeof(p->'candidates') is distinct from 'array' or jsonb_array_length(p->'candidates') = 0 then
      return 'no_candidates';
    end if;
    if p->>'type' = 'yesno' and jsonb_array_length(p->'candidates') <> 1 then return 'yesno_one_candidate'; end if;
    cids := '{}';
    for c2 in select value from jsonb_array_elements(p->'candidates') loop
      if coalesce(c2->>'id','') = '' or coalesce(c2->>'name','') = '' or (c2->>'id') in ('YES','NO','BLANK') then
        return 'bad_candidate';
      end if;
      if (c2->>'id') = any(cids) then return 'dup_candidate'; end if;
      cids := cids || (c2->>'id');
    end loop;
  end loop;
  return null;
end $$;

-- raw counts + shuffled receipts (receipts are sorted by their random value,
-- so the order tells nothing about when someone voted)
create or replace function app_private.tally(p_id uuid) returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'counts', coalesce((
      select jsonb_agg(jsonb_build_object('pos', pos, 'val', val, 'n', n) order by pos, val)
      from (select j.key as pos, j.value #>> '{}' as val, count(*) as n
              from public.ballots b, jsonb_each(b.choices) j
             where b.election_id = p_id group by 1, 2) t), '[]'::jsonb),
    'ballots', (select count(*) from public.ballots where election_id = p_id),
    'receipts', coalesce((select jsonb_agg(receipt order by receipt) from public.ballots where election_id = p_id), '[]'::jsonb),
    'active', (select count(*) from public.voters where election_id = p_id and active),
    'voted', (select count(*) from public.voters where election_id = p_id and voted)
  ) $$;

-- ----------------------------------------------------------- admin (setup) --
create or replace function public.admin_list(p_setup text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not app_private.setup_ok(p_setup) then return jsonb_build_object('error','bad_setup_key'); end if;
  return jsonb_build_object('ok', true, 'elections', coalesce((
    select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'status', app_private.eff_status(e),
             'created_at', e.created_at,
             'voters', (select count(*) from public.voters v where v.election_id = e.id and v.active))
           order by e.created_at desc)
    from public.elections e), '[]'::jsonb));
end $$;

create or replace function public.admin_create(p_setup text, p_title text, p_config jsonb, p_voters jsonb, p_key_a text, p_key_b text, p_extra text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare new_id uuid; rec jsonb; i int := 0; allk text[]; extra_h text[];
begin
  if not app_private.setup_ok(p_setup) then return jsonb_build_object('error','bad_setup_key'); end if;
  if coalesce(trim(p_title),'') = '' then return jsonb_build_object('error','title'); end if;
  p_extra := coalesce(p_extra, '{}');
  allk := array[coalesce(p_key_a,''), coalesce(p_key_b,'')] || p_extra;
  if cardinality(p_extra) > 3 or (select count(*) from unnest(allk) k where length(k) < 8) > 0
     or (select count(distinct k) from unnest(allk) k) <> cardinality(allk) then
    return jsonb_build_object('error','bad_keys');
  end if;
  select coalesce(array_agg(extensions.crypt(k, extensions.gen_salt('bf'))), '{}') into extra_h from unnest(p_extra) k;
  if jsonb_typeof(p_voters) = 'array' and jsonb_array_length(p_voters) > 5000 then
    return jsonb_build_object('error','too_many_voters');
  end if;
  insert into public.elections(title, config, key_a_hash, key_b_hash, extra_key_hashes)
  values (trim(p_title), coalesce(p_config, '{}'::jsonb),
          extensions.crypt(p_key_a, extensions.gen_salt('bf')),
          extensions.crypt(p_key_b, extensions.gen_salt('bf')), extra_h)
  returning id into new_id;
  if jsonb_typeof(p_voters) = 'array' then
    for rec in select value from jsonb_array_elements(p_voters) loop
      if coalesce(trim(rec->>'name'),'') <> '' then
        i := i + 1;
        insert into public.voters(election_id, num, name, phone)
        values (new_id, i, trim(rec->>'name'), coalesce(trim(rec->>'phone'), ''));
      end if;
    end loop;
  end if;
  perform app_private.log(new_id, 'setup', 'create', jsonb_build_object('voters', i));
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

create or replace function public.admin_change_setup_key(p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not app_private.setup_ok(p_old) then return jsonb_build_object('error','bad_setup_key'); end if;
  if length(coalesce(p_new,'')) < 12 then return jsonb_build_object('error','short_key'); end if;
  update app_private.setup_state set key_hash = extensions.crypt(p_new, extensions.gen_salt('bf')) where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------ admin (one key) -----
create or replace function public.admin_get(p_id uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections; s text;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  select * into e from public.elections where id = p_id;
  return jsonb_build_object('ok', true, 'slot', s,
    'election', jsonb_build_object('id', e.id, 'title', e.title, 'config', e.config,
        'status', app_private.eff_status(e), 'db_status', e.status, 'opens_at', e.opens_at,
        'closes_at', e.closes_at, 'extended', e.extended, 'released', e.results_released),
    'voters', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'num', v.num, 'name', v.name,
        'phone', v.phone, 'active', v.active, 'has_code', v.token_hash is not null, 'sent', v.sent,
        'voted', v.voted, 'locked', v.locked) order by v.num)
        from public.voters v where v.election_id = p_id), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'actor', a.actor, 'action', a.action, 'detail', a.detail) order by a.at desc)
        from (select * from public.audit_log where election_id = p_id order by at desc limit 100) a), '[]'::jsonb));
end $$;

create or replace function public.admin_save_config(p_id uuid, p_key text, p_title text, p_config jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections; s text;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  select * into e from public.elections where id = p_id;
  if e.status <> 'draft' then return jsonb_build_object('error','not_draft'); end if;
  if coalesce(trim(p_title),'') = '' then return jsonb_build_object('error','title'); end if;
  update public.elections set title = trim(p_title), config = coalesce(p_config, '{}'::jsonb) where id = p_id;
  perform app_private.log(p_id, s, 'save_config');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_voters(p_id uuid, p_key text, p_voters jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections; s text; rec jsonb; i int := 0;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  select * into e from public.elections where id = p_id;
  if e.status <> 'draft' then return jsonb_build_object('error','not_draft'); end if;
  if jsonb_typeof(p_voters) <> 'array' or jsonb_array_length(p_voters) > 5000 then
    return jsonb_build_object('error','bad_voters');
  end if;
  delete from public.voters where election_id = p_id;
  for rec in select value from jsonb_array_elements(p_voters) loop
    if coalesce(trim(rec->>'name'),'') <> '' then
      i := i + 1;
      insert into public.voters(election_id, num, name, phone)
      values (p_id, i, trim(rec->>'name'), coalesce(trim(rec->>'phone'), ''));
    end if;
  end loop;
  perform app_private.log(p_id, s, 'set_voters', jsonb_build_object('count', i));
  return jsonb_build_object('ok', true, 'count', i);
end $$;

create or replace function public.admin_update_phone(p_id uuid, p_key text, p_voter_id uuid, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  update public.voters set phone = coalesce(trim(p_phone), '') where id = p_voter_id and election_id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- codes: the page generates a random link token + 4-digit PIN per voter; only hashes are stored
create or replace function public.admin_set_codes(p_id uuid, p_key text, p_codes jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections; s text; rec jsonb; v public.voters; n int := 0;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  select * into e from public.elections where id = p_id;
  if jsonb_typeof(p_codes) <> 'array' then return jsonb_build_object('error','bad_codes'); end if;
  for rec in select value from jsonb_array_elements(p_codes) loop
    if coalesce(rec->>'token','') !~ '^[A-Za-z0-9_-]{20,64}$' or coalesce(rec->>'pin','') !~ '^[0-9]{4}$' then
      return jsonb_build_object('error','bad_codes');
    end if;
    select * into v from public.voters where id = (rec->>'id')::uuid and election_id = p_id and active;
    if found and not v.voted and (e.status = 'draft' or v.token_hash is null) then
      update public.voters set token_hash = app_private.h(rec->>'token'),
             pin_hash = app_private.h((rec->>'token') || ':' || (rec->>'pin')),
             fails = 0, locked = false, sent = false
       where id = v.id;
      n := n + 1;
    end if;
  end loop;
  perform app_private.log(p_id, s, 'set_codes', jsonb_build_object('count', n));
  return jsonb_build_object('ok', true, 'count', n);
end $$;

create or replace function public.admin_mark_sent(p_id uuid, p_key text, p_ids uuid[], p_sent boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  update public.voters set sent = coalesce(p_sent, true) where election_id = p_id and id = any(p_ids);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_open(p_id uuid, p_key text, p_opens timestamptz, p_closes timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections; s text; err text;
begin
  s := app_private.auth1(p_id, p_key);
  if s not in ('A','B','C','D','E') then return jsonb_build_object('error', s); end if;
  select * into e from public.elections where id = p_id;
  if e.status <> 'draft' then return jsonb_build_object('error','not_draft'); end if;
  err := app_private.cfg_error(e.config);
  if err is not null then return jsonb_build_object('error','config', 'detail', err); end if;
  if not exists (select 1 from public.voters where election_id = p_id and active) then
    return jsonb_build_object('error','no_voters');
  end if;
  if exists (select 1 from public.voters where election_id = p_id and active and token_hash is null) then
    return jsonb_build_object('error','missing_codes');
  end if;
  if p_closes is null or p_closes <= now() or (p_opens is not null and p_closes <= p_opens) then
    return jsonb_build_object('error','bad_dates');
  end if;
  update public.elections set status = 'open', opens_at = coalesce(p_opens, now()), closes_at = p_closes where id = p_id;
  perform app_private.log(p_id, s, 'open', jsonb_build_object('closes_at', p_closes));
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------- admin (two different keys)
create or replace function public.admin_reissue(p_id uuid, k1 text, k2 text, p_voter_id uuid, p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; v public.voters;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  if coalesce(p_token,'') !~ '^[A-Za-z0-9_-]{20,64}$' or coalesce(p_pin,'') !~ '^[0-9]{4}$' then
    return jsonb_build_object('error','bad_codes');
  end if;
  select * into v from public.voters where id = p_voter_id and election_id = p_id and active;
  if not found then return jsonb_build_object('error','no_voter'); end if;
  if v.voted then return jsonb_build_object('error','already_voted'); end if;
  update public.voters set token_hash = app_private.h(p_token), pin_hash = app_private.h(p_token || ':' || p_pin),
         fails = 0, locked = false, sent = false where id = v.id;
  perform app_private.log(p_id, 'A+B', 'reissue', jsonb_build_object('num', v.num, 'name', v.name));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_voter_change(p_id uuid, k1 text, k2 text, p_action text, p_voter jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; v public.voters; n int;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  if p_action = 'add' then
    if coalesce(trim(p_voter->>'name'),'') = '' then return jsonb_build_object('error','name'); end if;
    select coalesce(max(num),0) + 1 into n from public.voters where election_id = p_id;
    insert into public.voters(election_id, num, name, phone)
    values (p_id, n, trim(p_voter->>'name'), coalesce(trim(p_voter->>'phone'), ''));
    perform app_private.log(p_id, 'A+B', 'voter_add', jsonb_build_object('num', n, 'name', trim(p_voter->>'name')));
    return jsonb_build_object('ok', true);
  elsif p_action = 'deactivate' then
    select * into v from public.voters where id = (p_voter->>'id')::uuid and election_id = p_id;
    if not found then return jsonb_build_object('error','no_voter'); end if;
    if v.voted then return jsonb_build_object('error','already_voted'); end if;
    update public.voters set active = false, token_hash = null, pin_hash = null where id = v.id;
    perform app_private.log(p_id, 'A+B', 'voter_deactivate', jsonb_build_object('num', v.num, 'name', v.name));
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('error','bad_action');
end $$;

create or replace function public.admin_extend(p_id uuid, k1 text, k2 text, p_closes timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; e public.elections;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  select * into e from public.elections where id = p_id;
  if e.status = 'draft' then return jsonb_build_object('error','not_open'); end if;
  if e.status = 'closed' then return jsonb_build_object('error','manually_closed'); end if;
  if e.results_released then return jsonb_build_object('error','released'); end if;
  if p_closes is null or p_closes <= now() then return jsonb_build_object('error','bad_dates'); end if;
  update public.elections set closes_at = p_closes, extended = true where id = p_id;
  perform app_private.log(p_id, 'A+B', 'extend', jsonb_build_object('closes_at', p_closes));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_close(p_id uuid, k1 text, k2 text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; e public.elections;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  select * into e from public.elections where id = p_id;
  if e.status <> 'open' then return jsonb_build_object('error','not_open'); end if;
  update public.elections set status = 'closed', closes_at = least(coalesce(closes_at, now()), now()) where id = p_id;
  perform app_private.log(p_id, 'A+B', 'close');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_results(p_id uuid, k1 text, k2 text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; e public.elections;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  select * into e from public.elections where id = p_id;
  if app_private.eff_status(e) <> 'closed' then return jsonb_build_object('error','not_closed'); end if;
  perform app_private.log(p_id, 'A+B', 'view_results');
  return jsonb_build_object('ok', true, 'title', e.title, 'config', e.config, 'extended', e.extended,
                            'released', e.results_released) || app_private.tally(p_id);
end $$;

create or replace function public.admin_release(p_id uuid, k1 text, k2 text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; e public.elections;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  select * into e from public.elections where id = p_id;
  if app_private.eff_status(e) <> 'closed' then return jsonb_build_object('error','not_closed'); end if;
  update public.elections set results_released = true where id = p_id;
  perform app_private.log(p_id, 'A+B', 'release_results');
  return jsonb_build_object('ok', true);
end $$;

-- copy the active voters (no codes) and the same admin keys into a new draft:
-- used for a runoff after a tie, or to reuse the voter list for a future election
create or replace function public.admin_clone(p_id uuid, k1 text, k2 text, p_title text, p_config jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text; e public.elections; new_id uuid;
begin
  a := app_private.auth2(p_id, k1, k2);
  if a <> 'ok' then return jsonb_build_object('error', a); end if;
  if coalesce(trim(p_title),'') = '' then return jsonb_build_object('error','title'); end if;
  select * into e from public.elections where id = p_id;
  insert into public.elections(title, config, key_a_hash, key_b_hash, extra_key_hashes)
  values (trim(p_title), coalesce(p_config, '{}'::jsonb), e.key_a_hash, e.key_b_hash, e.extra_key_hashes)
  returning id into new_id;
  insert into public.voters(election_id, num, name, phone)
  select new_id, row_number() over (order by num), name, phone from public.voters where election_id = p_id and active;
  perform app_private.log(p_id, 'A+B', 'clone', jsonb_build_object('new_id', new_id));
  perform app_private.log(new_id, 'A+B', 'created_from', jsonb_build_object('source', p_id));
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

-- --------------------------------------------------------------- public -----
create or replace function public.public_results(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections;
begin
  select * into e from public.elections where id = p_id;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if not e.results_released or app_private.eff_status(e) <> 'closed' then
    return jsonb_build_object('error','not_released', 'title', e.title);
  end if;
  return jsonb_build_object('ok', true, 'title', e.title, 'config', e.config, 'extended', e.extended) || app_private.tally(p_id);
end $$;

create or replace function public.voter_open(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.voters; e public.elections; st text;
begin
  select * into v from public.voters
   where token_hash = app_private.h(coalesce(p_token,'')) and active for update;
  if not found then return jsonb_build_object('error','invalid'); end if;
  if v.locked then return jsonb_build_object('error','locked'); end if;
  if v.pin_hash is distinct from app_private.h(p_token || ':' || coalesce(p_pin,'')) then
    update public.voters set fails = fails + 1, locked = (fails + 1 >= 5) where id = v.id;
    return jsonb_build_object('error','bad_pin', 'left', greatest(0, 4 - v.fails));
  end if;
  if v.fails <> 0 then update public.voters set fails = 0 where id = v.id; end if;
  select * into e from public.elections where id = v.election_id;
  st := app_private.eff_status(e);
  if st <> 'open' then
    return jsonb_build_object('error', case when st = 'closed' then 'closed' else 'not_open' end,
                              'opens_at', e.opens_at, 'election_id', e.id, 'released', e.results_released);
  end if;
  return jsonb_build_object('ok', true, 'name', v.name, 'voted', v.voted, 'title', e.title,
                            'closes_at', e.closes_at, 'positions', e.config->'positions');
end $$;

create or replace function public.voter_cast(p_token text, p_pin text, p_choices jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.voters; e public.elections; st text; pos jsonb; val text; norm jsonb := '{}'::jsonb; r text; i int;
begin
  select * into v from public.voters
   where token_hash = app_private.h(coalesce(p_token,'')) and active for update;
  if not found then return jsonb_build_object('error','invalid'); end if;
  if v.locked then return jsonb_build_object('error','locked'); end if;
  if v.pin_hash is distinct from app_private.h(p_token || ':' || coalesce(p_pin,'')) then
    update public.voters set fails = fails + 1, locked = (fails + 1 >= 5) where id = v.id;
    return jsonb_build_object('error','bad_pin', 'left', greatest(0, 4 - v.fails));
  end if;
  if v.voted then return jsonb_build_object('error','already_voted'); end if;
  select * into e from public.elections where id = v.election_id;
  st := app_private.eff_status(e);
  if st <> 'open' then return jsonb_build_object('error', case when st = 'closed' then 'closed' else 'not_open' end); end if;
  for pos in select value from jsonb_array_elements(e.config->'positions') loop
    val := p_choices ->> (pos->>'id');
    if val is null then return jsonb_build_object('error','incomplete'); end if;
    if val <> 'BLANK' then
      if pos->>'type' = 'yesno' then
        if val not in ('YES','NO') then return jsonb_build_object('error','bad_choice'); end if;
      elsif not exists (select 1 from jsonb_array_elements(pos->'candidates') c where c.value->>'id' = val) then
        return jsonb_build_object('error','bad_choice');
      end if;
    end if;
    norm := norm || jsonb_build_object(pos->>'id', val);
  end loop;
  update public.voters set voted = true where id = v.id;
  for i in 1..5 loop
    r := upper(encode(extensions.gen_random_bytes(4), 'hex'));
    r := substr(r,1,4) || '-' || substr(r,5,4);
    begin
      insert into public.ballots(election_id, choices, receipt) values (e.id, norm, r);
      exit;
    exception when unique_violation then r := null;
    end;
  end loop;
  if r is null then raise exception 'receipt generation failed'; end if;
  return jsonb_build_object('ok', true, 'receipt', r);
end $$;

-- ---- Delete an election / reset forgotten admin keys (both need the setup key) ----
create or replace function public.admin_delete(p_setup text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.elections;
begin
  if not app_private.setup_ok(p_setup) then return jsonb_build_object('error','bad_setup_key'); end if;
  select * into e from public.elections where id = p_id;
  if not found then return jsonb_build_object('error','not_found'); end if;
  if app_private.eff_status(e) = 'open' then return jsonb_build_object('error','delete_open'); end if;
  delete from public.elections where id = p_id;   -- voters, ballots and journal go with it
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_reset_keys(p_setup text, p_id uuid, p_key_a text, p_key_b text, p_extra text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare allk text[]; extra_h text[];
begin
  if not app_private.setup_ok(p_setup) then return jsonb_build_object('error','bad_setup_key'); end if;
  p_extra := coalesce(p_extra, '{}');
  allk := array[coalesce(p_key_a,''), coalesce(p_key_b,'')] || p_extra;
  if cardinality(p_extra) > 3 or (select count(*) from unnest(allk) k where length(k) < 8) > 0
     or (select count(distinct k) from unnest(allk) k) <> cardinality(allk) then
    return jsonb_build_object('error','bad_keys');
  end if;
  select coalesce(array_agg(extensions.crypt(k, extensions.gen_salt('bf'))), '{}') into extra_h from unnest(p_extra) k;
  update public.elections set
    key_a_hash = extensions.crypt(p_key_a, extensions.gen_salt('bf')),
    key_b_hash = extensions.crypt(p_key_b, extensions.gen_salt('bf')),
    extra_key_hashes = extra_h, adm_fail = 0, adm_locked_until = null
  where id = p_id;
  if not found then return jsonb_build_object('error','not_found'); end if;
  perform app_private.log(p_id, 'setup', 'reset_keys', jsonb_build_object('admins', 2 + cardinality(p_extra)));
  return jsonb_build_object('ok', true);
end $$;

revoke all on all functions in schema app_private from public, anon, authenticated;

-- hardening: fixed search_path on the pure helper functions
alter function app_private.h(text) set search_path = '';
alter function app_private.eff_status(public.elections) set search_path = '';
alter function app_private.slot_of(public.elections, text) set search_path = '';
alter function app_private.cfg_error(jsonb) set search_path = '';

-- Note: the Supabase "security definer function executable by anon" warnings are
-- expected. Those functions ARE the app's API; each one checks a voter token+PIN,
-- an admin key or the setup key before doing anything. The tables themselves are
-- closed to the public.
