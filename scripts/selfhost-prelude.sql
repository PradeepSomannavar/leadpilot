-- selfhost-prelude.sql — compatibility stubs to run the baseline on
-- PLAIN POSTGRES (without Supabase): anon/authenticated/service_role roles,
-- auth/extensions/storage schemas with minimal stubs, and extensions assumed by the dump
-- (uuid-ossp, pgcrypto, vector, citext, pg_trgm).
--
-- WHEN TO USE: only for the self-host "own Postgres" path. With a
-- Supabase project (the recommended README path), NONE of this is needed —
-- Supabase already provides everything natively (with REAL Auth/Storage, not stubs).
-- HONEST LIMIT: auth.users/storage here are STUBS — app login and media uploads
-- require real Supabase; the worker/agent function fully.
--
-- Source: the same prelude as the CI gate (scripts/test-db.sh) — if you edit one,
-- edit the other. The `selfhost-prelude-aplica-o-baseline` invariant applies this
-- file + the baseline to an empty database and fails when they diverge.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end
$$;

create schema if not exists auth;
create schema if not exists extensions;

-- The baseline references extensions.uuid_generate_v4/gen_random_bytes and the
-- public.vector/public.citext types + gin_trgm_ops, but does not create extensions (pg_dump).
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema public;
create extension if not exists citext with schema public;
create extension if not exists pg_trgm with schema public;

-- Storage stubs (the baseline appendix creates buckets + policies in storage.objects).
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now()
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz not null default now()
);

-- auth.users stub (baseline FKs point here).
--
-- `raw_user_meta_data` is the actual GoTrue column name; the baseline reads it
-- (fn_conversation_assign, backfill of conversations.assigned_to_user_name).
-- The `alter` reaches those who applied an earlier version of this prelude.
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table auth.users add column if not exists raw_user_meta_data jsonb not null default '{}'::jsonb;

-- Supabase contract used by support: the session belongs to Auth, never to the product.
create table if not exists auth.sessions (
 id uuid primary key, user_id uuid not null references auth.users(id),
 aal text, not_after timestamptz
);
create table if not exists auth.mfa_factors (
 id uuid primary key, user_id uuid not null references auth.users(id), status text, factor_type text default 'totp'
);
create or replace function auth.jwt() returns jsonb language sql stable as $$
 select coalesce(nullif(current_setting('request.jwt.claim',true),''),nullif(current_setting('request.jwt.claims',true),''))::jsonb;
$$;

-- auth.uid() stub — same body as Supabase (the `nullif` protects the CAST:
-- a GUC already touched in the session is '' rather than NULL).
create or replace function auth.uid() returns uuid
  language sql stable
  as $fn$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
  $fn$;

grant usage on schema auth, extensions, storage to anon, authenticated, service_role;
grant select on auth.users to anon, authenticated, service_role;
