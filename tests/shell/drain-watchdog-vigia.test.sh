#!/usr/bin/env bash
# ── THE EVENT DRAIN: A DRAIN, A WATCHMAN (#2235) ───────────────────────────
#
#   bash tests/shell/drain-watchdog-vigia.test.sh
#
# What this test measures, and why:
#
# 1. The host crontab line is no longer a SECOND DRAIN. In the kit, the
#    container `scheduler` already beats
#    `/api/v1/cron/event-log-drain` every minute
#    (`docker/scheduler/entrypoint.sh`). The host line was the same call in the
#    same minute, and issue #2235 measured the cost of this: ~62% of `service_role`
#    calls to PostgREST on `event_log`, with no one using the system. Now it runs
#    from 15 to 15 minutes and only triggers the drain when `scheduler` is not standing.
#
# 2. THE FUNCTION IS NOT LOST. If `scheduler` goes down, the drain keeps coming
#    by the host — late, but it arrives. And if `docker` itself does not
#    respond (socket without permission, binary missing), the rule is OPEN: the
#    watchman runs the drain, because "não sei" cannot turn "não dreno" silently.
#
# 3. Re-running install/update does not stack lines (`cron_merge` continues
#    idempotent with the marker and the legacy signature of the URL).
#
# The REAL file is loaded (`_common.sh` and `drain-watchdog.sh`),
# with doubles of `crontab`, `docker` and `curl`: a test that only
# looked for `*/15` in the text would pass with the line in the wrong place.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() { if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi; }

mkdir -p "$WORK/bin" "$WORK/instalacao/hostgator-setup-kit"

# ── `crontab` double: saves what was written, like the real cron ─────
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
if [ "${1:-}" = "-l" ]; then
  [ -f "$CRONTAB_ESCRITO" ] || { echo "no crontab for root" >&2; exit 1; }
  cat "$CRONTAB_ESCRITO"
  exit 0
fi
cat > "$CRONTAB_ESCRITO"
exit 0
STUB
chmod +x "$WORK/bin/crontab"

# ── `docker` double: only responds to `ps -q` from the scheduler filter ─────────
# `DOCKER_SAIDA` is what it prints; empty = no scheduler running.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
[ "${DOCKER_FALHA:-0}" = "1" ] && exit 1
printf '%s' "${DOCKER_SAIDA:-}"
exit 0
STUB
chmod +x "$WORK/bin/docker"

# ── `curl` double: records the call instead of talking to the network ───────────
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CURL_CHAMADAS"
exit 0
STUB
chmod +x "$WORK/bin/curl"

export CRONTAB_ESCRITO="$WORK/crontab.txt"
export CURL_CHAMADAS="$WORK/curl.txt"
export PATH="$WORK/bin:$PATH"

# ── 1. What the installer records ─────────────────────── ───────────────────────
gravar_cron() {
  cat > "$WORK/roteiro.sh" <<ROTEIRO
set -euo pipefail
export PATH="$WORK/bin:\$PATH"
export CRONTAB_ESCRITO="$CRONTAB_ESCRITO"
export INTERNAL_SECRET="segredo-de-teste"
export NEXT_PUBLIC_APP_URL="https://exemplo.invalido"
export PROJECT_DIR="$WORK/instalacao"
psql_run() { return 0; }
step() { :; }
source "$RAIZ/hostgator-setup-kit/_common.sh" >/dev/null 2>&1
setup_event_log_drain_cron >/dev/null 2>&1
ROTEIRO
  bash "$WORK/roteiro.sh" 2>/dev/null
}

echo "dreno de eventos: um dreno, um vigia:"
rm -f "$CRONTAB_ESCRITO"
gravar_cron
LINHA="$(cat "$CRONTAB_ESCRITO" 2>/dev/null || true)"

linha_e_vigia() { printf '%s' "$LINHA" | grep -q 'drain-watchdog\.sh'; }
linha_cada_15() { printf '%s' "$LINHA" | grep -q '^\*/15 \* \* \* \* '; }
nao_e_cada_minuto() { ! printf '%s' "$LINHA" | grep -q '^\* \* \* \* \* .*event-log-drain'; }
leva_projeto() { printf '%s' "$LINHA" | grep -q "$WORK/instalacao"; }
uma_linha_so() { [ "$(printf '%s\n' "$LINHA" | grep -c 'event-log-drain')" = "1" ]; }

check "a linha do host aponta para o vigia" linha_e_vigia
check "a cadência é de 15 em 15 minutos" linha_cada_15
check "não existe mais um segundo dreno de minuto a minuto" nao_e_cada_minuto
check "o vigia recebe o diretório da instalação" leva_projeto
check "há exatamente UMA linha do dreno no crontab" uma_linha_so

# Re-running (install/update) does not stack.
gravar_cron
LINHA="$(cat "$CRONTAB_ESCRITO" 2>/dev/null || true)"
check "re-rodar o instalador não empilha a linha" uma_linha_so

# ── 2. What does the watchman do ────────────────────────── ───────────────────────────
VIGIA="$RAIZ/hostgator-setup-kit/drain-watchdog.sh"
URL="https://exemplo.invalido/api/v1/cron/event-log-drain"
CABECALHO="$WORK/header"
printf 'Authorization: Bearer segredo\n' > "$CABECALHO"

rodar_vigia() {  # rodar_vigia <command...> — the watchman with the arguments of this installation
  rm -f "$CURL_CHAMADAS"
  ( "$@" >/dev/null 2>&1 )
}

curl_chamado() { [ -f "$CURL_CHAMADAS" ] && grep -q 'event-log-drain' "$CURL_CHAMADAS"; }
curl_silencioso() { [ ! -s "$CURL_CHAMADAS" ]; }
curl_com_segredo() { grep -q "@$CABECALHO" "$CURL_CHAMADAS"; }

rodar_vigia env DOCKER_SAIDA="abc123" "$VIGIA" "$URL" "$CABECALHO" "deskcommcrm"
check "scheduler de pé: o vigia NÃO dispara o dreno" curl_silencioso

rodar_vigia env DOCKER_SAIDA="" "$VIGIA" "$URL" "$CABECALHO" "deskcommcrm"
check "scheduler fora do ar: o vigia dispara o dreno" curl_chamado
check "o dreno vai com o cabeçalho do segredo (@arquivo)" curl_com_segredo

rodar_vigia env DOCKER_FALHA=1 "$VIGIA" "$URL" "$CABECALHO" "deskcommcrm"
check "docker que falha: a regra é ABERTA, o dreno roda" curl_chamado

# No project name (installation prior to this format): the filter by label
# cannot be applied, and the watchman falls into the OPEN rule — rotate the drain.
rodar_vigia env DOCKER_SAIDA="abc123" "$VIGIA" "$URL" "$CABECALHO" ""
check "sem nome de projeto: a regra é ABERTA, o dreno roda" curl_chamado

# Without URL/secret, it refuses — doesn't trigger a drain without authentication.
rm -f "$CURL_CHAMADAS"
( "$VIGIA" "" "$CABECALHO" "deskcommcrm" >/dev/null 2>&1 )
check "sem URL: o vigia recusa (rc≠0) em vez de vetar em silêncio" [ "$?" -ne 0 ]

if [ "$FAILS" -gt 0 ]; then printf '\n%d falha(s)\n' "$FAILS"; exit 1; fi
printf '\ntudo verde\n'
