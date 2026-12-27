#!/usr/bin/env bash
# Proof that `update.sh` finds `backup.sh` FROM KIT when it is
# invoked from ANOTHER directory — this is the defect in issue 1437.
#
#   bash tests/shell/update-of-outside-not-skips-the-backup.test.sh
#
# The defect: the "Backup de segurança (antes de mexer no banco)" step called
# `bash "$(dirname "$0")/backup.sh"`. The path is RELATIVE and the `enter_project`
# does `cd` BEFORE it, so `dirname "$0"` would be read from the
# PROJECT directory, not the kit directory. `bash` responded "No such file
# or directory", the script warned and continued updating WITHOUT the backup
# it promises — in every update, which is the impact reported in the issue.
#
# What is under test is WHERE update.sh looks for the backup: `backup.sh`'s
# test double records the `$0` that update.sh used, and the test turns red if
# this path is not the one in the kit (or if the file is not even executed).
# What `backup.sh` DOES has its own proof in tests/shell/waha-backup-volume.test.sh.
#
# The invocation is RELATIVE in purpose (`bash update.sh`, `bash deskcommcrm/...`):
# with the absolute path, `dirname "$0"` survives `cd` even with the defect
# in place, and this file would turn green measuring itself — it was the absolute
# path in the command of whoever opened the issue that hid the problem from him.
#
# Nothing here touches the machine of the person running it: `docker`,
# `crontab`, `flock`, `curl` and `uname` are duplicates, no container goes
# up, no real crontab is written, and the git repository is disposable (mktemp).
set -uo pipefail
# Git isolation: an inherited GIT_DIR (suite run from within a hook or a
# `rebase --exec`) overrides all `cd`/`git init` from the disposable repositories
# below and writes to the repository of the person running it. Clear the environment
# git local and gives the identity by environment: no test here measures the author.
unset $(git rev-parse --local-env-vars)
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.t

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# The namespace of the images published, read from the SOURCE (_common.sh) rather
# than repeated here: what these cases prove is independent of who publishes the images.
NS="$(sed -n 's/^IMG_NS="\(.*\)"$/\1/p' "$REPO_ROOT/hostgator-setup-kit/_common.sh" | head -1)"
[ -n "$NS" ] || { echo "não consegui ler IMG_NS de _common.sh"; exit 1; }
export NS

WORK="$(mktemp -d)"
# Range guard: with TMPDIR pointing to non-existent directory the
# `mktemp` above fails and WORK is EMPTY — then "$WORK/bin/docker" becomes /bin/docker
# and the test doubles below overwrite the binaries of the person running the machine (it
# happened once). Without your own sandbox there is no honest proof: stop before planting anything.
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
# `docker` doesn't go up at all: it records the call and responds to what the app actually
# responds to in healthcheck (general status `healthy` and the body in JSON). Without the
# test double, the suite would depend on a real Docker on the machine of the person running it.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case " $* " in
  *" imagetools inspect --raw "*) printf '%s' '{"schemaVersion":2,"manifests":[{"platform":{"os":"linux","architecture":"amd64"}}]}'; exit 0 ;;
  *" imagetools inspect --format "*) printf 'linux/amd64\n'; exit 0 ;;
  *" exec "*) printf 'healthy\n{"data":{"status":"healthy","version":"0.1.0","checks":{"supabase":{"status":"ok","latency_ms":12}}}}\n' ;;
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
# curl: no output from this file should touch the network (it is the agent's heartbeat,
# which is not under proof here).
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *ghcr.io/token*) printf '%s' '{"token":"teste"}' ;;
  *ghcr.io/v2/*) printf 200 ;;
  *) printf '{"data":{}}\n200' ;;
esac
STUB
# `uname -m` responds x86_64: _common.sh refuses, before any work, all update.sh
# that does not run on amd64 — and here it is the backup path that is under test,
# not the processor of the person running the suite. ARM refusal has its own
# proof (tests/shell/architecture-kit.test.sh); another use of uname goes to the real.
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf 'x86_64\n'; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
chmod +x "$WORK/bin/docker" "$WORK/bin/crontab" "$WORK/bin/flock" "$WORK/bin/curl" "$WORK/bin/uname"
export DOCKER_LOG="$WORK/docker.log" FAKE_CRONTAB="$WORK/crontab.txt"
export PATH="$WORK/bin:$PATH"

# ── Fixture ──────────────────────────────────────────────────────────────────
# One root per case: fixture shared between cases is like a leaky state turning
# false green. The two layouts below are REAL installations, and that's the difference
# among them who decides whether `dirname "$0"` survives enter_project's `cd`.

# montar_projeto <proj> — the project itself: compose, .env, baseline and
# a disposable git repo that FOLLOWS MAIN (HEAD ahead of the last published
# tag, the state of whoever just installed and receives an update notice).
montar_projeto() {
  local proj="$1"
  mkdir -p "$proj/supabase"
  printf 'select 1;\n' > "$proj/supabase/baseline.sql"
  printf 'services:\n  app:\n    image: \${APP_IMAGE:-x}\n' > "$proj/docker-compose.prod.yml"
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
    echo topo > topo.txt
    git add -A
    git commit --quiet -m "topo da main"
  ) >/dev/null 2>&1
}

# plantar_backup_duble <backup.sh> <marker> — replace the
# installed `backup.sh` with a test double recording the `$0` used by
# update.sh. The marker path is absolute (expanded here), so it
# appears only if backup actually runs — and shows WHERE it was looked up.
plantar_backup_duble() {
  local destino="$1" marca="$2"
  # Fixture never writes INSIDE the repo. If the stunt's path falls on
  # REPO_ROOT (kit copied as a symlink, for example), this test would
  # exchange the real `backup.sh` for a stunt at the checkout of whoever runs
  # it — including at the CI. It costs three lines and kills the entire class.
  case "$destino" in
    "$REPO_ROOT"/*) echo "recuso plantar o dublê dentro do repo: $destino"; exit 1 ;;
  esac
  cat > "$destino" <<STUB
#!/usr/bin/env bash
printf 'zero=%s\npwd=%s\n' "\$0" "\$PWD" > "$marca"
STUB
  chmod +x "$destino"
}

# kit INSIDE the project: <root>/deskcommcrm/hostgator-setup-kit
# (the way the update.sh header teaches, run from within the project).
montar_instalacao() {
  local raiz="$1" proj="$1/deskcommcrm"
  mkdir -p "$proj"
  cp -RL "$REPO_ROOT/hostgator-setup-kit" "$proj/"
  plantar_backup_duble "$proj/hostgator-setup-kit/backup.sh" "$raiz/marca-backup"
  montar_projeto "$proj"
}

# Kit AT THE ROOT of the installation and project in <root>/deskcommcrm — the layout of
# the issue report, which enter_project itself detects (`elif [ -f deskcommcrm/$COMPOSE
# ]; then cd deskcommcrm`). Here the operator runs `bash update.sh` from within
# root, then `$0` is just `update.sh` and `dirname "$0"` becomes "." — which, THEN
# from cd, it means "procure o backup.sh no PROJETO", which is the reported error.
montar_kit_na_raiz() {
  local raiz="$1" proj="$1/deskcommcrm"
  mkdir -p "$proj"
  cp -RL "$REPO_ROOT/hostgator-setup-kit/." "$raiz/"
  plantar_backup_duble "$raiz/backup.sh" "$raiz/marca-backup"
  montar_projeto "$proj"
}

# rodar_de <cwd> <path of update.sh> <output> → status in RC `< /dev/null` is not
# decoration: without a terminal on stdin, the failed backup path calls `die`
# instead of opening the `read -p` of whoever types "sim" — this is how the suite
# runs on the CI and on the agent, and avoids getting stuck waiting for a response.
rodar_de() {
  local cwd="$1" caminho="$2" saida="$3"
  RC=0
  ( cd "$cwd" && bash "$caminho" --to v0.9.0 --force ) > "$saida" 2>&1 < /dev/null || RC=$?
}

echo '── 1. Kit na raiz, `bash update.sh` dali: o layout e a invocação do relato'
# It is the invocation that produces the issue message, letter by letter: with `$0` being
# only `update.sh`, `dirname "$0"` becomes "." and, after the CD, "./backup.sh" is
# searched in the PROJECT directory — where the kit's backup.sh is never found.
R1="$WORK/caso1"; mkdir -p "$R1"; montar_kit_na_raiz "$R1"
OUT1="$WORK/saida1.txt"
rodar_de "$R1" update.sh "$OUT1"; RC1="$RC"
check "o backup.sh do kit foi EXECUTADO (a marca é dele)" test -f "$R1/marca-backup"
check "e procurado NO KIT, não no diretório do projeto" \
  grep -q "^zero=$R1/backup\.sh$" "$R1/marca-backup"
check "o kit anunciou o backup feito" grep -qF "✓ backup done" "$OUT1"
check "a saída não tem o \"No such file or directory\" do relato" \
  nao_contem "No such file or directory" "$OUT1"
check "e nem o aviso de que a atualização seguiu sem backup" \
  nao_contem "backup failed" "$OUT1"

echo '── 2. Do diretório de cima, `bash deskcommcrm/hostgator-setup-kit/update.sh`'
# The form of the update.sh header, executed from the top directory: after
# the cd of enter_project the relative path starts to point inside itself.
R2="$WORK/caso2"; mkdir -p "$R2"; montar_instalacao "$R2"
OUT2="$WORK/saida2.txt"
rodar_de "$R2" deskcommcrm/hostgator-setup-kit/update.sh "$OUT2"; RC2="$RC"
check "o backup.sh do kit foi EXECUTADO (a marca é dele)" test -f "$R2/marca-backup"
check "e procurado NO KIT, não no diretório do projeto" \
  grep -q "^zero=$R2/deskcommcrm/hostgator-setup-kit/backup\.sh$" "$R2/marca-backup"
check "o kit anunciou o backup feito" grep -qF "✓ backup done" "$OUT2"
check "a saída não tem o \"No such file or directory\" do relato" \
  nao_contem "No such file or directory" "$OUT2"
check "e nem o aviso de que a atualização seguiu sem backup" \
  nao_contem "backup failed" "$OUT2"

echo '── 3. Do projeto, `bash hostgator-setup-kit/update.sh`: o jeito que sempre funcionou'
# This is the way the review used it, and it's the reason why the defect was
# missed: here enter_project's `cd` DOES NOT change the current directory, so
# the relative path was still valid. It is clear that it has not regressed —
# and that the path used now is ABSOLUTE: the brand keeps the entire `$0`, and
# with the defect in place it would only bring `hostgator-setup-kit/backup.sh`.
R3="$WORK/caso3"; mkdir -p "$R3"; montar_instalacao "$R3"
OUT3="$WORK/saida3.txt"
rodar_de "$R3/deskcommcrm" hostgator-setup-kit/update.sh "$OUT3"; RC3="$RC"
check "o backup.sh do kit foi EXECUTADO (a marca é dele)" test -f "$R3/marca-backup"
check "e procurado NO KIT" \
  grep -q "^zero=$R3/deskcommcrm/hostgator-setup-kit/backup\.sh$" "$R3/marca-backup"
check "o kit anunciou o backup feito" grep -qF "✓ backup done" "$OUT3"

printf '\nstatus: caso1=%s caso2=%s caso3=%s\n' "$RC1" "$RC2" "$RC3"
if [ "$FAILS" -eq 0 ]; then echo "OK — todas as provas passaram."; else echo "FALHOU — $FAILS prova(s)."; fi
exit $((FAILS > 0))
