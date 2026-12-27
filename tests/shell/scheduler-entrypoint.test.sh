#!/usr/bin/env bash
# docker/scheduler/entrypoint.sh Gate — the only new executable artifact of
# the packaging doctrine, and what was left uncovered in the first version of it.
#
# What does he keep, and why each thing:
#
# 1. THE SECRET SURVIVES WHOLE AND LITERAL. crond executes each line of the crontab
#    by `/bin/sh -c`, then the value is RE-EVALUATED at trigger time. The
#    previous version interpolated INTERNAL_SECRET inside double quotes: a
#    `$` in the value became variable expansion (truncated header → every
#    cron responding 401 in silence) and a backtick became command
#    substitution — arbitrary execution every minute. Here the test assembles
#    the header with a REAL `sh`, as crond would do, and compares byte by byte.
#
# 2. NO ROUTE IS LOST. crontab left compose's inline `command:` and came
#    here; the count must match app/api/v1/cron. (The main fence is
#    tests/unit/cron-routes-scheduled.test.ts; this one catches the case where the
#    GENERATED file diverges from the written list, which that test doesn't see.)
#
# 3. THE SECRET DOES NOT ENTER THE COMMAND LINE. Each crontab line becomes the
#    argument of a `/bin/sh -c`, and process argument is visible on the
#    host's `ps` to any local user while the job runs (curl lives up to the
#    `-m`). The header goes in a 600 file inside a 700 directory, and curl
#    reads it with `-H @arquivo` — the same pattern as the kit's `.env.cron-drain`.
#
# 4. FAILURE CLOSED WITHOUT SECRET. Without INTERNAL_SECRET crons would respond 401 and
#    nothing would happen — no error, no log, no symptom. The script refuses to go up.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

ENTRYPOINT="docker/scheduler/entrypoint.sh"
fail=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

check() {
  local nome="$1"; shift
  if "$@" >/dev/null 2>&1; then printf '  ✓ %s\n' "$nome"
  else printf '  ✗ %s\n' "$nome"; fail=1; fi
}

# `crond` dubbed: the entrypoint ends in `exec crond`, which does not exist on
# macOS or in the runner. Without the double the script would die AFTER writing
# the crontab — the file would be right and the test would fail for the wrong reason.
mkdir -p "$TMP/bin"
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/crond"
chmod +x "$TMP/bin/crond"

rodar() { # $1 = value of INTERNAL_SECRET ("" = missing)
  local out="$TMP/crontab"
  : > "$out"
  if [ -z "$1" ]; then
    env -u INTERNAL_SECRET PATH="$TMP/bin:$PATH" CRONTAB_PATH="$out" CRON_AUTH_DIR="$TMP/auth" \
      sh "$ENTRYPOINT" >"$TMP/saida" 2>&1
  else
    env INTERNAL_SECRET="$1" PATH="$TMP/bin:$PATH" CRONTAB_PATH="$out" CRON_AUTH_DIR="$TMP/auth" \
      sh "$ENTRYPOINT" >"$TMP/saida" 2>&1
  fi
  echo $?
}

echo "scheduler: o crontab é gerado com todas as rotas"
RC="$(rodar 'segredo-simples')"
check "o entrypoint termina com sucesso" test "$RC" -eq 0
ROTAS_CODIGO="$(find app/api/v1/cron -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
ROTAS_CRONTAB="$(grep -oE 'api/v1/cron/[a-z0-9-]+' "$TMP/crontab" | sort -u | wc -l | tr -d ' ')"
check "as $ROTAS_CODIGO rotas do código estão no crontab (achei $ROTAS_CRONTAB)" \
  test "$ROTAS_CODIGO" -eq "$ROTAS_CRONTAB"
check "uma linha por cron, nenhuma vazia" \
  test "$(grep -c . "$TMP/crontab")" -eq "$(wc -l < "$TMP/crontab" | tr -d ' ')"

echo "scheduler: o segredo fica fora da linha de comando dos jobs"
MARCADOR='marcador-do-segredo-7f3a9c'
RC="$(rodar "$MARCADOR")"
check "gerou o crontab" test "$RC" -eq 0
check "o crontab tem linhas (controle: o grep abaixo não passa por vacuidade)" \
  test "$(grep -c 'api/v1/cron/' "$TMP/crontab")" -gt 0
check "nenhuma linha do crontab contém o segredo" \
  test "$(grep -cF "$MARCADOR" "$TMP/crontab")" -eq 0
check "toda linha lê o header do arquivo (-H @)" \
  test "$(grep -c "curl .*-H '@$TMP/auth/header'" "$TMP/crontab")" -eq "$(grep -c . "$TMP/crontab")"
check "o diretório do header é 700" \
  sh -c "ls -ld '$TMP/auth' | grep -q '^drwx------'"
check "o arquivo do header é 600" \
  sh -c "ls -l '$TMP/auth/header' | grep -q '^-rw-------'"
check "o arquivo tem exatamente o header" \
  test "$(cat "$TMP/auth/header" 2>/dev/null)" = "Authorization: Bearer $MARCADOR"

echo "scheduler: o segredo atravessa o sh do crond intacto"
# The three characters that break naive interpolation, all at once.
HOSTIL='seg`whoami`redo$HOME-com'\''aspa-e-"aspas"'
RC="$(rodar "$HOSTIL")"
check "gerou o crontab mesmo com segredo cheio de metacaractere" test "$RC" -eq 0

# The measurement that matters: take the FIRST line, remove the
# scheduling prefix, and have a real `sh` evaluate it — exactly what crond
# does. `curl` is dubbed by a script that prints the header it received. `-H
# @arquivo` is read as curl reads it: the contents of the file are the header.
printf '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = "-H" ] && { case "$2" in @*) cat "${2#@}";; *) printf "%%s" "$2";; esac; exit 0; }; shift; done\nexit 1\n' > "$TMP/bin/curl"
chmod +x "$TMP/bin/curl"
LINHA="$(head -1 "$TMP/crontab")"
COMANDO="${LINHA#* * * * * }"                 # removes scheduling from 5 fields
COMANDO="${COMANDO%% >/dev/null*}"            # take the redirection
RECEBIDO="$(PATH="$TMP/bin:$PATH" sh -c "$COMANDO")"
ESPERADO="Authorization: Bearer ${HOSTIL}"
if [ "$RECEBIDO" = "$ESPERADO" ]; then
  printf '  ✓ o header chega ao curl byte a byte igual ao segredo do .env\n'
else
  printf '  ✗ o segredo foi corrompido pelo sh do crond\n'
  printf '     esperado: %s\n' "$ESPERADO"
  printf '     recebido: %s\n' "$RECEBIDO"
  fail=1
fi
# Negative control of the instrument itself: if the backtick had been executed,
# the file would contain the output of `whoami` in its place, not the literal text.
check "a crase NÃO foi executada (está literal no arquivo do header)" \
  grep -q 'whoami' "$TMP/auth/header"
# Only the part BEFORE the single quote: the old escape rewrote that
# quote, so the full value would never match — the check would pass vacuously.
check "o segredo hostil também não está no crontab" \
  test "$(grep -cF 'seg`whoami`redo$HOME-com' "$TMP/crontab")" -eq 0

echo "scheduler: sem INTERNAL_SECRET, recusa em vez de subir mudo"
RC="$(rodar '')"
check "sai com código 1" test "$RC" -eq 1
check "explica o motivo na saída" grep -q "INTERNAL_SECRET" "$TMP/saida"
check "não deixou crontab pela metade" test ! -s "$TMP/crontab"

echo "scheduler: uma falha de cron não some em silêncio (#1109)"
# Reexecutes the entrypoint (the block above left the crontab
# empty) and replaces `curl` with a double that FAILS like a
# real 401: `-f` leaves 22 and `-S` prints the status to STDERR.
RC="$(rodar 'segredo-simples')"
check "gerou o crontab de novo" test "$RC" -eq 0
printf '#!/bin/sh\necho "curl: (22) The requested URL returned error: 401" >&2\nexit 22\n' > "$TMP/bin/curl"
chmod +x "$TMP/bin/curl"
LINHA_FALHA="$(grep -m1 'sync-model-catalog' "$TMP/crontab")"
# Rotates the ENTIRE line, just like crond's `sh -c` rotates — without cutting the
# `||` which is the object of this block.
if [ -n "$LINHA_FALHA" ]; then
  PATH="$TMP/bin:$PATH" sh -c "${LINHA_FALHA#* * * * * }" >"$TMP/falha.out" 2>"$TMP/falha.err"
else
  printf 'sem linha de sync-model-catalog no crontab\n' >"$TMP/falha.err"
fi
check "o STDOUT continua descartado (o corpo da resposta não vaza pro log)" \
  test ! -s "$TMP/falha.out"
check "o status do 401 chega ao STDERR (era isto que o 2>&1 engolia)" \
  grep -q 'returned error: 401' "$TMP/falha.err"
check "a mensagem nomeia a rota que falhou" \
  grep -q 'sync-model-catalog' "$TMP/falha.err"
check "a mensagem diz o que o operador deve conferir" \
  grep -q 'INTERNAL_SECRET' "$TMP/falha.err"

if [ "$fail" -eq 0 ]; then
  echo "OK — todas as provas passaram."
else
  echo "FALHOU."
fi
exit "$fail"
