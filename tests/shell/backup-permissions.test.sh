#!/usr/bin/env bash
# Proof that backup.sh keeps what it saves only for the owner: every 600
# backup file and the backups/ 700 folder, WHATEVER the umask of the caller.
#
#   bash tests/shell/backup-permissions.test.sh
#
# The defect, measured on a VPS (PR 4, #2524): with umask 022 the database
# dump came out 644 and the folder 755; and the WhatsApp session (waha-*.tgz)
# and client attachments (storage-*.tgz) output 644 EVEN with umask 077 —
# their `tar` runs inside an alpine container, which is born with its OWN
# umask (022) and does not inherit that of the host. The WhatsApp session is the
# pairing of the whole number: whoever reads it speaks on behalf of the company.
#
# docker's double reproduces the semantics that matter: EXECUTES the container
# command with umask 022 (the default for an alpine image), with /data swapped
# for the mounted folder. AND REFUSES writable mounting: the container runs as
# root, and what it writes to a folder on the host is born root:root — whoever
# runs the backup through the docker group, without being root, does not read the
# snapshot itself (`tar_tem_sessao` would consider it empty and delete it). The
# snapshot must go through standard output and be created on the host, from the
# umask and owner of the caller. Nothing here really touches docker nor the CRM stack.
set -uo pipefail
unset COMPOSE_PROJECT_NAME

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KIT_DIR="$ROOT/hostgator-setup-kit"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
case "$WORK" in *"/data"*) echo "WORK ($WORK) colide com a troca de caminho do dublê" >&2; exit 2 ;; esac

FAILS=0
check() {  # check <description> <command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
modo() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }
modo_e() {  # modo_e <file> <expected mode>
  local m; m="$(modo "$1")"
  [ "$m" = "$2" ] || { printf '    %s: esperado %s, veio %s\n' "${1##*/}" "$2" "$m"; return 1; }
}
tar_legivel() { tar -tzf "$1" >/dev/null; }
nao_contem() { ! grep -qF -- "$2" "$1"; }

# ── docker's test double ───────────────────────────── ─────────────────────────────
export SESSOES="$WORK/volume-waha"
mkdir -p "$WORK/bin" "$SESSOES/noweb"
head -c 4096 /dev/urandom > "$SESSOES/noweb/waha.sqlite3"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -uo pipefail
case " $* " in *" run "*) ;; *) exit 0 ;; esac          # compose ps/inspect: nada a dizer
case " $* " in *" pg_dump "*) echo "-- dump"; exit 0 ;; esac
shift                                                     # "run"
declare -A monta=()
while [ $# -gt 0 ]; do
  case "$1" in
    --rm|-i) shift ;;
    -e|--network) shift 2 ;;
    -v) case "$2" in *:ro) ;; *) echo "dublê: montagem gravável '$2' — o que o contêiner (root) grava ali nasce root:root, ilegível para quem chamou sem ser root" >&2; exit 1 ;; esac
        m="${2%:ro}"; destino="${m##*:}"; origem="${m%:*}"
        case "$origem" in
          "$STORAGE_DIR") mkdir -p "$origem" ;; # -v cria a origem ausente no host
          /*) ;;
          *) origem="$SESSOES" ;; # volume nomeado
        esac
        monta["$destino"]="$origem"; shift 2 ;;
    --mount)
        case "$2" in
          type=bind,\"source=*\",target=/data,readonly) ;;
          *) echo "dublê: montagem dos anexos inválida ou gravável" >&2; exit 125 ;;
        esac
        origem="${2#type=bind,\"source=}"
        origem="${origem%\",target=/data,readonly}"
        origem="${origem//\"\"/\"}"
        [ -d "$origem" ] || { echo "bind source path does not exist: $origem" >&2; exit 125; }
        monta[/data]="$origem"; shift 2 ;;
    *) break ;;
  esac
done
shift                                                     # a imagem
cmd=()
for a in "$@"; do
  [ -n "${monta[/data]:-}" ] && a="${a//\/data/${monta[/data]}}"
  cmd+=("$a")
done
# O contêiner nasce com o umask da imagem, não o de quem chamou o docker.
( umask 022; "${cmd[@]}" )
STUB
chmod +x "$WORK/bin/docker"
PATH="$WORK/bin:$PATH"

# A false single-server installation: the three file types are output in a single backup.
PROJ="$WORK/root/Deskcomm CRM, cliente"
export STORAGE_DIR="$PROJ/.runtime/supabase/volumes/storage"
mkdir -p "$STORAGE_DIR/stub"
printf 'foto' > "$STORAGE_DIR/stub/anexo.jpg"
: > "$PROJ/docker-compose.prod.yml"
printf '%s\n' 'SINGLE_SERVER="1"' 'SUPABASE_DB_URL="postgresql://postgres:x@supabase-db:5432/postgres"' > "$PROJ/.env"

for mascara in 022 077; do
  echo "backup.sh chamado com umask $mascara:"
  rm -rf "$PROJ/backups"
  mkdir -p "$PROJ/backups"; chmod 755 "$PROJ/backups"   # the folder that an old backup left behind
  ( umask "$mascara"; cd "$PROJ" && bash "$KIT_DIR/backup.sh" ) > "$WORK/saida-$mascara.txt" 2>&1; rc=$?
  check "o backup termina bem" test "$rc" -eq 0
  [ "$rc" -eq 0 ] || sed 's/^/    | /' "$WORK/saida-$mascara.txt"
  check "a pasta backups/ é 700" modo_e "$PROJ/backups" 700
  for tipo in db-'*'.sql.gz waha-'*'.tgz storage-'*'.tgz; do
    arq="$(ls "$PROJ"/backups/$tipo 2>/dev/null | head -1 || true)"
    if [ -z "$arq" ]; then check "$tipo existe" false; continue; fi
    check "${tipo%%-*} é 600" modo_e "$arq" 600
  done
done

# Folder where `chmod` does not handle (CIFS/NFS, BACKUP_DIR customized):
# the backup is the step that update.sh requires before moving into
# production, and aborting here would take down the entire update because of
# the FOLDER mode — the files are already born 600. The backup follows and warns.
echo "backup.sh numa pasta que não aceita chmod:"
CHMOD_REAL="$(command -v chmod)"
mkdir -p "$WORK/bin-chmod"
cat > "$WORK/bin-chmod/chmod" <<STUB
#!/usr/bin/env bash
[ "\${!#}" = "$PROJ/backups" ] && { echo "chmod: Operation not permitted" >&2; exit 1; }
exec "$CHMOD_REAL" "\$@"
STUB
"$CHMOD_REAL" +x "$WORK/bin-chmod/chmod"
rm -rf "$PROJ/backups"; mkdir -p "$PROJ/backups"
( cd "$PROJ" && PATH="$WORK/bin-chmod:$PATH" bash "$KIT_DIR/backup.sh" ) > "$WORK/saida-chmod.txt" 2>&1; rc=$?
check "o backup termina bem" test "$rc" -eq 0
check "e avisa que a pasta ficou como estava" grep -qF "the folder stayed as it was" "$WORK/saida-chmod.txt"
arq="$(ls "$PROJ"/backups/waha-*.tgz 2>/dev/null | head -1 || true)"
if [ -n "$arq" ]; then check "a sessão do WhatsApp sai 600 mesmo assim" modo_e "$arq" 600; else check "waha-*.tgz existe" false; fi

echo 'origem dos anexos em uma instalação single-server:'
mv "$STORAGE_DIR" "$WORK/storage-com-anexo"
mkdir "$STORAGE_DIR"
( cd "$PROJ" && BACKUP_DIR="$WORK/backup-vazio" bash "$KIT_DIR/backup.sh" ) > "$WORK/saida-vazio.txt" 2>&1; rc=$?
check 'Storage existente e vazio: o backup termina bem' test "$rc" -eq 0
check 'Storage existente e vazio: o arquivo é um tar legível' tar_legivel "$WORK"/backup-vazio/storage-*.tgz

rmdir "$STORAGE_DIR"
( cd "$PROJ" && BACKUP_DIR="$WORK/backup-sem-storage" bash "$KIT_DIR/backup.sh" ) > "$WORK/saida-sem-storage.txt" 2>&1; rc=$?
check 'Storage ausente: o backup sai com erro' test "$rc" -ne 0
check 'Storage ausente: o backup não cria a origem vazia' test ! -e "$STORAGE_DIR"
check 'Storage ausente: o backup não publica snapshot dos anexos' test -z "$(find "$WORK/backup-sem-storage" -name '*storage-*.tgz*' -print)"
check 'Storage ausente: explica que o backup está incompleto' grep -qF 'this backup is NOT complete' "$WORK/saida-sem-storage.txt"
check 'Storage ausente: não anuncia conclusão' nao_contem "$WORK/saida-sem-storage.txt" '✓ backup completed'

# The other repository backup: scripts/backup-db.sh ("Backup diário"
# from docs/deploy-selfhost) calls the host's pg_dump, and the dump
# followed the caller's umask — in cron, 022 → 644, new folder 755.
echo "scripts/backup-db.sh chamado com umask 022:"
mkdir -p "$WORK/bin-pg"
cat > "$WORK/bin-pg/pg_dump" <<'STUB'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in --file=*) echo "-- dump" > "${a#--file=}" ;; esac; done
STUB
chmod +x "$WORK/bin-pg/pg_dump"
( umask 022; PATH="$WORK/bin-pg:$PATH" SUPABASE_DB_URL="postgresql://postgres:x@localhost:5432/postgres" \
    bash "$ROOT/scripts/backup-db.sh" "$WORK/dumps" ) > "$WORK/saida-db.txt" 2>&1; rc=$?
check "o backup termina bem" test "$rc" -eq 0
[ "$rc" -eq 0 ] || sed 's/^/    | /' "$WORK/saida-db.txt"
check "a pasta nova é 700" modo_e "$WORK/dumps" 700
arq="$(ls "$WORK"/dumps/deskcomm-*.dump 2>/dev/null | head -1 || true)"
if [ -n "$arq" ]; then check "o dump é 600" modo_e "$arq" 600; else check "deskcomm-*.dump existe" false; fi

[ "$FAILS" -eq 0 ] || { echo "✖ $FAILS falha(s)" >&2; exit 1; }
echo 'ok: backup.sh e backup-db.sh guardam banco, sessão do WhatsApp e anexos só para o dono, qualquer que seja o umask'
