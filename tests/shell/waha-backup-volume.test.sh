#!/usr/bin/env bash
# Test of `volume_waha_data` and `tar_tem_sessao` (_common.sh) — the volume
# that backup.sh and restore.sh set up to save and restore WhatsApp
# sessions — and the end that decides whether the snapshot is useful (backup.sh).
#
#   bash tests/shell/waha-backup-volume.test.sh
#
# Two regressions, measured in issue #1438:
#
#  1. `docker compose config --volumes` returns the LOGICAL name (`waha-data`) and the
#     actual volume has the project prefix (`deskcommcrm_waha-data`). Mounting
#     the logical creates an EMPTY global volume: the .tgz comes out with ~87 bytes.
#  2. `.Name` only responds to NAMED volume. In a host folder bind it comes
#     empty — and then the logical name goes back through the back door. And, even
#     with the right volume, an empty .tgz passes through `tar tzf` (code 0): the
#     step announced "✓ sessões WhatsApp salvas" over a file with nothing inside.
#
# The tip runs the entire backup.sh in a fake project, with a test double
# docker which reproduces the semantics that matter: named volume that does not exist is
# created EMPTY and bind mounts the host folder. Nothing here
# touches the machine of the person running it — not even the CRM stack.
set -uo pipefail
unset COMPOSE_PROJECT_NAME

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado %s, veio %s\n' "$2" "$1"; return 1; }; }
contem() { grep -qF -- "$2" "$1" || { printf '    não achei %s em %s\n' "$2" "$1"; return 1; }; }
nao_contem() { grep -qF -- "$2" "$1" && { printf '    %s apareceu em %s\n' "$2" "$1"; return 1; }; return 0; }
snapshot_tem() { tar tzf "$1" 2>/dev/null | grep -qxF "./noweb/waha.sqlite3"; }

# ── docker's test double ───────────────────────────── ─────────────────────────────
# Answers the kit's queries (waha container and /app/.sessions
# mount, in TIPO|NOME|ORIGEM format), and mounts the snapshot's
# `docker run` as real docker would: bind → host directory; named volume →
# $VOLSTORE/<name>, created empty when it does not exist (the issue's defect arises
# here). $WAHA_ID and $WAHA_MONTAGEM enter per environment in each scenario.
export VOLSTORE="$WORK/volumes" DUBLE_LOG="$WORK/docker.log"
mkdir -p "$WORK/bin" "$VOLSTORE" "$WORK/sessoes/noweb" "$VOLSTORE/deskcommcrm_waha-data/noweb"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -uo pipefail
printf '%s\n' "$*" >> "$DUBLE_LOG"
case " $* " in
  *" ps -a -q waha "*) printf '%s\n' "${WAHA_ID:-}"; exit 0 ;;
  *" inspect "*)
    [ -n "${WAHA_MONTAGEM:-}" ] || exit 0
    # Honra o formato pedido, como o docker: o template que só pede `.Name`
    # devolve VAZIO num bind — é justamente onde o defeito da issue mora.
    case " $* " in
      *"{{.Type}}"*) printf '%s\n' "$WAHA_MONTAGEM" ;;
      *) nome="${WAHA_MONTAGEM#*|}"; printf '%s\n' "${nome%%|*}" ;;
    esac
    exit 0 ;;
esac
case " $* " in *" run "*) ;; *) exit 0 ;; esac
case " $* " in *" tar czf - "*) ;; *) exit 0 ;; esac   # não é o snapshot (ex.: o pg_dump do banco)
origem=""
anterior=""
for arg in "$@"; do
  if [ "$anterior" = "-v" ]; then
    sem_opcao="${arg%:ro}"; sem_opcao="${sem_opcao%:rw}"
    case "${sem_opcao##*:}" in /data) origem="${sem_opcao%:*}" ;; esac
  fi
  anterior="$arg"
done
case "$origem" in
  /*) pasta="$origem" ;;                                             # bind: o host manda
  *) pasta="$VOLSTORE/${origem:-sem-origem}"; mkdir -p "$pasta" ;;    # volume nomeado: docker cria vazio
esac
tar czf - -C "$pasta" .                                              # o snapshot sai pela saída padrão
exit 0
STUB
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

volume_de() {  # volume_de <PROJECT_DIR> → the volume that backup/restore would mount
  ( PROJECT_DIR="$1"; source "$KIT_DIR/_common.sh"; volume_waha_data )
}
tem_sessao() { ( source "$KIT_DIR/_common.sh"; tar_tem_sessao "$1" ); }
reprova() { ! ( source "$KIT_DIR/_common.sh"; tar_tem_sessao "$1" ); }

echo "volume_waha_data:"
check "volume nomeado: vale o nome físico da montagem, não o da pasta" \
  igual "$(WAHA_ID=abc123 WAHA_MONTAGEM='volume|deskcommcrm_waha-data|' volume_de /root/deskcomm-crm)" deskcommcrm_waha-data
check "bind: vale a pasta do host, onde o .Name vem vazio" \
  igual "$(WAHA_ID=abc123 WAHA_MONTAGEM='bind||/srv/waha-sessoes' volume_de /root/deskcomm-crm)" /srv/waha-sessoes
check "contêiner sem a montagem /app/.sessions cai no nome do projeto" \
  igual "$(WAHA_ID=abc123 WAHA_MONTAGEM='' volume_de /root/DeskcommCRM)" deskcommcrm_waha-data
check "sem contêiner, pasta /root/DeskcommCRM dá deskcommcrm_waha-data" \
  igual "$(volume_de /root/DeskcommCRM)" deskcommcrm_waha-data
check "sem contêiner, pasta com hífen mantém o hífen, como o compose" \
  igual "$(volume_de /root/deskcomm-crm)" deskcomm-crm_waha-data
check "sem contêiner, COMPOSE_PROJECT_NAME vence o nome da pasta" \
  igual "$(COMPOSE_PROJECT_NAME=deskcomm-prod volume_de /root/DeskcommCRM)" deskcomm-prod_waha-data

echo "tar_tem_sessao:"
mkdir -p "$WORK/vazio" "$WORK/cheio/noweb"
: > "$WORK/cheio/noweb/waha.sqlite3"
tar czf "$WORK/vazio.tgz" -C "$WORK/vazio" . 2>/dev/null
tar czf "$WORK/cheio.tgz" -C "$WORK/cheio" . 2>/dev/null
check "reprova o .tgz de um volume vazio (é o tar que sai com código 0)" reprova "$WORK/vazio.tgz"
check "aprova o .tgz que traz arquivo de sessão" tem_sessao "$WORK/cheio.tgz"

echo "backup.sh ponta a ponta (dublê de docker):"
PROJ="$WORK/projeto"
mkdir -p "$PROJ/backups"
: > "$PROJ/docker-compose.prod.yml"
printf '%s\n' 'SUPABASE_DB_URL="postgresql://postgres:senha@db.exemplo.supabase.co:5432/postgres"' > "$PROJ/.env"
head -c 4096 /dev/urandom > "$WORK/sessoes/noweb/waha.sqlite3"
head -c 4096 /dev/urandom > "$VOLSTORE/deskcommcrm_waha-data/noweb/waha.sqlite3"

backup() {  # backup <output-file> [WAHA_ID] [WAHA_MONTAGEM]
  rm -f "$PROJ"/backups/waha-*.tgz
  ( cd "$PROJ" && WAHA_ID="${2:-}" WAHA_MONTAGEM="${3:-}" bash "$KIT_DIR/backup.sh" ) > "$1" 2>&1
}
snapshot() { ls "$PROJ"/backups/waha-*.tgz 2>/dev/null | head -1 || true; }

# Host folder bind: the .Name volume does not exist, what exists is the folder.
: > "$DUBLE_LOG"
backup "$WORK/saida-bind.txt" abc123 "bind||$WORK/sessoes"
check "bind: o snapshot sai com o arquivo de sessão que está no host" \
  snapshot_tem "$(snapshot)"
check "bind: não é o tar de um diretório vazio" \
  bash -c '[ -n "$1" ] && [ "$(wc -c < "$1")" -gt 1000 ]' _ "$(snapshot)"
check "bind: o passo não anunciou vazio" nao_contem "$WORK/saida-bind.txt" "the sessions snapshot came out EMPTY"
check "bind: a pasta do host foi a montagem levada ao docker" contem "$DUBLE_LOG" "$WORK/sessoes:/data:ro"

# Volume named with project prefix: is the original defect of the issue.
: > "$DUBLE_LOG"
backup "$WORK/saida-volume.txt" abc123 'volume|deskcommcrm_waha-data|'
check "volume nomeado: monta o nome com o prefixo, não o waha-data do compose" \
  contem "$DUBLE_LOG" "deskcommcrm_waha-data:/data:ro"
check "volume nomeado: o snapshot sai com o arquivo de sessão real" snapshot_tem "$(snapshot)"

# Container down and no physical volume with that name: docker would create a
# void and tar would archive the void — today's defect. Here the void is REFUSED.
backup "$WORK/saida-vazio.txt"
check "volume fantasma: o vazio não entra como waha-*.tgz" \
  bash -c '! ls "$1"/backups/waha-*.tgz >/dev/null 2>&1' _ "$PROJ"
check "volume fantasma: o aviso diz que o pareamento do WhatsApp não foi salvo" \
  contem "$WORK/saida-vazio.txt" "This backup does NOT save the WhatsApp pairing"
check "volume fantasma: o .parcial não fica para trás" \
  bash -c '! ls "$1"/backups/.waha-*.parcial >/dev/null 2>&1' _ "$PROJ"
check "volume fantasma: o backup do banco segue e o passo termina bem" \
  contem "$WORK/saida-vazio.txt" "✓ banco:"

echo "backup.sh e restore.sh:"
for f in backup.sh restore.sh; do
  check "$f monta o volume de volume_waha_data" grep -q 'vol="$(volume_waha_data)"' "$KIT_DIR/$f"
  check "$f não confia mais no nome lógico" \
    bash -c '! grep -q "dc config --volumes.*waha-data" "$1"' _ "$KIT_DIR/$f"
done
check "backup.sh só anuncia as sessões depois de provar que têm conteúdo" \
  grep -q 'tar_tem_sessao' "$KIT_DIR/backup.sh"

[ "$FAILS" -eq 0 ] || { echo "✖ $FAILS falha(s)" >&2; exit 1; }
echo 'ok: backup e restore resolvem o volume físico das sessões WAHA e o vazio não passa por backup'
