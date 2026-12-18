#!/usr/bin/env bash
# gov-loop G1-02 — baseline install+update gate + RLS isolation invariants.
#
# It goes up an ephemeral Postgres (`pgvector/pgvector`, in the PISO major
# by default — whoever wants another goes through `TEST_DB_IMAGE`, and
# that's how the `invariants` job matrix runs pg15 and pg17), applies
# supabase/baseline.sql in install mode and then in update mode — BOTH passes
# with ON_ERROR_STOP=1, which is what makes the second one a proof of
# idempotence and not just a "terminou" (issue #184) — and runs the vitest suite
# of invariants (tests/invariants/**) connected to the container via `docker
# exec psql`, with the order of the files SHuffled and each file in its own
# database (issue #207). The container is ALWAYS dropped on EXIT (success or failure).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# ⛔ `vitest` MUST EXIST, and the check comes BEFORE the container goes up.
#
# Measured in 2026-09-20: running `bash scripts/test-db.sh <arquivo>` (instead of
# `pnpm test:db <arquivo>`) exits with **exit 127** and a log that looks like success
# — the container goes up, the baseline applies install AND update, the output fills
# with ✓, and the only red line is `vitest: comando não encontrado`, lost in the
# middle. Anyone who looks at the footer doesn't think `Tests N failed` because the
# suite NEVER RUN: the instrument was missing, and its absence looks like "rodou e passou".
#
# It is the same class as "instrumento quebrado devolve zero". `pnpm` puts
# `node_modules/.bin` in the PATH; a straight `bash` is not. The guard
# doesn't fix the path on purpose — it REFUSES, telling you which command to
# use, because guessing the caller's package manager would be another guess.
#
# Before container: refusal costs milliseconds
# instead of an entire rise and teardown cycle.
if ! command -v vitest >/dev/null 2>&1; then
  echo "ERRO: \`vitest\` não está no PATH — a suíte de invariantes não rodaria." >&2
  echo "      Use \`pnpm test:db\` (ele põe node_modules/.bin no PATH)." >&2
  echo "      Você chamou: $0 $*" >&2
  exit 1
fi
BASELINE="$ROOT/supabase/baseline.sql"
# THE DOOR: whoever ASKS chooses; whoever doesn't ask lets Docker choose.
#
# Before, 54329 was fixed, and two sessions running `test:db` at the same time
# collided: the second one died with `Bind for 127.0.0.1:54329 failed: port is
# already allocated` and exit 125, BEFORE applying the baseline — a red color
# that doesn't speak of any schema. The solution was to combine `TEST_DB_PORT`
# by hand between sessions, which is discipline where it should be mechanism.
#
# Looking for a free port and then asking for it would have a race between
# "está livre" and "me dá": two sessions can see the same free port at the
# same time. Publishing to `127.0.0.1::5432` causes the DAEMON to allocate and
# return — there is no window. The effective port is then read with `docker port`.
PORT_PEDIDA="${TEST_DB_PORT:-}"
PUBLICACAO="127.0.0.1::5432"
[ -n "$PORT_PEDIDA" ] && PUBLICACAO="127.0.0.1:${PORT_PEDIDA}:5432"

# The NAME does not say who the container belongs to. When two sessions
# need to clean up "só os seus", the only solution today is to infer by
# published port or name prefix — and that's how a cleanup of containers from
# one session bypassed those from another. The labels make "só os meus" a query:
#   docker ps --filter label=deskcomm.worktree=$PWD
DONO_WORKTREE="$ROOT"
DONO_BRANCH="$(git -C "$ROOT" branch --show-current 2>/dev/null || echo desconhecida)"
CONTAINER="deskcomm-test-db-$$"
# THE MAJOR of the image: whoever ASKS chooses, whoever doesn't ask stays on
# the FLOOR — the same shape as the DOOR above, and for the same reason
# (mechanism, not discipline of the caller). The job matrix `invariants` (ci.yml)
# passes `TEST_DB_IMAGE` to cover pg15 AND pg17; the machine of those who only type
# `pnpm test:db` continues to measure the poorest version that we claim to support.
#
# pg15 and not pg17: the real baseline floor is pg15 (`security_invoker`
# in view, baseline.sql:1215). 17 came from 9 `GRANT … MAINTAIN` that
# `pg_dump` from a Supabase pg17 project issued alone when serializing the
# ACL of append-only tables — no one wrote them, and none of the project's
# code uses the privilege. Testing on the floor is what makes this gate
# cover the poorest installation we claim to support, rather than the richest
# we have on hand. Whoever keeps the PATTERN (pg15 in the default, even with
# the variable in place) is tests/unit/baseline-no-piso-do-postgres.test.ts.
IMAGE="${TEST_DB_IMAGE:-pgvector/pgvector:pg15}"
# The baseline is applied ONCE, on a MOLD database. Each tests/invariants FILE
# receives a new copy of itself — `create database postgres template
# $TEMPLATE`, ~0, 2s measured — made by the setupFile declared in vitest.db.config.ts.
#
# Without this, the 100 files share a single global database and the
# verdict of the mandatory job `invariants` starts to depend on the
# ORDER in which vitest decided to run them (issue #207): measured in
# a8b09280, 3 of 4 seeds of `--sequence.shuffle.files` were red — due
# to a fixture collision between files, not due to a product defect.
# Gate sorting does not prove the multi-tenant isolation it carries.
TEMPLATE="inv_baseline"

[ -f "$BASELINE" ] || { echo "FATAL: $BASELINE não encontrado" >&2; exit 1; }

# THE LIVE TREE DETECTOR — the script distrusting itself.
#
# This suite reads `baseline.sql` at first and runs for up to ~15 minutes. If
# someone (or you, in another window) edits the baseline or an invariant IN THE MIDDLE
# of the run, the end verdict doesn't describe any tree that exists: half of it
# measured the old file. It has already happened — 44 minutes of suite on a baseline
# that was being rewritten, and the divergence only appeared later, comparing mtime to hand.
#
# `find -newer` instead of `stat`: `stat -f %m` (BSD/macOS) and `stat -c
# %Y` (GNU/CI) have incompatible syntaxes, and a detector that fails CI is
# worse than none. ⚠️ WITHOUT `-t`, and with explicit Xs. BSD's `mktemp -t
# <prefixo>` (macOS) accepts templates without `XXXXXX`; GNU (Linux, which
# is the CI runner) refuses with "too few X's in template" and drops the
# job in 22 seconds, before going up at all. Green on my laptop, red on CI
# — and the branch had never been through CI for the divergence to appear.
#
# This form is identical in both: full path, six X,
# without depending on how each `mktemp` interprets `-t`.
CARIMBO="$(mktemp "${TMPDIR:-/tmp}/deskcomm-test-db-carimbo.XXXXXX")"
MEDIDOS=("$BASELINE" "$ROOT/tests/invariants" "$ROOT/scripts/test-db.sh" "$ROOT/vitest.db.config.ts")

arvore_mexeu() {
  find "${MEDIDOS[@]}" -type f -newer "$CARIMBO" 2>/dev/null | head -20
}

cleanup() {
  echo "==> teardown: removendo container $CONTAINER"
  # `-v` REMOVES ANONYMOUS VOLUMES, and without it each round leaked ~68 MB.
  #
  # The `pgvector/pgvector` image — in any of the tags this harness uses,
  # pg15 or pg17 — declares `VOLUME /var/lib/postgresql/data` in the
  # Dockerfile (`docker image inspect … .Config.Volumes`), so every container
  # created without explicit `-v` gets an ANONYMOUS volume. `--rm` of `docker
  # run` would take care of this at normal termination, but this trap arrives
  # first, and `docker rm -f` without `-v` removes the container and LEAVES the volume.
  #
  # Measured, with before/after count: `docker rm -f` → +1 orphan
  # volume; `docker rm -fv` → none. On a development machine where this
  # suite runs dozens of times a day, this added up to **355 orphan
  # volumes and 24 GB** — enough to fill the disk and bring down the
  # Docker daemon, which is how the defect appeared (2026-08-25: `No space
  # left on device` in every write, including that of the harness itself).
  #
  # The symptom doesn't point here: the disk fills up hours
  # later, and the next session to run anything is the one who pays.
  docker rm -fv "$CONTAINER" >/dev/null 2>&1 || true
  rm -f "$CARIMBO"
}
trap cleanup EXIT

echo "==> subindo $IMAGE como $CONTAINER (worktree $DONO_WORKTREE, branch $DONO_BRANCH)"
docker run -d --rm --name "$CONTAINER" \
  -p "$PUBLICACAO" \
  --label "deskcomm.harness=test-db" \
  --label "deskcomm.worktree=$DONO_WORKTREE" \
  --label "deskcomm.branch=$DONO_BRANCH" \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=postgres \
  "$IMAGE" >/dev/null

# The EFFECTIVE port is only known after the daemon allocates it.
#
# ⚠️ And it has to be EXPORTED to vitest: 49 tests/invariants
# files open TCP connection in `process.env.TEST_DB_PORT ??
# 54329`. Today this works by accident — the caller's shell env
# is inherited. With the port chosen here, without the export
# the 49 would hit 54329, which belongs to someone else or no one.
PORT="$(docker port "$CONTAINER" 5432/tcp | head -1 | sed 's/.*://')"
[ -n "$PORT" ] || { echo "FATAL: não consegui ler a porta publicada do container" >&2; exit 1; }
export TEST_DB_PORT="$PORT"
echo "    ✓ publicado em 127.0.0.1:$PORT"

# Wait for the FINAL server (initdb starts a temporary socket-only
# server; testing over TCP 127.0.0.1 avoids false readiness during init).
ready=0
for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" psql -h 127.0.0.1 -U postgres -d postgres -c "select 1" >/dev/null 2>&1; then
    ready=1; break
  fi
  sleep 1
done
[ "$ready" = 1 ] || { echo "FATAL: postgres não ficou pronto em 60s" >&2; exit 1; }

docker exec "$CONTAINER" psql -U postgres -d postgres -q -c "create database $TEMPLATE" >/dev/null

psql_install() {
  docker exec -i "$CONTAINER" psql -U postgres -d "$TEMPLATE" -v ON_ERROR_STOP=1 -q -f - "$@"
}

# Every application of the baseline leaves ONE line at `test_db.aplicacoes_do_baseline`,
# on the mold itself. With this, an invariant PROVES how many applications the database
# it reads has received, instead of relying on the position of the lines in this script.
aplicar_baseline() {
  psql_install < "$BASELINE"
  # Both passes must expose the English schema and preserve restricted RPC grants.
  psql_install <<'SQL'
do $verify$
begin
  perform key, is_secret from public.platform_config limit 0;
  perform public.contact_tags(c) from public.conversations c limit 0;
  if has_function_privilege('anon', 'public.activate_kb_version(uuid,uuid)', 'execute') then
    raise exception 'Anonymous role can activate knowledge base versions';
  end if;
end $verify$;
SQL
  psql_install <<'SQL'
set client_min_messages = warning;
create schema if not exists test_db;
create table if not exists test_db.aplicacoes_do_baseline (aplicada_em timestamptz not null default clock_timestamp());
insert into test_db.aplicacoes_do_baseline default values;
SQL
}

echo "==> prelude: stubs mínimos do Supabase (roles, auth.uid(), extensions)"
# A raw Postgres does not have the Supabase roles/schemas that the baseline
# (pg_dump) assumes. We created the minimum stubs HERE — never edit baseline.sql for this.
psql_install <<'SQL'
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

-- O DEFAULT ACL QUE TODO PROJETO SUPABASE JÁ TEM ANTES DE QUALQUER SQL NOSSO.
--
-- Sem estas 4 linhas o Postgres efêmero NÃO é o banco do produto, e a diferença
-- não é cosmética: ela apaga uma classe inteira de defeito do campo de visão do
-- job `invariants`.
--
-- O `pg_dump` do baseline emite, na linha ~3960, o `ALTER DEFAULT PRIVILEGES ...
-- GRANT ALL ON FUNCTIONS TO anon` — mas ele só o emite PORQUE a entrada já
-- existia no projeto de origem. Num Supabase de verdade (nuvem, que é o que o
-- `hostgator-setup-kit/install.sh` manda o cliente usar, ou a CLI local) essa
-- entrada em `pg_default_acl` é gravada pelo bootstrap do Supabase, ANTES de
-- `install.sh`/`update.sh` rodarem. Consequência: toda função que o baseline cria
-- — inclusive as ~27 do CORPO do dump — nasce com EXECUTE para anon.
--
-- Num Postgres cru, ao contrário, a entrada só passa a existir NA linha 3960 — e
-- as funções do corpo, criadas antes dela, nascem limpas. Medido em 2026-08-08,
-- pg17 descartável, baseline @9249e6f2 aplicado com e sem este bloco:
--
--     sem  -> 0 de 27 SECURITY DEFINER de public executáveis por anon
--     com  -> 6 de 27  (activate_kb_version, fn_decrypt_oauth, fn_encrypt_oauth,
--                       fn_lgpd_cascade_redact_contact, fn_update_budget_consumption,
--                       retrieve_top_k_chunks)
--
-- As mesmas 6, exatamente, que `select ... has_function_privilege('anon', ...)`
-- devolve no `supabase_db_deskcomm-crm` desta máquina hoje. Ou seja: o gate estava
-- verde medindo um universo onde o defeito não pode existir.
--
-- `revoke execute ... from public` no default também é fiel ao produto: no
-- Supabase real o `proacl` das definer de public NÃO tem `=X` (grant a PUBLIC),
-- então lá a exposição vem do grant DIRETO a anon — o caminho que
-- `revoke from public` sozinho não fecha.
alter default privileges for role postgres in schema public grant all on functions to anon;
alter default privileges for role postgres in schema public grant all on functions to authenticated;
alter default privileges for role postgres in schema public grant all on functions to service_role;
alter default privileges for role postgres in schema public revoke execute on functions from public;

-- O MESMO DEFAULT ACL, PARA TABELAS (issue #887).
--
-- O bloco acima cobria só funções, e o gate ficava cego para privilégio das
-- tabelas do CORPO do dump. Num Supabase de verdade toda tabela criada em
-- `public` nasce com privilégio total para anon, authenticated e service_role, e
-- o `GRANT` que o dump enumera depois só ACRESCENTA — não revoga nada. Aqui, sem
-- estas linhas, a tabela do corpo nascia só com o que o dump concede, e um
-- invariante do tipo "o papel X não tem o privilégio Y na tabela Z" sobre ela
-- ficava verde por construção. As tabelas do apêndice nunca tiveram o problema:
-- nascem depois do `ALTER DEFAULT PRIVILEGES … ON TABLES` que o próprio dump grava.
-- Foi assim que o `service_role` seguia apagando e reescrevendo linhas de
-- `api_audit_log` com este gate verde, até a migration 0258.
--
-- Medido em 2026-09-17 no `pg_default_acl` de um Supabase local
-- (supabase/postgres:17.6.1.106):
--
--     postgres | public | TABLES | {postgres=arwdDxtm,anon=arwdDxtm,
--                                   authenticated=arwdDxtm,service_role=arwdDxtm}
--
-- `grant all` reproduz as duas majors: o `m` (MAINTAIN) só existe no pg17.
--
-- `scripts/test-update-with-data.sh` extrai este bloco inteiro, então as linhas
-- abaixo valem para os dois scripts.
alter default privileges for role postgres in schema public grant all on tables to anon;
alter default privileges for role postgres in schema public grant all on tables to authenticated;
alter default privileges for role postgres in schema public grant all on tables to service_role;

-- PERFIL LEGADO DO BOOTSTRAP, TAMBÉM PARA SEQUENCES (Refs #887).
--
-- O harness reproduz o perfil ALL observado nas imagens Supabase legadas, para
-- que um REVOKE do produto seja testado contra uma origem realmente concedida.
-- Isso NÃO obriga tabelas finais a manter ALL nem desfaz o fechamento escolhido
-- pelo provedor (decisão219A). É uma régua do instrumento, não uma migration.
-- Em sequence, ALL concede SELECT, UPDATE e USAGE. nextval aceita USAGE OU
-- UPDATE; currval/lastval aceitam USAGE OU SELECT. Sem a concessão de sequence,
-- o modelo fica mais restritivo que o perfil legado e uma negação pode passar
-- no gate enquanto o papel conseguiria usar a sequence no produto modelado.
--
-- Perfil medido em supabase/postgres:15.19.0.004 (26/10/2026):
-- postgres/public: TABLES arwdDxt, SEQUENCES rwU, FUNCTIONS X nos três papéis.
-- No PG17, ALL de tabela inclui também MAINTAIN. A sonda abaixo registra o
-- conjunto inteiro da major, antes de qualquer SQL do baseline.
alter default privileges for role postgres in schema public grant all on sequences to anon;
alter default privileges for role postgres in schema public grant all on sequences to authenticated;
alter default privileges for role postgres in schema public grant all on sequences to service_role;

create schema if not exists auth;
create schema if not exists extensions;

-- O baseline referencia extensions.uuid_generate_v4/gen_random_bytes e os tipos
-- public.vector/public.citext + gin_trgm_ops, mas não cria as extensões (pg_dump).
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema public;
create extension if not exists citext with schema public;
create extension if not exists pg_trgm with schema public;

-- Stubs de storage (o apêndice do baseline cria buckets + policies em storage.objects).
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

-- Stub de auth.users (FKs do baseline apontam pra cá).
--
-- `raw_user_meta_data` entrou com a migration 0202 (fn_conversation_assign
-- passou a ler `raw_user_meta_data->>'full_name'` dentro da definer) — é o
-- nome real da coluna no GoTrue, não um apelido do stub.
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Contrato Supabase usado pelo suporte: sessão é do Auth, nunca do produto.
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

-- Stub de auth.uid() lendo o claim `sub` de request.jwt.claims (mesmo contrato
-- do Supabase; os testes simulam o JWT via set_config).
--
-- O CORPO ABAIXO É CÓPIA FIEL do `auth.uid()` do Supabase — conferido em
-- 2026-08-11 com `pg_get_functiondef` no `supabase_db_deskcomm-crm` (imagem
-- supabase/postgres:17.6.1.106). A cópia importa por causa de UM detalhe que a
-- versão anterior deste stub errava:
--
--     antes:  nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')
--     real:   nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
--
-- O `nullif` do original protege o CAST; o do stub protegia o resultado. Um GUC
-- customizado que já foi tocado numa transação anterior passa a existir com
-- string VAZIA em vez de NULL — e aí o stub estourava
-- `invalid input syntax for type json` onde o Supabase devolve NULL sossegado.
-- Consequência: qualquer função que chame `auth.uid()` incondicionalmente (o
-- guard `if auth.uid() is not null and not fn_role_at_least(...)`, que é o
-- padrão deste schema) quebrava no gate e passava em produção. Instrumento que
-- diverge do produto não mede o produto.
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
SQL

echo "==> conferindo que o banco efêmero é o do PRODUTO (antes do baseline)"
# The guard has to run HERE and not in the invariant suite, and this was measured: the
# baseline itself brings the `ALTER DEFAULT PRIVILEGES … TO anon` in the line ~3960, so
# AFTER applying it the entry in pg_default_acl exists anyway and an assertion inside there
# always passes — green because it doesn't measure anything. The difference between the
# faithful database and the fictitious one is only observable at THIS moment: before the baseline.
#
# The probe creates a lie definer and measures her ACL. If the 4 lines
# of `alter default privileges` above disappear — silent loss, which no
# symbol grep finds and which any convergence in the prelude overwrites
# without conflict — this step drops the run with the written reason,
# rather than the entire suite turning green measuring the wrong universe.
#
# WHAT IT MEASURE, AND WHY IT'S NOT `has_function_privilege`: The first version
# asked whether `anon` CAN perform, and approved of both worlds. In a raw Postgres
# the function is born with the grant to PUBLIC (`=X/postgres`), from which `anon`
# inherits — the EFFECTIVE privilege is `true` without any default ACL. It's the
# same trap as the two EXECUTE origins that the doctrine describes (CLAUDE.md,
# migrations item 9), here on the instrument side. What distinguishes the worlds is the
# DIRECT grant to `anon` in `proacl`, which only exists if `pg_default_acl` has the entry.
#
# `-q` is mandatory: without it, stdout takes "CREATE FUNCTION"/"DROP FUNCTION"
# along with the result and the comparison with "t" always fails — a probe
# that rejects the right database is as useless as a probe that approves the
# wrong one. Receipt for the harness, prior to the baseline. The test_db schema
# is already used by markers; your shared ACL remains intact. Only this new table
# is closed to API roles. The templates copy the receipt, not the probe objects.
psql_install <<'SQL'
create schema if not exists test_db;
create table test_db.acl_do_bootstrap (
  familia text not null,
  papel text not null,
  major integer not null,
  perfil text not null,
  antes_do_baseline boolean not null,
  sondas_removidas_antes_do_baseline boolean not null default false,
  diretos text[] not null,
  efetivos text[] not null,
  primary key (familia, papel)
);
revoke all on table test_db.acl_do_bootstrap from public, anon, authenticated, service_role;
SQL

fidelidade="$(docker exec -i "$CONTAINER" psql -U postgres -d "$TEMPLATE" -v ON_ERROR_STOP=1 -q -tA -f - <<'SQL'
create function public.fn_sonda_fidelidade_do_harness() returns int
  language sql security definer as $fn$ select 1 $fn$;
select exists (
  select 1 from pg_proc p, unnest(coalesce(p.proacl, '{}'::aclitem[])) a
   where p.proname = 'fn_sonda_fidelidade_do_harness'
     and split_part(a::text, '=', 1) = 'anon'
);

-- A ACL direta registra a origem; a efetiva também pode vir de herança/PUBLIC.
insert into test_db.acl_do_bootstrap
  (familia, papel, major, perfil, antes_do_baseline, diretos, efetivos)
select 'functions', papel, current_setting('server_version_num')::integer / 10000,
       'supabase-public-legado-all',
       to_regclass('public.organizations') is null
         and to_regclass('test_db.aplicacoes_do_baseline') is null,
       coalesce((select array_agg(distinct a.privilege_type order by a.privilege_type)
                   from pg_proc objeto, aclexplode(objeto.proacl) a
                  where objeto.oid = 'public.fn_sonda_fidelidade_do_harness()'::regprocedure and a.grantee = papel::regrole), '{}'::text[]),
       coalesce((select array_agg(privilegio order by privilegio)
                   from unnest(array['EXECUTE']::text[]) privilegios(privilegio)
                  where has_function_privilege(papel, 'public.fn_sonda_fidelidade_do_harness()', privilegio)), '{}'::text[])
  from (values ('anon'), ('authenticated'), ('service_role')) papeis(papel);
drop function public.fn_sonda_fidelidade_do_harness();
SQL
)"
if [ "$fidelidade" != "t" ]; then
  echo "FATAL: neste banco uma SECURITY DEFINER nova em public NÃO nasce com grant DIRETO a anon." >&2
  echo "       Num projeto Supabase de verdade — o que install.sh manda o cliente criar — ela nasce," >&2
  echo "       porque o bootstrap do Supabase grava um ALTER DEFAULT PRIVILEGES … TO anon em" >&2
  echo "       pg_default_acl ANTES de qualquer SQL nosso. Sem reproduzir isso aqui, o gate" >&2
  echo "       hardening-definer-varredura fica VERDE com 6 funções expostas à anon key em" >&2
  echo "       produção (medido 2026-08-08, baseline 9249e6f2). Restaure as 4 linhas de" >&2
  echo "       'alter default privileges … on functions' no prelude acima." >&2
  exit 1
fi
echo "    ✓ definer nova nasce com grant direto a anon (armadilha do produto reproduzida)"

# THE TWIN FOR TABLES (issue #887), at the same time and for the same reason as
# the function one. The baseline itself writes a `ALTER DEFAULT PRIVILEGES … ON
# TABLES`, AFTER the dump body tables: a probe table created after the baseline
# would be born with or without the prelude lines. Only before it does the probe
# measure the prelude and nothing beyond. After the baseline, the two databases
# still differ, but only in the body tables whose enumerated GRANT omits the privilege:
#   grep -nE '^GRANT [A-Z,]+ ON TABLE' supabase/baseline.sql | grep -v 'GRANT ALL'
#
# It measures the THREE roles, and not just anon as the role probe: the
# damage that opened the issue was from service_role, and a probe that
# only looked at anon would approve the prelude without his line. DELETE is
# the measured privilege because it is what deletes append-only table row.
fidelidade_tabelas="$(docker exec -i "$CONTAINER" psql -U postgres -d "$TEMPLATE" -v ON_ERROR_STOP=1 -q -tA -f - <<'SQL'
create table public.sonda_fidelidade_do_harness (id int);
select count(distinct a.grantee)
  from pg_class c, aclexplode(c.relacl) a
 where c.oid = 'public.sonda_fidelidade_do_harness'::regclass
   and a.privilege_type = 'DELETE'
   and a.grantee in ('anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole);

-- A ACL direta registra a origem; a efetiva também pode vir de herança/PUBLIC.
insert into test_db.acl_do_bootstrap
  (familia, papel, major, perfil, antes_do_baseline, diretos, efetivos)
select 'tables', papel, current_setting('server_version_num')::integer / 10000,
       'supabase-public-legado-all',
       to_regclass('public.organizations') is null
         and to_regclass('test_db.aplicacoes_do_baseline') is null,
       coalesce((select array_agg(distinct a.privilege_type order by a.privilege_type)
                   from pg_class objeto, aclexplode(objeto.relacl) a
                  where objeto.oid = 'public.sonda_fidelidade_do_harness'::regclass and a.grantee = papel::regrole), '{}'::text[]),
       coalesce((select array_agg(privilegio order by privilegio)
                   from unnest(array['DELETE','INSERT','REFERENCES','SELECT','TRIGGER','TRUNCATE','UPDATE']::text[] || case when current_setting('server_version_num')::integer >= 170000 then array['MAINTAIN']::text[] else '{}'::text[] end) privilegios(privilegio)
                  where has_table_privilege(papel, 'public.sonda_fidelidade_do_harness', privilegio)), '{}'::text[])
  from (values ('anon'), ('authenticated'), ('service_role')) papeis(papel);
drop table public.sonda_fidelidade_do_harness;
SQL
)"
if [ "$fidelidade_tabelas" != "3" ]; then
  echo "FATAL: neste banco uma tabela nova em public NÃO nasce com DELETE direto para anon," >&2
  echo "       authenticated e service_role (achei ${fidelidade_tabelas:-nada} de 3). Num projeto" >&2
  echo "       Supabase de verdade ela nasce, porque o bootstrap grava um ALTER DEFAULT PRIVILEGES" >&2
  echo "       … ON TABLES em pg_default_acl antes de qualquer SQL nosso. Sem reproduzir isso," >&2
  echo "       um invariante que afirme 'o papel X não tem o privilégio Y na tabela Z' sobre uma" >&2
  echo "       tabela do corpo do dump fica VERDE por construção (issue #887). Restaure as 3 linhas de" >&2
  echo "       'alter default privileges … on tables' no prelude acima." >&2
  exit 1
fi
echo "    ✓ tabela nova nasce com DELETE direto para anon, authenticated e service_role"

# The third family is also measured before the baseline, in its own object.
# Direct USAGE on the three papers identifies the legacy profile grant. It's not
# the only way to authorize nextval: UPDATE is also enough. The receipt stores
# SELECT, UPDATE and USAGE, on paper, so as not to confuse this probe with proof of use.
fidelidade_sequences="$(docker exec -i "$CONTAINER" psql -U postgres -d "$TEMPLATE" -v ON_ERROR_STOP=1 -q -tA -f - <<'SQL'
create sequence public.sonda_fidelidade_do_harness_seq;
select count(distinct a.grantee)
  from pg_class c, aclexplode(c.relacl) a
 where c.oid = 'public.sonda_fidelidade_do_harness_seq'::regclass
   and a.privilege_type = 'USAGE'
   and a.grantee in ('anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole);

-- A ACL direta registra a origem; a efetiva também pode vir de herança/PUBLIC.
insert into test_db.acl_do_bootstrap
  (familia, papel, major, perfil, antes_do_baseline, diretos, efetivos)
select 'sequences', papel, current_setting('server_version_num')::integer / 10000,
       'supabase-public-legado-all',
       to_regclass('public.organizations') is null
         and to_regclass('test_db.aplicacoes_do_baseline') is null,
       coalesce((select array_agg(distinct a.privilege_type order by a.privilege_type)
                   from pg_class objeto, aclexplode(objeto.relacl) a
                  where objeto.oid = 'public.sonda_fidelidade_do_harness_seq'::regclass and a.grantee = papel::regrole), '{}'::text[]),
       coalesce((select array_agg(privilegio order by privilegio)
                   from unnest(array['SELECT','UPDATE','USAGE']::text[]) privilegios(privilegio)
                  where has_sequence_privilege(papel, 'public.sonda_fidelidade_do_harness_seq', privilegio)), '{}'::text[])
  from (values ('anon'), ('authenticated'), ('service_role')) papeis(papel);
drop sequence public.sonda_fidelidade_do_harness_seq;
SQL
)"
if [ "$fidelidade_sequences" != "3" ]; then
  echo "FATAL: o bootstrap de teste não reproduziu USAGE direto em sequence nos três papéis." >&2
  echo "       Perfil legado ALL: sem essa origem, o modelo é mais restritivo e pode aprovar" >&2
  echo "       uma negação que não valeria no produto modelado. Confira as três concessões" >&2
  echo "       on sequences do prelude; nextval admite USAGE OU UPDATE." >&2
  exit 1
fi
echo "    ✓ sequence nova nasce com USAGE direto para anon, authenticated e service_role"

# Removal proof also predates the product, not just Vitest.
psql_install <<'SQL'
update test_db.acl_do_bootstrap
   set sondas_removidas_antes_do_baseline =
       to_regclass('public.sonda_fidelidade_do_harness') is null
       and to_regclass('public.sonda_fidelidade_do_harness_seq') is null
       and to_regprocedure('public.fn_sonda_fidelidade_do_harness()') is null
       and to_regclass('public.organizations') is null
       and to_regclass('test_db.aplicacoes_do_baseline') is null;
SQL

echo "==> modo INSTALL: aplicando baseline.sql com ON_ERROR_STOP=1"
aplicar_baseline
echo "    ✓ install ok"

# THE SINGLE APPLICATION TEMPLATE: copy of the database RIGHT NOW, before the UPDATE.
#
# `install.sh` applies the baseline ONCE. The template above receives TWO, and the
# second hides all the difference between new installation and update: what the
# first pass failed to do in order within the file, the second one does. Invariant
# that needs to measure the new installation reads `$TEST_DB_TEMPLATE_UMA_APLICACAO`
# and checks in `test_db.aplicacoes_do_baseline` that it is in fact from ONE application.
TEMPLATE_UMA_APLICACAO="inv_baseline_uma_aplicacao"
docker exec "$CONTAINER" psql -U postgres -d template1 -q -v ON_ERROR_STOP=1 \
  -c "create database $TEMPLATE_UMA_APLICACAO template $TEMPLATE" >/dev/null
echo "    ✓ molde de aplicação única: $TEMPLATE_UMA_APLICACAO"

# WITH `ON_ERROR_STOP=1`, and this is what makes the step a test (issue #184).
#
# Before it re-applied WITHOUT the flag and called the result "idempotência". It
# wasn't: without the flag, psql continued after each error, so the step came
# out green with 301 errors inside — including the 4 `policy already exists`
# that made an RLS change from the appendix NOT reach the clone. `update.sh` also
# runs without the flag and filters these errors as benign, so neither it nor this
# gate saw the defect, and the README said "provando idempotência" pointing here.
#
# The flag is the difference between "re-aplicar terminou" and "re-aplicar não errou".
echo "==> modo UPDATE: re-aplicando baseline.sql COM ON_ERROR_STOP=1 (idempotência de verdade)"
aplicar_baseline
echo "    ✓ update ok (zero erro na re-aplicação)"

# The KIT isolation check, against the database that just received the
# baseline — that of update.sh of this checkout, that of the last published
# release (it is the one that runs on the updater's disk) and that of
# v1.63.0, the last one without filter by table. Why these three:
# scripts/check-kit-isolamento.sh header. Without this step, #1578 went
# through the five checks and blocked every update from v1.61.0 to v1.63.0 (issue #1909).
echo "==> conferência de isolamento do update.sh (checkout, última release, v1.63.0)"
bash "$ROOT/scripts/check-kit-isolamento.sh" "$CONTAINER" "$TEMPLATE"

echo "==> banco \`postgres\` a partir do molde (o setupFile o recria a cada arquivo)"
# Creating here, IN ADDITION to the reset per file, has two measured reasons:
#  - `docker exec … psql -d postgres` (what you type to debug the container)
#    continua funcionando;
#  - if someone removes `setupFiles` from vitest.db.config.ts, the suite returns to
#    OLD regime — shared global database — instead of exploding with
#    "database postgres does not exist" in 99 files. Then the invariant
#    tests/invariants/harness-isola-by-file.test.ts points to the right
#    regression, with two assertions, instead of the run becoming a wall of noise.
docker exec -i "$CONTAINER" psql -U postgres -d template1 -q -v ON_ERROR_STOP=1 -f - <<SQL
drop database if exists postgres with (force);
create database postgres template $TEMPLATE;
SQL

echo "==> invariantes: vitest (tests/invariants) — banco novo por ARQUIVO, ordem sorteada"
# `--sequence.shuffle.files`: with file isolation, order is no
# longer a hidden variable, and sorting is what prevents the next
# fixture collision from remaining dormant until someone renames a file.
TEST_DB_CONTAINER="$CONTAINER" TEST_DB_TEMPLATE="$TEMPLATE" TEST_DB_PORT="$PORT" \
  TEST_DB_TEMPLATE_UMA_APLICACAO="$TEMPLATE_UMA_APLICACAO" \
  vitest run --config vitest.db.config.ts --sequence.shuffle.files=true "$@"

# THE REFUSAL. It comes after vitest and BEFORE the word "verde", because
# what is refused here is the result itself — including a result that has passed.
mexidos="$(arvore_mexeu)"
if [ -n "$mexidos" ]; then
  echo "" >&2
  echo "FATAL: a árvore mudou DURANTE a corrida — este resultado não vale, tenha ele passado ou não." >&2
  echo "       Arquivos tocados depois do início:" >&2
  echo "$mexidos" | sed 's/^/         /' >&2
  echo "       O veredito acima mediu uma mistura: parte do run viu o arquivo antigo," >&2
  echo "       parte viu o novo, e nenhuma árvore que existe hoje foi medida inteira." >&2
  echo "       Rode de novo com a árvore parada." >&2
  exit 1
fi

echo "==> test:db verde"
