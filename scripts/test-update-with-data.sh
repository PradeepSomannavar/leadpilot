#!/usr/bin/env bash
# test-update-com-dados.sh — the customer's `update.sh` runs against a database WITH
# DATA, and nothing in this repo exercised that.
#
# ## What this script proves, and why no other proves it
#
# `pnpm test:db` applies `baseline.sql` twice to an ephemeral and
# EMPTY Postgres. This measures DDL idempotence — and `CLAUDE.md`
# himself says that it is not the same thing as DDL idempotence OVER DATA:
#
#   "pnpm test:db aplica o baseline num banco VAZIO. Ele mede idempotência de
#    DDL, não de DDL sobre dados. Constraint que só quebra com linha existente
#    NÃO é pega ali."
#
# The customer's real path is different: `update.sh` re-applies `baseline.sql`
# to a database that already serves people. A new constraint that his data
# violates, a `add column not null` without default, a `drop column` on a filled
# column — none of this appears in the empty database, and everything appears in his.
#
# This script closes this gap: applies the baseline (install), SEEDS data
# that exercises the constraints, and re-applies (update) with ON_ERROR_STOP=1.
#
# ⚠️ The flag on the second pass is the whole point. The real `update.sh` runs
# WITHOUT it and filters error by text — so an error outside the list goes
# unnoticed. Here the flag transforms "re-aplicar terminou" into "re-aplicar não
# errou", which is the difference that issue #184 measured (301 errors within a green one).
#
# ## The STATE of the object between the two passes (issue #1086)
#
# Since #1086 it also measures the state of an object, and not just the baseline
# text: the `pg_class.oid` of the `calendar_selected_external_events` view. What
# the view has in the target form (`create or replace view`) PRESERVES the OID;
# the `drop` + `create` that the 0225/0261 blocks made with each pass was
# exchanged — the object was erased and recreated with each `update.sh`. The proof
# for the outward journey (old clone, with `select e.*` and `title`, continues to
# migrate) lives here for the same reason as the one for the return: it is the only
# place that re-applies the entire file to a database that already has an object and data.
#
# ## How this gap was discovered
#
# By accident, in 2026-08-27: to generate `database.types.ts` from a faithful
# source, someone needed to apply the current baseline to a Supabase with data. It
# exited 0 — which is great, and the problem is that no one knew, because no one had run it.
#
# ## What it DOESN’T prove
#
# Don't go up a complete Supabase: use `pgvector/pgvector` in the floor
# major, with the same stub prelude as `scripts/test-db.sh`. What `test:db`
# was missing was DATA, not `storage` — and changing the container for an
# entire stack would cost minutes and fight over the port with whoever was
# working. If one day the difference becomes `storage`, this script needs to change base.
#
# ## Who calls
#
# The CI job `invariants` (`pnpm test:db:update`), in the TWO majors of the
# matrix (pg15 and pg17) — the major variable is the same in both scripts.
#
# Usage: pnpm test:db:update (= bash scripts/test-update-with-data.sh)
#       TEST_DB_IMAGE=pgvector/pgvector:pg17 pnpm test:db:update   # another major version
# Requirement: Docker running. It doesn't touch your database or your containers.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASELINE="$ROOT/supabase/baseline.sql"
CONTAINER="deskcomm-update-dados-$$"
# The major one, through the same mechanism as `scripts/test-db.sh` (the long
# comment is there): whoever ASKS chooses, whoever doesn't ask stays on the FLOOR. So
# the same script serves both ends — the version we promised to support (pg15, default)
# and the one that generated the baseline `pg_dump` (pg17, what the CI matrix passes).
IMAGE="${TEST_DB_IMAGE:-pgvector/pgvector:pg15}"

[ -f "$BASELINE" ] || { echo "FATAL: $BASELINE não encontrado" >&2; exit 1; }

cleanup() { docker rm -fv "$CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "==> subindo $IMAGE como $CONTAINER (porta escolhida pelo daemon)"
docker run -d --rm --name "$CONTAINER" -p "127.0.0.1::5432" \
  --label "deskcomm.harness=update-com-dados" \
  --label "deskcomm.worktree=$ROOT" \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=postgres "$IMAGE" >/dev/null

# `pg_isready` e `psql` sem `-h` mentem aqui: o initdb sobe um servidor
# temporário que atende pelo socket local e depois o derruba antes de subir o
# definitivo. Forçar `-h 127.0.0.1` faz o libpq usar TCP; esse servidor
# temporário não escuta TCP, então só damos o banco por pronto quando o servidor
# definitivo já está aceitando conexões. Mantemos o cliente dentro do próprio
# contêiner para o único requisito do harness continuar sendo Docker.
pronto=0
for _ in $(seq 1 90); do
  if docker exec "$CONTAINER" psql -h 127.0.0.1 -U postgres -d postgres -tAc 'select 1' >/dev/null 2>&1; then
    pronto=1; break
  fi
  sleep 1
done
[ "$pronto" = 1 ] || { echo "FATAL: postgres não subiu em 90s" >&2; exit 1; }

psql_stop() { docker exec -i "$CONTAINER" psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 -f -; }

# ── occupancy view instruments (issue #1086) ───────────────────────────
# The three read the STATE of the database, and that's what makes them count: `create
# or replace view` preserves `pg_class.oid`, `drop` + `create` exchanges. Without OID
# measured, "a view não foi recriada" would be reporting on the baseline text, not proof.
oid_da_view() {
  docker exec "$CONTAINER" psql -U postgres -d postgres -tAc "
    select c.oid from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'calendar_selected_external_events';"
}

colunas_da_view() {
  docker exec "$CONTAINER" psql -U postgres -d postgres -tAc "
    select coalesce(string_agg(a.attname, ',' order by a.attnum), '(view ausente)')
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'calendar_selected_external_events'
       and a.attnum > 0 and not a.attisdropped;"
}

# Does the view expose the `title` column? It's what separates the old
# shape (`select e.*`, from v1.26.0) from the target shape, and what
# the shape guard of 0225/0261 blocks reads to decide whether to drop
# it. Comma on both sides: matches the entire column, not part of the name.
tem_title() {
  case ",$(colunas_da_view)," in
    *,title,*) return 0 ;;
    *) return 1 ;;
  esac
}

echo "==> prelude (os stubs que um Postgres cru não tem)"
# Extracted from scripts/test-db.sh instead of duplicated: prelude that diverges
# from the harness would measure a world that the mandatory gate does not know
# about. The first literal block is the prelude. Later blocks record the harness
# receipt; concatenating them would make the update execute SQL/shell lines outside of it.
prelude=$(awk -v marco="psql_install <<'SQL'" '$0 == marco { captura=1; next } captura && $0 == "SQL" { exit } captura { print }' "$ROOT/scripts/test-db.sh")
# Instrument guard: if the extraction fails (the test-db.sh changes shape), the prelude
# comes out EMPTY and the install fails far from here, with an error that does not
# mention any prelude. It happened when writing this script: the regex without the trailing
# apostrophe extracted zero lines and the symptom was `type public.vector does not exist`.
if [ "$(grep -c 'create extension' <<<"$prelude")" -lt 3 ]; then
  echo "FATAL: a extração do prelude de scripts/test-db.sh falhou (sem 'create extension')." >&2
  echo "       O formato daquele arquivo mudou — conserte o recorte aqui, e não duplique o prelude." >&2
  exit 1
fi
# The guard above only looks at `create extension`, and `alter default privileges`
# is another thing that the prelude carries and that is lost in the same way
# (issue #887). The loss has no symptoms at the time: `update` runs, the baseline
# applies, and the body tables are born without the default privilege of Supabase —
# which is precisely the world in which "o papel X não tem o privilégio Y" is green
# by construction. One family per line, and the three: functions, tables and sequences.
for familia in functions tables sequences; do
  if ! grep -qiE "^alter default privileges .* on ${familia} " <<<"$prelude"; then
    echo "FATAL: a extração do prelude perdeu 'alter default privileges … on ${familia}'." >&2
    echo "       As três famílias do pg_default_acl do Supabase (functions, tables, sequences)" >&2
    echo "       moram dentro do bloco \`psql_install <<'SQL'\` do scripts/test-db.sh e são" >&2
    echo "       extraídas junto com ele. Sem elas este gate mede um banco MAIS RESTRITIVO que o" >&2
    echo "       do cliente, e todo invariante de negação de privilégio passa por construção." >&2
    echo "       Conserte o recorte aqui — não duplique o prelude." >&2
    exit 1
  fi
done
psql_stop <<<"$prelude"
echo "    ✓ prelude ok ($(wc -l <<<"$prelude" | tr -d ' ') linhas, extraídas do harness)"

echo "==> INSTALL: baseline.sql com ON_ERROR_STOP=1"
psql_stop < "$BASELINE" >/dev/null
echo "    ✓ install ok"

echo "==> SEMEANDO DADOS — é isto que o test:db não faz"
psql_stop <<'SQL' >/dev/null
insert into auth.users (id, email) values
  ('11111111-0000-4000-8000-000000000001', 'dono@update-com-dados.test'),
  ('11111111-0000-4000-8000-000000000002', 'atendente@update-com-dados.test')
  on conflict (id) do nothing;

insert into public.organizations (id, slug, legal_name, display_name) values
  ('22222222-0000-4000-8000-00000000000a', 'update-dados-a', 'Update Dados A', 'A'),
  ('22222222-0000-4000-8000-00000000000b', 'update-dados-b', 'Update Dados B', 'B')
  on conflict (id) do nothing;

insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
  ('11111111-0000-4000-8000-000000000001', '22222222-0000-4000-8000-00000000000a', 'admin', now()),
  ('11111111-0000-4000-8000-000000000002', '22222222-0000-4000-8000-00000000000a', 'agent', now())
  on conflict do nothing;

insert into public.contacts (id, organization_id, name) values
  ('33333333-0000-4000-8000-000000000001', '22222222-0000-4000-8000-00000000000a', 'Maria Silva')
  on conflict (id) do nothing;

-- Agenda: linhas em TODAS as tabelas com CHECK de vocabulário, para o update
-- encontrar dado onde as constraints moram.
insert into public.calendar_appointments
  (organization_id, contact_id, owner_user_id, title, notes,
   starts_at, ends_at, status, created_by_kind, source)
values
  ('22222222-0000-4000-8000-00000000000a', '33333333-0000-4000-8000-000000000001',
   '11111111-0000-4000-8000-000000000002', 'Consulta', 'anotação',
   now() + interval '2 days', now() + interval '2 days 30 minutes', 'confirmed', 'user', 'ui')
on conflict do nothing;

insert into public.calendar_availability_exceptions
  (organization_id, user_id, exception_date, reason)
values ('22222222-0000-4000-8000-00000000000a', '11111111-0000-4000-8000-000000000002',
        current_date + 5, 'feriado')
on conflict do nothing;

insert into public.calendar_connections
  (organization_id, user_id, account_email, status)
values ('22222222-0000-4000-8000-00000000000a', '11111111-0000-4000-8000-000000000002',
        'agenda@update-com-dados.test', 'healthy')
on conflict do nothing;

-- #1998: o mesmo model_id em dois provedores e sem linha em ai_pricing. O
-- backfill 0068 roda ANTES do seed da Requesty, então depois do install
-- 'openai/gpt-4o-mini' existe só sob requesty e sem preço. A re-aplicação
-- abaixo tem de criar UMA linha de preço, e não quebrar em ai_pricing_pkey.
insert into public.ai_models
  (provider, model_id, display_name, input_price_per_million_cents, output_price_per_million_cents)
values ('openrouter', 'openai/gpt-4o-mini', 'GPT-4o mini (OpenRouter)', 14, 60)
on conflict (provider, model_id) do nothing;
SQL
linhas=$(docker exec "$CONTAINER" psql -U postgres -d postgres -tAc "
  select (select count(*) from public.organizations)
       + (select count(*) from public.contacts)
       + (select count(*) from public.calendar_appointments)
       + (select count(*) from public.calendar_event_types);")
echo "    ✓ $linhas linhas semeadas (event_types vêm do trigger da 0185)"

# Empty guard: a seed that failed silently would make the next step
# measure exactly what test:db already measures — an empty database.
[ "${linhas:-0}" -ge 5 ] || {
  echo "FATAL: o seed não produziu dado suficiente ($linhas). Sem dados, este script" >&2
  echo "       vira uma cópia cara do test:db e passa verde sem medir nada novo." >&2
  exit 1
}

# THE IDENTITY OF WHAT WAS ALREADY RIGHT (issue #1041).
#
# "A re-aplicação não errou e não perdeu dado" doesn't say whether she REDONE
# work. A block that drops and recreates a generated column rewrites the entire
# table under exclusive lock, with the app live, and ends in the same state: the
# two checks above remain green. What betrays the redone work is the catalogue:
#
#   - table rewriting changes `relfilenode`;
#   - Column dropped and recreated uses a column number (`attnum`) that does not
#     comes back, and the Postgres counts an unlit column on the ceiling of 1600;
#   - index, constraint or view dropped and recreated gain new OID.
#
# None of this depends on the volume of data, so
# the probe is valid in the small database here.
#
# ⚠️ It's a FIXED LIST of the objects that #1041 has saved, not a scan
# of the archive: a new block that drops and recreates something outside
# this list is born invisible here, and the green says nothing about it.
# The appendix also has other "derruba e recria" pairs — dozens of CHECK
# and FK (which revalidate without rewriting the table), policies and
# triggers. (View `calendar_selected_external_events` has its own probe
# in this script, the one from issue #1086.) To become a ratchet, this
# probe would have to scan the entire catalog, and that's not what it does.
identidade() {
  docker exec "$CONTAINER" psql -U postgres -d postgres -tA -c "
    with alvo(item, rel) as (values
      ('índice idx_followup_enrollments_one_live',           'public.idx_followup_enrollments_one_live'),
      ('índice calendar_appointments_google_evento_key',     'public.calendar_appointments_google_evento_key'),
      ('índice calendar_appointments_pendente_no_google_idx','public.calendar_appointments_pendente_no_google_idx'),
      ('view calendar_google_reconcilable_appointments',     'public.calendar_google_reconcilable_appointments'))
    select item || '=' || coalesce(to_regclass(rel)::oid::text, 'AUSENTE') from alvo
    union all
    select 'constraint calendar_external_events_periodo_valido=' || coalesce((
      select oid::text from pg_constraint
       where conname = 'calendar_external_events_periodo_valido'
         and conrelid = 'public.calendar_external_events'::regclass), 'AUSENTE')
    union all
    select 'arquivo da tabela calendar_appointments=' || relfilenode
      from pg_class where oid = 'public.calendar_appointments'::regclass
    union all
    select 'colunas já numeradas em ' || c.relname || '=' || max(a.attnum)
      from pg_attribute a join pg_class c on c.oid = a.attrelid
     where a.attrelid in ('public.calendar_appointments'::regclass, 'public.user_organizations'::regclass)
     group by c.relname
    order by 1;"
}
identidade_antes=$(identidade)
# Emptiness guard: an object that didn't exist before would
# compare ABSENT with ABSENT and turn green without measuring anything.
if grep -q 'AUSENTE' <<<"$identidade_antes"; then
  echo "FATAL: a sonda de identidade não achou um dos objetos que ela vigia:" >&2
  grep 'AUSENTE' <<<"$identidade_antes" >&2
  echo "       Renomearam ou removeram o objeto? Atualize a lista em identidade()." >&2
  exit 1
fi
[ "$(wc -l <<<"$identidade_antes" | tr -d ' ')" -eq 8 ] || {
  echo "FATAL: a sonda de identidade devolveu $(wc -l <<<"$identidade_antes" | tr -d ' ') itens, e não 8." >&2
  exit 1
}

# Emptiness guard for the #1998 case: without the two providers and without
# price, the update below would be green without exercising the 0068 backfill.
caso_1998=$(docker exec "$CONTAINER" psql -U postgres -d postgres -tAc "
  select (select count(*) from public.ai_models
           where model_id = 'openai/gpt-4o-mini' and deprecated_at is null)
    || '/' || (select count(*) from public.ai_pricing
           where model = 'openai/gpt-4o-mini' and superseded_at is null);")
[ "$caso_1998" = "2/0" ] || {
  echo "FATAL: o caso do #1998 não foi plantado (modelos/preços = $caso_1998, esperado 2/0)." >&2
  echo "       Sem ele, o update não exercita o backfill 0068 com model_id em dois provedores." >&2
  exit 1
}

echo "==> UPDATE: re-aplicando baseline.sql SOBRE OS DADOS, com ON_ERROR_STOP=1"
# The OID is read BEFORE the pass that the acceptance of issue #1086
# measures: this database is already in the final state (the install
# has just run), so the view cannot be dropped or recreated from now on.
oid_antes=$(oid_da_view)
[ -n "$oid_antes" ] || {
  echo "FATAL: a view calendar_selected_external_events não existe depois do install." >&2
  echo "       Sem ela, este passo mediria o vazio — o install é o controle dele." >&2
  exit 1
}
psql_stop < "$BASELINE" >/dev/null
echo "    ✓ update ok — nenhuma constraint quebrou sobre dado existente"
preco_1998=$(docker exec "$CONTAINER" psql -U postgres -d postgres -tAc "
  select count(*) || '/' || coalesce(min(prompt_cents_per_million_tokens)::int::text, '-')
    from public.ai_pricing where model = 'openai/gpt-4o-mini' and superseded_at is null;")
[ "$preco_1998" = "1/14" ] || {
  echo "FATAL: o backfill 0068 deixou $preco_1998 (linhas/menor preço) para openai/gpt-4o-mini;" >&2
  echo "       o esperado é 1/14: UMA linha, com o menor preço de entrada (#1998)." >&2
  exit 1
}
echo "    ✓ #1998: model_id em dois provedores virou UMA linha de preço ($preco_1998)"

echo "==> a view de ocupação não pode ser derrubada nem recriada pelo update (issue #1086)"
oid_depois=$(oid_da_view)
if [ "$oid_antes" != "$oid_depois" ]; then
  echo "FATAL: o update trocou o OID da view de ocupação ($oid_antes -> $oid_depois):" >&2
  echo "       ela foi derrubada e recriada. 'create or replace view' preserva o OID," >&2
  echo "       'drop' mais 'create' não — é a guarda de forma dos blocos 0225/0261 do" >&2
  echo "       baseline que impede isso, e a issue #1086 é essa." >&2
  exit 1
fi
if tem_title; then
  echo "FATAL: a view de ocupação expõe a coluna title depois do update." >&2
  echo "       Ela nasce da lista explícita dos blocos 0225/0261, sem title; com ele," >&2
  echo "       o texto do compromisso pessoal do Google volta ao alcance do membro." >&2
  exit 1
fi
echo "    ✓ OID $oid_depois, igual antes e depois — a view não foi tocada"

echo "==> conferindo que o dado SOBREVIVEU à re-aplicação"
depois=$(docker exec "$CONTAINER" psql -U postgres -d postgres -tAc "
  select (select count(*) from public.organizations)
       + (select count(*) from public.contacts)
       + (select count(*) from public.calendar_appointments)
       + (select count(*) from public.calendar_event_types);")
if [ "$depois" != "$linhas" ]; then
  echo "FATAL: a re-aplicação MUDOU a contagem de linhas ($linhas -> $depois)." >&2
  echo "       O baseline deve ser aditivo sobre banco existente; algo apagou ou duplicou." >&2
  exit 1
fi
echo "    ✓ $depois linhas, iguais antes e depois"

echo "==> conferindo que a re-aplicação não REFEZ o que já estava certo (issue #1041)"
identidade_depois=$(identidade)
if [ "$identidade_depois" != "$identidade_antes" ]; then
  echo "FATAL: a re-aplicação refez trabalho num banco que já estava no estado final:" >&2
  diff <(printf '%s\n' "$identidade_antes") <(printf '%s\n' "$identidade_depois") \
    | sed -n 's/^> /       depois: /p; s/^< /       antes:  /p' >&2
  echo "       Cada linha acima é um bloco do baseline que derruba e recria sem conferir" >&2
  echo "       se o banco já está como ele quer. Guarde o bloco num 'do \$\$' que só age" >&2
  echo "       quando o catálogo difere do alvo." >&2
  exit 1
fi
echo "    ✓ $(wc -l <<<"$identidade_depois" | tr -d ' ') objetos com a mesma identidade antes e depois"

echo "==> clone antigo: a view da v1.26.0 (select e.*, com title) tem de continuar migrando"
# The status of v1.26.0, in the database: the view with `e.*`. It
# is the ONLY way in which the guard drops the view — on purpose,
# and only once. Without it, `create or replace view` thus responds
# to `cannot drop columns from view` and the client stops updating.
#
# Assembled by hand instead of re-applying an old baseline: what the guard reads is the
# SHAPE of the view, and that's the shape this probe assembles. The rest of the database
# is already in the final state, which is the worst case for it (only the view clashes).
psql_stop <<'SQL' >/dev/null
drop view public.calendar_selected_external_events;
create view public.calendar_selected_external_events with (security_invoker = true) as
  select e.* from public.calendar_external_events e
   where e.status <> 'cancelled'
     and public.fn_google_counts_for_conflicts(e.organization_id, e.connection_id, e.external_calendar_id);
SQL

# Positive control: without `title` this probe would measure a view that was ALREADY in
# the target shape, and the step below would turn green without exercising the guard once.
if ! tem_title; then
  echo "FATAL: a view do clone de teste não expõe a coluna title." >&2
  echo "       Ela não é a forma antiga, então este passo não mede migração nenhuma." >&2
  exit 1
fi

oid_antes=$(oid_da_view)
if ! psql_stop < "$BASELINE" >/dev/null; then
  echo "FATAL: o update sobre o clone antigo FALHOU. O clone que ainda tem a view com" >&2
  echo "       title não sai do lugar sem a guarda de forma dos blocos 0225/0261 —" >&2
  echo "       é a migração da issue #1086 que quebrou, não o update em geral." >&2
  exit 1
fi
if tem_title; then
  echo "FATAL: o update deixou a view do clone com a coluna title: passou sem migrar." >&2
  exit 1
fi
oid_migrado=$(oid_da_view)
if [ "$oid_antes" = "$oid_migrado" ]; then
  echo "FATAL: o update não tocou a view do clone antigo (OID $oid_antes nos dois lados)." >&2
  echo "       A guarda não derrubou a forma antiga, e ela precisa cair UMA vez." >&2
  exit 1
fi
echo "    ✓ clone antigo migrou: OID $oid_antes -> $oid_migrado, sem o title"

echo "==> e, migrada, a passada seguinte não pode mexer nela outra vez (issue #1086)"
oid_antes="$oid_migrado"
psql_stop < "$BASELINE" >/dev/null
oid_depois=$(oid_da_view)
if [ "$oid_antes" != "$oid_depois" ]; then
  echo "FATAL: depois de migrar, a passada seguinte derrubou a view de novo" >&2
  echo "       ($oid_antes -> $oid_depois). A guarda tem de agir uma vez só: o que ela" >&2
  echo "       deixou no banco é a forma alvo, e a forma alvo não se derruba." >&2
  exit 1
fi
echo "    ✓ OID $oid_depois, estável na passada seguinte"

echo "==> update-com-dados verde"
