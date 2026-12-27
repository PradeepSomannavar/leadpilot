#!/usr/bin/env bash
# Proof that `update.sh` only charges a table isolation rule that
# EXISTS in the database — and not a rule written within the body of a
# function that has not yet run (issue #1897; same cause in #1893 and #1899).
#
#   bash tests/shell/rules-isolamento-without-module.test.sh
#
# Measured defect: `hostgator-setup-kit/update.sh:396` builds
# `esperadas` from EVERY `create policy … on public.X` in
# `supabase/baseline.sql`, including those INSIDE
# `public.fn_honorarios_provisionar()` (baseline.sql:36801, first
# policy at :36896), which runs only through
# `fn_modulo_instalar('honorarios', …)`. Creating the function creates no
# tables. Without the module, `honorarios_contratos` and
# `honorarios_parcelas` do not exist: recreation returns `relation does not
# exist`, rechecking flags the SAME 8 policies, and the script exits at
# `update.sh:493` with the CRM stopped — breaking every installation WITHOUT the legal-fees module.
#
# What is under test (one installation lie per case):
#   1. installation WITHOUT fees: the rules written within the function's `$f$`
#      provisioner DO NOT enter `esperadas` — the update ends in 0,
#      with the ✓ of the check and without "REGRAS DE ISOLAMENTO AUSENTES".
#   2. DO NOT loosen: table rule that EXISTS and is not in the database continues
#      being charged — exits in 1 and names the missing rule on the screen.
#   3. module INSTALLED (tables and rules in the database): remains in green — the repair
#      it does not punish those who have the module.
#   4. empty table query (database down): the check DOES NOT turn
#      changes — without the list of tables, nothing is filtered and the warning
#      continues to appear in 1. Without this guard, filtering on an empty list
#      would drop the entire `esperadas` and the ✓ would come out with "0 declaradas".
#
# Nothing here touches the machine of the person running it: `docker`,
# `crontab`, `flock`, `curl` and `uname` are duplicates, no container goes
# up, no real crontab is written, and the git repository is disposable (mktemp).
set -uo pipefail
# Git isolation: an inherited GIT_DIR (suite run from within a hook
# or a `rebase --exec`) overrides all `cd`/`git -C` from the
# disposable repositories below, and init/commit/config falls into the
# repository of whoever runs it. Zeroes the local git environment and
# gives the identity per environment: no test here measures the author.
unset $(git rev-parse --local-env-vars)
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.t

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# The namespace of published images, read from SOURCE (hostgator-setup-kit/_common.sh)
# rather than repeated here: what is under proof here is independent of who publishes.
NS="$(sed -n 's/^IMG_NS=\"\(.*\)\"$/\1/p' "$REPO_ROOT/hostgator-setup-kit/_common.sh" | head -1)"
[ -n "$NS" ] || { echo "não consegui ler IMG_NS de _common.sh"; exit 1; }
export NS

WORK="$(mktemp -d)"
# Range guard: with TMPDIR pointing to non-existent directory the
# `mktemp` above fails and WORK is EMPTY — then "$WORK/bin/docker" becomes /bin/docker
# and the test doubles below overwrite binaries on the runner's machine.
if [ -z "$WORK" ] || [ ! -d "$WORK" ] || [ "$WORK" = / ]; then
  echo "abortado: mktemp -d não devolveu um sandbox (WORK='$WORK') — TMPDIR inválido?" >&2
  exit 1
fi
trap 'rm -rf "$WORK"' EXIT

REAL_UNAME="$(command -v uname)"

FAILS=0
check() {  # check <description> <check command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
nao_contem() { ! grep -q -- "$1" "$2"; }  # nao_contem <text> <file>

# ── test doubles ───────────────────────────────── ──────────────────────────────────
mkdir -p "$WORK/bin"
# `docker` doesn't go up at all. Rules check queries are answered
# by CASO environment variables: this is how each case tells which
# database exists (TABELAS_EXISTENTES) and which rules are already
# in place (POLICIAS_EXISTENTES), without needing an actual Postgres.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case " $* " in
  # Consulta das regras existentes (pg_policy) da conferência do update.sh.
  *"select p.polname"*"pg_policy"*)
    [ -n "${POLICIAS_EXISTENTES:-}" ] && printf '%s\n' "$POLICIAS_EXISTENTES"
    ;;
  # Consulta das tabelas existentes (pg_class) — a régua que decide o que cobrar.
  *"select c.relname from pg_class"*)
    [ -n "${TABELAS_EXISTENTES:-}" ] && printf '%s\n' "$TABELAS_EXISTENTES"
    ;;
  # Healthcheck do update.sh: o app responde o que ele RESPONDE DE VERDADE
  # (status geral + corpo em JSON), capturado de uma instalação real.
  *" exec "*) printf 'healthy\n{"data":{"status":"healthy","version":"0.1.0","checks":{"supabase":{"status":"ok","latency_ms":268}}}}\n' ;;
  # Imagem em execução, que o agent.sh guarda para poder voltar.
  *" images "*) printf 'sha256:deadbeef\n' ;;
  *" image inspect "*) printf 'x@sha256:aaa\n' ;;
  *" imagetools inspect --raw "*) printf '%s' '{"schemaVersion":2,"manifests":[{"platform":{"os":"linux","architecture":"amd64"}}]}' ;;
  *" imagetools inspect --format "*) printf 'linux/amd64\n' ;;
  # Aplicação do baseline: sai limpa, como sai um psql que não achou erro nenhum.
  *" -f /b.sql "*) ;;
esac
exit 0
STUB
# `crontab` stores the table in a file: update.sh installs the agent line at the
# end, and writing to the real crontab of the machine running it is not acceptable.
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
[ "${1:-}" = "-l" ] && { [ -f "$FAKE_CRONTAB" ] && cat "$FAKE_CRONTAB"; exit 0; }
[ "${1:-}" = "-" ] && { cat > "$FAKE_CRONTAB"; exit 0; }
exit 0
STUB
# flock does not exist on macOS and kit depends on it; mutual
# exclusion is not under proof here, so this stunt just lets it slide.
cat > "$WORK/bin/flock" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
# curl: no output from this file should touch the network (agent heartbeat does not
# is under proof here).
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *ghcr.io/token*) printf '%s' '{"token":"teste"}' ;;
  *ghcr.io/v2/*) printf 200 ;;
  *) printf '{"data":{}}\n200' ;;
esac
STUB
# `uname -m` responds x86_64: `_common.sh` refuses, before any work,
# all update.sh that does not run on amd64 — and here it is the
# rules check that is under test, not the processor running the suite.
# ARM refusal has its own proof in tests/shell/arquitetura-kit.test.sh.
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf 'x86_64\n'; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
chmod +x "$WORK/bin/docker" "$WORK/bin/crontab" "$WORK/bin/flock" "$WORK/bin/curl" "$WORK/bin/uname"
export DOCKER_LOG="$WORK/docker.log" FAKE_CRONTAB="$WORK/crontab.txt"
export PATH="$WORK/bin:$PATH"
# The test baseline is administered by a test doubles who does not sleep between attempts.
export BASELINE_ESPERA_S=0

# ── The baseline under test ────────────────────────── ───────────────────────────
# It is a reduction of REAL `supabase/baseline.sql` with the TWO ways of declaring
# rules that it uses: those of `leads` in the loose text (table that exists), and
# those of `honorários` INSIDE the body of `public.fn_honorarios_provisionar()` —
# which is how the real baseline does it since the migration 0480 / ADR-0002 (line 36801).
BASELINE_FIXTURE="$WORK/baseline-fixture.sql"
cat > "$BASELINE_FIXTURE" <<'SQL'
-- Tabela que existe: a regra nasce aqui e é conferida.
drop policy if exists "leads_select" on public.leads;
create policy leads_select on public.leads
  for select using (true);

create policy leads_insert on public.leads
  for insert with check (true);

-- Módulo de honorários NÃO instalado: criar a função não cria tabela nenhuma.
create or replace function public.fn_honorarios_provisionar()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $f$
begin
  create policy honorarios_contratos_select on public.honorarios_contratos for select using (true);
  create policy honorarios_contratos_insert on public.honorarios_contratos for insert with check (true);
  create policy honorarios_contratos_update on public.honorarios_contratos for update using (true);
  create policy honorarios_contratos_delete on public.honorarios_contratos for delete using (true);
  create policy honorarios_parcelas_select on public.honorarios_parcelas for select using (true);
  create policy honorarios_parcelas_insert on public.honorarios_parcelas for insert with check (true);
  create policy honorarios_parcelas_update on public.honorarios_parcelas for update using (true);
  create policy honorarios_parcelas_delete on public.honorarios_parcelas for delete using (true);
end;
$f$;
SQL

# The 10 baseline rules: 2 of `leads` (existing table) and the 8 of fees.
REGRAS_LEADS='leads_select|leads
leads_insert|leads'
REGRAS_LEADS_SELECT='leads_select|leads'
REGRAS_HONORARIOS='honorarios_contratos_select|honorarios_contratos
honorarios_contratos_insert|honorarios_contratos
honorarios_contratos_update|honorarios_contratos
honorarios_contratos_delete|honorarios_contratos
honorarios_parcelas_select|honorarios_parcelas
honorarios_parcelas_insert|honorarios_parcelas
honorarios_parcelas_update|honorarios_parcelas
honorarios_parcelas_delete|honorarios_parcelas'
TABELAS_HONORARIOS='honorarios_contratos
honorarios_parcelas'

# ── Fake installation: kit + .env + disposable git repo ─────────────────
# One root per case: fixture shared between cases is like a leaked state
# turning false green — each case is born clean, like each real installation.
montar_instalacao() {  # montar_instalacao <root>
  local raiz="$1" proj="$1/deskcommcrm"
  mkdir -p "$proj"
  cp -RL "$REPO_ROOT/hostgator-setup-kit" "$proj/"
  # backup.sh of lie: leaves a mark on the disc. It's milestone "o
  # script já começou a mexer", and it doesn't do any backup here — what's
  # under test is the rules check, not the backup (which has its own proof).
  case "$proj/hostgator-setup-kit/backup.sh" in
    "$REPO_ROOT"/*) echo "recuso plantar o dublê dentro do repo"; exit 1 ;;
  esac
  cat > "$proj/hostgator-setup-kit/backup.sh" <<STUB
#!/usr/bin/env bash
touch "$raiz/marca-backup"
STUB
  chmod +x "$proj/hostgator-setup-kit/backup.sh"
  mkdir -p "$proj/supabase"
  cp "$BASELINE_FIXTURE" "$proj/supabase/baseline.sql"
  # shellcheck disable=SC2016  # o ${APP_IMAGE} é literal DENTRO do compose
  printf 'services:\n  app:\n    image: \\${APP_IMAGE:-x}\n' > "$proj/docker-compose.prod.yml"
  # The local build overlay exists in the actual repo
  # and the update.sh recovery path references it by name.
  printf 'services:\n  app:\n    pull_policy: never\n    build:\n      context: .\n' > "$proj/docker-compose.build.yml"
  cat > "$proj/.env" <<ENV
APP_IMAGE=${NS}/deskcommcrm:latest
APP_PULL_POLICY=always
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
NUVEMSHOP_OAUTH_ENCRYPTION_KEY=chave
ENV
  chmod 600 "$proj/.env"
  (
    cd "$proj" || exit 1
    git init --quiet
    git add -A
    git commit --quiet -m "v0.9.0"
    git tag v0.9.0
    # Installation that FOLLOWS MAIN: HEAD ahead of the last published tag
    # — the status of whoever just installed and received an update notice.
    echo topo > topo.txt
    git add -A
    git commit --quiet -m "topo da main"
  ) >/dev/null 2>&1
}

# rodar <case> <POLICES> <TABLES> → output in $OUTFILE, status in $RC One root
# per case, and the two variables say WHICH database docker's test double has.
rodar() {
  local raiz="$WORK/$1"
  shift
  POLICIAS_EXISTENTES="$1" TABELAS_EXISTENTES="$2" \
    bash -c 'cd "$1/deskcommcrm" && exec bash hostgator-setup-kit/update.sh --to v0.9.0 --force' \
    _ "$raiz" > "$OUTFILE" 2>&1 < /dev/null || RC=$?
}

# ── 1. Installation WITHOUT the fees module: the symptom of the issue ─────────────
echo "── 1. Sem honorários instalado: a atualização NÃO para na conferência"
montar_instalacao "$WORK/caso1"
OUTFILE="$WORK/saida1.txt"; RC=0
rodar caso1 "$REGRAS_LEADS" "leads"
check "a atualização termina com sucesso (status 0)" test "$RC" -eq 0
check "a conferência rodou e passou" \
  grep -q "✓ regras de isolamento conferidas (2 declaradas, todas no lugar)" "$OUTFILE"
check "sem o aviso vermelho que parava o CRM" \
  nao_contem "ISOLATION RULES MISSING" "$OUTFILE"
check "nenhuma regra de honorários foi cobrada" nao_contem "honorarios" "$OUTFILE"
check "e a atualização chegou ao fim" grep -qF "✓ Update complete" "$OUTFILE"

# ── 2. The repair does NOT loosen: table exists, rule absent, still charged ─
echo "── 2. Tabela que EXISTE sem a regra continua sendo cobrada"
montar_instalacao "$WORK/caso2"
OUTFILE="$WORK/saida2.txt"; RC=0
# Only `leads_select` in the database: `leads_insert` is missing, and the table exists.
rodar caso2 "$REGRAS_LEADS_SELECT" "leads"
rc2="$RC"
# The same database, now with the two lead rules — control of the case above: the
# red one at the bottom is from the missing rule, not from the rest of the harness.
montar_instalacao "$WORK/caso2b"
OUTFILE="$WORK/saida2b.txt"; RC=0
rodar caso2b "$REGRAS_LEADS
leads_insert|leads" "leads"
check "sem a regra faltante a mesma instalação passa (controle)" test "$RC" -eq 0
OUTFILE="$WORK/saida2.txt"; RC="$rc2"
check "sai em 1" test "$RC" -eq 1
check "o aviso vermelho aparece" grep -qF "ISOLATION RULES MISSING" "$OUTFILE"
check "e nomeia a regra que falta, na tabela que existe" \
  grep -q "leads_insert na tabela leads" "$OUTFILE"
check "nenhuma regra de honorários entra na lista" nao_contem "honorarios" "$OUTFILE"

# ── 3. Module INSTALLED: tables and rules in the database, remains in green ───────────
echo "── 3. Com o módulo instalado, as regras dele continuam conferidas"
montar_instalacao "$WORK/caso3"
OUTFILE="$WORK/saida3.txt"; RC=0
rodar caso3 "$REGRAS_LEADS
$REGRAS_HONORARIOS" "leads
$TABELAS_HONORARIOS"
check "a atualização termina com sucesso (status 0)" test "$RC" -eq 0
check "todas as 10 regras entram na conferência" \
  grep -q "✓ regras de isolamento conferidas (10 declaradas, todas no lugar)" "$OUTFILE"
check "sem o aviso vermelho" nao_contem "ISOLATION RULES MISSING" "$OUTFILE"

# ── 4. Empty table query: the check cannot go mute ──────────
echo "── 4. Banco fora do ar (nada de tabela respondida): o aviso continua saindo"
montar_instalacao "$WORK/caso4"
OUTFILE="$WORK/saida4.txt"; RC=0
rodar caso4 "" ""
check "sai em 1, como saía antes do conserto" test "$RC" -eq 1
check "o aviso vermelho aparece" grep -qF "ISOLATION RULES MISSING" "$OUTFILE"
check "e NÃO é um ✓ com zero regras conferidas" \
  nao_contem "✓ regras de isolamento conferidas (0 declaradas" "$OUTFILE"

printf '\n'
if [ "$FAILS" -eq 0 ]; then echo "OK — todas as provas passaram."; else echo "FALHOU — $FAILS prova(s)."; fi
exit $((FAILS > 0))
