#!/usr/bin/env bash
# It proves that the installer SURVIVES on a VPS that
# never had crontab — the two cron blocks of `_common.sh`
# (`setup_event_log_drain_cron` and `setup_update_agent_cron`).
#
#   bash tests/shell/cron-without-crontab-prior.test.sh
#
# ── The defect he has, and why he is P0 ─────────────────────────────
#
# `crontab -l` exits with status **1** (no stdout, just a warning on stderr) when
# the user NEVER had crontab. This is not an edge case: it is the state of a
# newly provisioned VPS, that is, the NORMAL state of whoever installs this product.
#
# `_common.sh:3` and `install.sh:12` open with `set -euo pipefail`. Under
# `pipefail` 1 leaks through the pipe even with successful subsequent stages
# (`false | true` also leaks 1), and `set -e` kills the installer in the 11
# block — **after** the cron line has already been written. The owner sees
# the script die without a message, in an installation that had actually worked.
#
# Found by @luiscgc91 in PR #683, and reproduced before being fixed.
#
# ── Why this test actually runs the file ──────────────────────────
#
# A test that only looked for `|| true` in the text would pass green with `|| true`
# in the wrong place. Here the REAL `_common.sh` is loaded, with
# doubles of `crontab`, `psql_run` and the color functions, and what is
# measured is whether the execution ARRIVES TO THE LINE following the block.
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() { if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi; }

# ── `crontab` double: the VPS that never had one
mkdir -p "$WORK/bin"
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
if [ "${1:-}" = "-l" ]; then
  echo "no crontab for root" >&2
  exit 1
fi
cat > "${CRONTAB_ESCRITO:-/dev/null}"
exit 0
STUB
chmod +x "$WORK/bin/crontab"

# The script runs in a child bash, with the SAME `set -euo pipefail` as the installer.
executar_bloco() {  # executar_bloco <function-name>
  local fn="$1"
  cat > "$WORK/roteiro.sh" <<ROTEIRO
set -euo pipefail
export PATH="$WORK/bin:\$PATH"
export CRONTAB_ESCRITO="$WORK/gravado.txt"
# ⚠️ SEM ESTAS DUAS, as funções RETORNAM CEDO com um aviso amarelo e o teste
# mediria o nada — "sobreviveu" seria verdade por nunca ter chegado ao bloco.
# Foi o que o controle positivo pegou na primeira escrita deste arquivo.
export INTERNAL_SECRET="segredo-de-teste"
export NEXT_PUBLIC_APP_URL="https://exemplo.invalido"
export PROJECT_DIR="$WORK"
psql_run() { return 0; }
step() { :; }
source "$RAIZ/hostgator-setup-kit/_common.sh" >/dev/null 2>&1
$fn >/dev/null 2>&1
echo "CHEGOU-AO-FIM"
ROTEIRO
  bash "$WORK/roteiro.sh" 2>/dev/null | tail -1
}

chegou() { [ "$(executar_bloco "$1")" = "CHEGOU-AO-FIM" ]; }

echo "cron sem crontab prévio:"

# POSITIVE CONTROL — without this, a `_common.sh` that doesn't even
# charge would give "falha" at all and the test would appear to be measuring.
dubles_sai_1() { PATH="$WORK/bin:$PATH" "$WORK/bin/crontab" -l >/dev/null 2>&1; [ "$?" -eq 1 ]; }
check "o dublê de crontab reproduz o estado da VPS nova (\`-l\` sai 1)" dubles_sai_1

check "o instalador sobrevive ao bloco do drain de eventos" chegou setup_event_log_drain_cron
check "o instalador sobrevive ao bloco do agente de atualização" chegou setup_update_agent_cron

# ── The other side: the cron line continues to be recorded ─────────────────────
# Without this, "sobreviveu" could mean "não fez nada".
rm -f "$WORK/gravado.txt"
executar_bloco setup_event_log_drain_cron >/dev/null
gravou() { grep -q "event-log-drain" "$WORK/gravado.txt" 2>/dev/null; }
check "a linha do drain foi mesmo gravada no crontab" gravou

if [ "$FAILS" -gt 0 ]; then printf '\n%d falha(s)\n' "$FAILS"; exit 1; fi
printf '\ntudo verde\n'
