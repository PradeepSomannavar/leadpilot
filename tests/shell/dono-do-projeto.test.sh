#!/usr/bin/env bash
# Guard proof that prevents TWO copies of the repo from competing for
# the same containers — `recusar_projeto_de_outra_arvore` in
# `_common.sh`, and the two call sites that use it (`agent.sh` and `update.sh`).
#
#   bash tests/shell/dono-do-projeto.test.sh
#
# ── The defect it has, measured on a real VPS ────────────────────
#
# `/root/DeskcommCRM` and `/root/apagar6/DeskcommCRM` — the production clone
# and a test clone next to it — have the same basename, therefore the same
# compose project name (`deskcommcrm`). The cron ran agent.sh of TWO every 5
# minutes. In 21/08 13:30 the test clone recreated the WhatsApp container with
# its .env key; At 14:47 the app was recreated from the production tree, with
# another key. Result: `waha_create_401` on every call, for three days, no number
# connecting — and the only clue on the screen was "não foi possível verificar".
#
# agent.sh's `flock` doesn't get this: it locks by DIRECTORY, and
# the two trees get different locks while competing for the same park.
#
# Nothing here touches the machine of the person running it:
# `docker` is a double that returns the labels that the test sends.
set -uo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../hostgator-setup-kit" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

# ── docker's test double ───────────────────────────── ─────────────────────────────
# Returns, one per line, the trees in $DONOS — which is what
# `docker ps --format '{{.Label "...working_dir"}}'` actually prints.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
case " $* " in
  *" ps "*) printf '%s\n' ${DONOS:-} ;;
  *) : ;;
esac
STUB
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

# ── Two real trees on the disc ──────────────────── ─────────────────────
# They need to exist WITH a compose: the guard only counts as a
# rival the installation that is still on the disk — whoever just
# moved the folder leaves containers pointing to a dead path, and
# blocking this case would be a gate rising red in whoever did nothing wrong.
PROD="$WORK/root/DeskcommCRM"
TESTE="$WORK/root/apagar6/DeskcommCRM"
MUDOU_DE_PASTA="$WORK/root/endereco-antigo"   # on purpose: NOT created
mkdir -p "$PROD" "$TESTE"
touch "$PROD/docker-compose.prod.yml" "$TESTE/docker-compose.prod.yml"

# `recusar_...` runs in a subshell so that _common.sh's
# `set -e` and a possible `exit` do not destroy this test file.
guarda() {  # guarda <PROJECT_DIR> [OWNERS...] → exit code; message on stdout
  local dir="$1"; shift
  (
    DONOS="$*" PROJECT_DIR="$dir" \
    bash -c '. "$0"/_common.sh 2>/dev/null || true
             PROJECT_DIR="$1"
             recusar_projeto_de_outra_arvore' "$KIT_DIR" "$dir" 2>&1
  )
}

printf '\n▶ o guarda em si\n'

saida="$(guarda "$PROD")"; rc=$?
check "sem contêiner no ar, a instalação nova assume (rc=0)" test "$rc" -eq 0

saida="$(guarda "$PROD" "$PROD")"; rc=$?
check "parque criado pela MESMA árvore segue (rc=0)" test "$rc" -eq 0

saida="$(guarda "$PROD" "$TESTE")"; rc=$?
check "parque criado por OUTRA árvore é recusado (rc≠0)" test "$rc" -ne 0
check "a recusa nomeia a árvore intrusa" grep -q "apagar6" <<<"$saida"
check "a recusa nomeia a árvore corrente" grep -qF "$PROD" <<<"$saida"
check "a recusa ensina a saída (crontab)" grep -q "crontab" <<<"$saida"

# The REAL VPS case: app/waha from one tree, redis/srh from the other. A
# check that looked at just the FIRST container would make the park sound.
saida="$(guarda "$PROD" "$PROD" "$TESTE" "$PROD")"; rc=$?
check "parque MISTO (o caso medido) é recusado" test "$rc" -ne 0

saida="$(DESKCOMM_ASSUMIR_PROJETO=1 guarda "$PROD" "$TESTE")"; rc=$?
check "DESKCOMM_ASSUMIR_PROJETO=1 é a saída explícita (rc=0)" test "$rc" -eq 0

# The gate cannot appear red for those who only changed the folder
# installation: the containers continue to point to the old address, which no
# longer exists. That's not a rival — it's this same facility, at yesterday's address.
saida="$(guarda "$PROD" "$MUDOU_DE_PASTA")"; rc=$?
check "instalação MOVIDA de pasta não é rival (rc=0)" test "$rc" -eq 0

# But if the old tree is still there with a compose,
# it CAN run a second cron — and then it's rival again.
saida="$(guarda "$PROD" "$TESTE" "$MUDOU_DE_PASTA")"; rc=$?
check "árvore morta + árvore VIVA: a viva ainda faz recusar" test "$rc" -ne 0
check "e a recusa não cita o endereço morto" bash -c '! grep -qF "$1" <<<"$2"' _ "$MUDOU_DE_PASTA" "$saida"

printf '\n▶ os call sites (guardar a função não basta se ninguém a chama)\n'

check "agent.sh chama o guarda e desiste" \
  grep -qE '^recusar_projeto_de_outra_arvore .*\|\| exit 0' "$KIT_DIR/agent.sh"
check "update.sh chama o guarda e morre" \
  grep -qE '^recusar_projeto_de_outra_arvore .*\|\| die ' "$KIT_DIR/update.sh"
# THE THIRD call site, and what was missing: who INSTALLS it.
#
# `install.sh` has its own sibling copy panel, but it lives inside
# `if [ -z "${REVERSE_PROXY:-}" ]` And the branch where the brother OWNS the doors
# 80/443. Measured with the fake VPS harness: on a VPS with a Traefik panel
# (Coolify/Hostinger) `decide_proxy` is equal to `traefik` before comparing
# the tree; in a folder that has already completed an installation, install.sh
# himself wrote `REVERSE_PROXY` in the .env and `if` is false — the installer
# turned off the guard itself; and with free 80/443 the decision is `caddy` in
# the first line. In all three, the `up -d` climbed over the production park.
#
# This guard asks for the project's CONTAINERS, not the proxy, so
# it applies to all three entries. It was because of one of them
# that a class rose above a production (`docs/doctrine/packaging.md`).
check "install.sh chama o guarda e morre" \
  grep -qE '^recusar_projeto_de_outra_arvore .*\|\| die ' "$KIT_DIR/install.sh"

# BEFORE config collection: refusing after getting seven responses from the
# installer is making the person work to hear "não". And before any writing —
# the `.env` in this folder is precisely what would bring down the production.
linha_guarda_install="$(grep -n '^recusar_projeto_de_outra_arvore' "$KIT_DIR/install.sh" | cut -d: -f1)"
linha_coleta="$(grep -n '^fase 2 ' "$KIT_DIR/install.sh" | cut -d: -f1)"
check "no install.sh o guarda vem ANTES de perguntar qualquer coisa" \
  test -n "$linha_guarda_install" -a -n "$linha_coleta" \
       -a "${linha_guarda_install:-9999}" -lt "${linha_coleta:-0}"

# The agent.sh guard needs to come BEFORE the POST that announces the version: a
# copy that doesn't own it would announce the version of HER tree, and the app would
# offer "Atualizar agora" based on a number that doesn't describe what's in the air.
linha_guarda="$(grep -n '^recusar_projeto_de_outra_arvore' "$KIT_DIR/agent.sh" | cut -d: -f1)"
linha_post="$(grep -n '^RESP="\$(post ' "$KIT_DIR/agent.sh" | cut -d: -f1)"
check "no agent.sh o guarda vem ANTES de anunciar a versão" \
  test -n "$linha_guarda" -a -n "$linha_post" -a "${linha_guarda:-9999}" -lt "${linha_post:-0}"

printf '\n'
if [ "$FAILS" -gt 0 ]; then printf '✗ %d falha(s)\n' "$FAILS"; exit 1; fi
printf '✓ guarda do dono do projeto: tudo verde\n'
