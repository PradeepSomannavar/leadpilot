#!/usr/bin/env bash
# ── #1778 — unsupported architecture guard only considers REAL installation ───────────────────────
#
# THE DEFECT, and why the #1775 test couldn't catch it:
#
#   #1775 separated NEW installations (reject non-x86_64)
#   from EXISTING installations (warn, then continue to local
#   build). The "existente" criterion inspected the DIRECTORY
#   — compose AND an `.env` — so `install.sh --yes` on an
#   unsupported VPS with a populated `.env` (copied, automated,
#   or left by an interrupted run) passed as existing and
#   built images on the VPS. This uses install.sh's existing
#   local-build path (around line 2209), so it is not a security
#   risk: the defect is failing to reject NEW installations on
#   unsupported architectures, exactly what #1042's guard prevents.
#
#   The #1775 test couldn't see this because his fixture
#   (`montar_instalacao`) represents an installation that HAS ALREADY PASSED
#   install.sh: for that test, "tem compose e tem `.env`" and "é instalação real"
#   are the SAME thing. That's why this file was born: to separate the two, and
#   give the pair `.env`-no-more a name that the guard treats as a NEW installation.
#
# WHAT THIS FILE PROVES, AND WHAT IT DOESN’T PROVE:
#
#   Proof that the guard decides by what the installation LEFT (marker, project
#   container, Supabase single-server container) and not by what arrived ready in the
#   folder: with `.env` and nothing installed, riscv64 is refused with the refusal of
#   #1042. It proves that the three real installation signals continue to pass, that
#   the container filter is by PROJECT (that of another installation on the same VPS
#   is not valid), that an unavailable `docker` does not become an invented
#   installation, and that in x86_64 `docker` is not even called — the guard didn't ask anything.
#
#   It DOESN'T prove anything on a VPS with an unsupported architecture: `uname` and
#   `docker` are doubles, the directory is disposable (mktemp) and no container goes
#   up. What is proven is the DECISION of the custody, which is where the criterion lives.
#
#   bash tests/shell/guard-arm-only-considers-installation-real.test.sh
set -uo pipefail
# Git isolation: an inherited GIT_DIR (suite run from within a
# hook or a `rebase --exec`) overrides all `cd`/`git init` from the
# disposable directories below. No tests here measure the git author.
unset $(git rev-parse --local-env-vars 2>/dev/null) 2>/dev/null
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.t

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
COMMON="$REPO_ROOT/hostgator-setup-kit/_common.sh"

WORK="$(mktemp -d)"
# Range guard: with TMPDIR pointing to non-existent directory the
# `mktemp` above fails and WORK is EMPTY — then "$WORK/bin/docker" becomes /bin/docker
# and the double below overwrites the binary of the machine running the suite.
if [ -z "$WORK" ] || [ ! -d "$WORK" ] || [ "$WORK" = / ]; then
  echo "abortado: mktemp -d não devolveu um sandbox (WORK='$WORK') — TMPDIR inválido?" >&2
  exit 1
fi
trap '[ "${DK_KEEP:-0}" = 1 ] || rm -rf "$WORK"' EXIT

REAL_UNAME="$(command -v uname)"
FAILS=0
TOTAL=0
check() {  # check <description> <check command...>
  TOTAL=$((TOTAL + 1))
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
nao_contem() { ! grep -q -- "$1" "$2"; }   # nao_contem <text> <file>

# ── test doubles ───────────────────────────────── ──────────────────────────────────
mkdir -p "$WORK/bin"
# `uname -m` is the architecture that the case
# chooses; the rest of `uname` goes to true binary.
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf '%s\n' "\${FAKE_ARCH:-riscv64}"; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
# `docker` responds to the ONLY command the guard makes: `ps -a -q --filter
# label=com.docker.compose.project=<name>`. The test double returns an id when the name
# request is in the list of PROJECTS WITH CONTAINER, and empty when it
# is not — including when the requested name is that of another
# installation's project, which is the case 7. Every call goes to the log,
# for the test to prove that in x86_64 the guard DIDN'T ASK anything (case 8).
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
n="$*"
projeto="${n##*com.docker.compose.project=}"
projeto="${projeto%% *}"
for p in ${PROJETOS_COM_CONTAINER:-}; do
  [ "$p" = "$projeto" ] && { printf 'c0ffee1234\n'; exit 0; }
done
exit 0
STUB
# The assertion in the 8 case needs to prove that the guard did NOT
# talk to Docker, and not just that the log was empty: the stub records
# one line per call, so "nenhuma linha" and "nenhuma consulta ao projeto"
# are the same thing here. The `label=com.docker.compose.project` is
# what distinguishes the guard query from any other line a stub could write.
docker_falou_com_o_docker() { grep -q 'com.docker.compose.project' "$DOCKER_LOG" 2>/dev/null; }
# `check` runs the command with "${@:2}", and a `!` dropped there becomes a command name
# instead of negation — hence the inversion lives in its own function.
docker_nao_falou() { ! docker_falou_com_o_docker; }
chmod +x "$WORK/bin/uname" "$WORK/bin/docker"
export DOCKER_LOG="$WORK/docker.log"
export PATH="$WORK/bin:$PATH"

# ── Fixture ──────────────────────────────────────────────────────────────────
# A folder that looks like an installation: compose + `.env`. What changes
# between cases is the rest — the marker, the containers, and whether
# `.env` exists. The project name that Compose would derive from the folder
# is `deskcommcrm` (basename), and that's what the `docker` double responds to.
montar_pasta() {  # montar_pasta <directory> [1=com .env]
  local d="$1" sem_env="${2:-0}"
  mkdir -p "$d"
  printf 'services:\n  app:\n    image: x\n' > "$d/docker-compose.prod.yml"
  [ "$sem_env" = 1 ] && return 0
  cat > "$d/.env" <<ENV
APP_IMAGE=x
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
ENV
  chmod 600 "$d/.env"
}

# roda_guarda <working directory> <arch> <projects with container...> → rc Loads
# the `_common.sh` with the NAME of whoever sourced it, because that is the name
# that the guard gives (`BASH_SOURCE[1]`): without it the guard will not run. The
# decision is read from `instalacao_real_do_kit_aqui`, which is where the criterion
# lives, and the REFUSE is proven by the rc and the text of #1042 — the same proof as
# `tests/shell/architecture-kit.test.sh`, with the NEW installation loaded from `.env`.
guarda() {  # guarda <directory> <arch> [projects with container...]
  local d="$1" arch="$2"; shift 2
  # The log is reset between the helper's two passes: the first measures
  # `instalacao_real_do_kit_aqui` (which calls docker) and the second
  # measures `verificar_arquitetura_do_kit` (which, in amd64, cannot call).
  # Without `: >` in the middle, the first pass query would still be in the
  # log when the 8 case assertion reads, and the case would say that the
  # guard spoke to Docker at x86_64 — which is the defect, not what happens.
  : > "$DOCKER_LOG"
  ( cd "$d" && \
    env FAKE_ARCH="$arch" PROJETOS_COM_CONTAINER="$*" \
      bash -c '. "$0"
               if instalacao_real_do_kit_aqui; then echo REAL; else echo NOVA; fi' "$COMMON" \
  ) > "$WORK/veredito.txt" 2>"$WORK/guarda.err"
  # The rc is that of the complete GUARD VERIFICATION (which comes out 1 upon refusal), and
  # not that of `bash -c` above: the guard is the one who responds if the installation exists.
  : > "$DOCKER_LOG"
  ( cd "$d" && env FAKE_ARCH="$arch" PROJETOS_COM_CONTAINER="$*" \
      bash -c 'set -- "$0"; . "$1"
               verificar_arquitetura_do_kit' "$COMMON" install.sh \
  ) > "$WORK/guarda.out" 2>&1
  RC=$?
  VEREDITO="$(cat "$WORK/veredito.txt")"
  SAIDA="$(cat "$WORK/guarda.out")"
}
# The name Compose would derive from the directory. Read it from the
# `docker` test double instead of duplicating it here: if the formula
#changes, the test still measures the _installation_, not an outdated constant.
nome_derivado() { basename "$1" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-'; }

# ─────────────────────────────────────────────────────────────────────────────
echo '── 1. A DEFÉITO DA #1778: .env preenchido + NADA instalado é instalação'
echo '      NOVA, e riscv64 é recusada com a recusa do #1042'
# The report's recipe: `install.sh --yes` on a VPS with an unsupported
# architecture and NEW installation whose `.env` came ready (copied from another
# machine, generated by automation, or left for a round that stopped in the
# middle). Compose and `.env` are there — which was enough. The result must be REFUSE,
# with the text of #1042, and without the wording of the existing installation notice.
R1="$WORK/caso1"; mkdir -p "$R1"; montar_pasta "$R1/deskcommcrm" 0
guarda "$R1" riscv64
check ".env + compose e NADA instalado → a instalação NÃO é real" \
  test "$VEREDITO" = NOVA
check "e riscv64 é recusada (rc=$RC, e != 0)" test "$RC" -ne 0
check "a recusa é a do #1042 (orienta a VPS suportada)" \
  grep -qF 'Use an x86_64/amd64 or ARM64/aarch64 VPS' "$WORK/guarda.out"
check "a recusa diz qual arquitetura foi encontrada" \
  grep -q 'riscv64' "$WORK/guarda.out"
check "e NÃO diz que a instalação já existe (o aviso do #1775)" \
  nao_contem 'this installation ALREADY EXISTS' "$WORK/guarda.out"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 2. OS TRÊS SINAIS DE INSTALAÇÃO REAL CONTINUAM PASSANDO (#1775 intacto)'
# The obligatory counterbalance: what #1775 fixed cannot be undone. Without this
# section, a fix that refused EVERYTHING on unsupported architecture would also be green.
R2="$WORK/caso2"; mkdir -p "$R2"; montar_pasta "$R2/deskcommcrm" 0
marcar_instalacao() {  # marcar_instalacao <directory> [version]
  printf 'instalado_em=2026-09-27T00:00:00Z\nversao=%s\n' "${2:-0.9.0}" \
    > "$1/.deskcomm-instalado"
  chmod 600 "$1/.deskcomm-instalado"
}
# 2a. The marker, which install.sh records with the stack in the air. It is
# the strongest signal: the installation itself wrote that it has finished.
marcar_instalacao "$R2/deskcommcrm"
guarda "$R2" riscv64
check "o marcador .deskcomm-instalado → a instalação é real" test "$VEREDITO" = REAL
check "e riscv64 passa pela guarda (rc=$RC, e == 0)" test "$RC" -eq 0
check "com o aviso de que a instalação já existe, e não com a recusa" \
  grep -qF 'this installation ALREADY EXISTS' "$WORK/guarda.out"
check "e a recusa do #1042 NÃO aparece" \
  nao_contem 'Use an x86_64/amd64 or ARM64/aarch64 VPS' "$WORK/guarda.out"

# 2b. The project container, which is the case for those who installed a previous
# version and therefore do not have a marker. It needs to be the project container
# for THIS installation — hence the derived name of the folder, not just any name.
R2B="$WORK/caso2b"; mkdir -p "$R2B"; montar_pasta "$R2B/deskcommcrm" 0
guarda "$R2B" riscv64 "$(nome_derivado "$R2B/deskcommcrm")"
check "contêiner do projeto DESTA instalação → é real" test "$VEREDITO" = REAL
check "e riscv64 passa pela guarda (rc=$RC, e == 0)" test "$RC" -eq 0
check "com o aviso de instalação existente" grep -qF 'this installation ALREADY EXISTS' "$WORK/guarda.out"

# 2c. The Supabase single-server container, which single-server mode creates with the
# suffix `-supabase` in the project name. Without this signal, anyone who installed on a
# single-server would be rejected from a VPS with an unsupported architecture — a new regression.
R2C="$WORK/caso2c"; mkdir -p "$R2C"; montar_pasta "$R2C/deskcommcrm" 0
guarda "$R2C" riscv64 "$(nome_derivado "$R2C/deskcommcrm")-supabase"
check "contêiner do Supabase single-server → é real" test "$VEREDITO" = REAL
check "e riscv64 passa pela guarda (rc=$RC, e == 0)" test "$RC" -eq 0

# 2d. `.env`'s COMPOSE_PROJECT_NAME dictates the derived name of the folder, and
# the guard has to look for what the containers actually carry. A second
# installation on the same VPS (the recipe for the kit itself for those who want two)
# names the project `.env` precisely so as not to compete for the park with the other.
R2D="$WORK/caso2d"; mkdir -p "$R2D"; montar_pasta "$R2D/deskcommcrm" 0
printf 'COMPOSE_PROJECT_NAME=deskcommcrm-2\n' >> "$R2D/deskcommcrm/.env"
guarda "$R2D" riscv64 "deskcommcrm-2"
check "COMPOSE_PROJECT_NAME do .env manda sobre o nome da pasta → é real" \
  test "$VEREDITO" = REAL
check "e riscv64 passa pela guarda (rc=$RC, e == 0)" test "$RC" -eq 0

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 3. O QUE NÃO É PROVA DE INSTALAÇÃO: os contêineres errados e o Docker'
echo '      que não respondeu'
# Here is the other half of the defect. A `docker ps` that responds with the
# container of ANOTHER program does not prove that THIS project was installed
# — and the VPS of those who already have a WordPress is the rule, not the
# exception. Without the filter by project, any VPS with Docker becomes
# "instalação existente" and the rejection of #1042 ceases to exist over any `docker ps`.
R3="$WORK/caso3"; mkdir -p "$R3"; montar_pasta "$R3/deskcommcrm" 0
guarda "$R3" riscv64 "wordpress_app_pljr imobplus-server-app-1 traefik"
check "contêiner de OUTRO programa na mesma VPS → a instalação NÃO é real" \
  test "$VEREDITO" = NOVA
check "e riscv64 é recusada (rc=$RC, e != 0)" test "$RC" -ne 0
check "a recusa é a do #1042" grep -qF 'Use an x86_64/amd64 or ARM64/aarch64 VPS' "$WORK/guarda.out"

# A `docker` that does not respond (daemon stopped, without permission on the
# socket) returns empty, and empty is "não achei" — the response that says
# REFUSE. We simulate unavailable socket: on hosts with Docker installed in
# /usr/bin, PATH=/usr/bin:/bin alone does not remove it and this test could ask the
# real daemon. The opposite would be guessing installation from a Docker who didn't speak.
R3B="$WORK/caso3b"; mkdir -p "$R3B"; montar_pasta "$R3B/deskcommcrm" 0
guarda "$R3B" riscv64
: > "$DOCKER_LOG"
( cd "$R3B" && env -i PATH="/usr/bin:/bin" HOME="${HOME:-/root}" FAKE_ARCH=riscv64 \
    DOCKER_HOST=unix:///tmp/deskcomm-teste-socket-inexistente.sock \
    bash -c '. "$0"
             if instalacao_real_do_kit_aqui; then echo REAL; else echo NOVA; fi' "$COMMON" \
) > "$WORK/sem-docker.txt" 2>&1
check "sem daemon Docker, a instalação NÃO é inventada" \
  grep -q '^NOVA$' "$WORK/sem-docker.txt"

# Without `.env` there's not even a project name to look for — and the
# folder isn't even an installation. The guard shouldn't even call docker here.
R3C="$WORK/caso3c"; mkdir -p "$R3C"; montar_pasta "$R3C/deskcommcrm" 1
guarda "$R3C" riscv64 "$(nome_derivado "$R3C/deskcommcrm")"
check "sem .env (e com contêiner do projeto lá) → a instalação NÃO é real" \
  test "$VEREDITO" = NOVA
check "e riscv64 é recusada (rc=$RC, e != 0)" test "$RC" -ne 0
check "e o docker nem é chamado sem .env" docker_nao_falou

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 4. x86_64: A GUARDA CONTINUA NÃO PERGUNTANDO NADA'
# In amd64 the verdict is `amd64` before looking at the disk,
# and the guard should not touch Docker to find out.
# `test:shell` runs on an Apple Silicon Mac, so this case is what
# prevents the suite from depending on the processor of whoever runs it.
R4="$WORK/caso4"; mkdir -p "$R4"; montar_pasta "$R4/deskcommcrm" 0
guarda "$R4" x86_64
check "em x86_64 a guarda atravessa (rc=$RC, e == 0)" test "$RC" -eq 0
check "em x86_64 a guarda NÃO chama o docker (nem disco, nem contêiner)" \
  docker_nao_falou
check "em x86_64 não sai nem recusa nem aviso sobre arquitetura" \
  nao_contem 'architecture' "$WORK/guarda.out"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 5. A FÓRMULA DO NOME: a cópia do guard bate com nome_do_projeto_compose'
# The guard repeats the project name formula instead of calling the function,
# because it runs at the TOP of `_common.sh`, before it exists. This repetition is
# a debt: if the two diverge, the guard stops finding the container of those who
# ALREADY HAVE an installation and refuses to recover #1775 again. This case measures
# both side by side, with the folders that the kit itself already uses as an example.
(
  . "$COMMON" 2>/dev/null
  for pasta in deskcommcrm _deskcomm -deskcomm _-_crm _123 CRM-production meu_crm-2; do
    dir="$WORK/nome/$pasta"; mkdir -p "$dir"
    printf 'x\n' > "$dir/docker-compose.prod.yml"; : > "$dir/.env"
    printf '%s %s %s\n' "$pasta" "$(nome_do_projeto_compose "$dir")" \
      "$(nomes_do_projeto_da_instalacao "$dir" | tr '\n' ',')"
  done
) > "$WORK/nomes.txt" 2>&1
while read -r pasta esperado derivados; do
  check "«${pasta}»: o guard deriva «${esperado}» como nome_do_projeto_compose" \
    test "$derivados" = "$esperado,"
done < "$WORK/nomes.txt"

# An COMPOSE_PROJECT_NAME outside of what Compose accepts is ignored,
# and the folder derivative remains in the list: an invalid name
# cannot cause the guard to look for something that Docker will never call.
R5="$WORK/caso5"; mkdir -p "$R5"; montar_pasta "$R5/deskcommcrm" 0
printf 'COMPOSE_PROJECT_NAME=CRM Inválido/Não\n' >> "$R5/deskcommcrm/.env"
N5="$(
  . "$COMMON" 2>/dev/null
  nomes_do_projeto_da_instalacao "$R5/deskcommcrm" | tr '\n' ','
)"
check "um COMPOSE_PROJECT_NAME inválido é ignorado (resta o nome derivado: $N5)" \
  test "$N5" = "$(nome_derivado "$R5/deskcommcrm"),"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 6. O MARCADOR: o install.sh grava, e a guarda lê o que ele diz'
# The marker is the sign that install.sh starts to write. Both halves matter:
# that it LEAVES with the stack in the air (and not before, nor when the app
# did not respond), and that the guard recognizes the file. Writing is measured
# by FUNCTION, isolated from the rest of the installer (which requires root,
# Docker and a database): what changes from one side to the other is the directory.
R6="$WORK/caso6"; mkdir -p "$R6"; montar_pasta "$R6/deskcommcrm" 0
(
  PROJECT_DIR="$R6/deskcommcrm" bash -c '. "$0"; marcar_instalacao_feita 0.9.0' "$COMMON"
) >/dev/null 2>&1
check "marcar_instalacao_feita grava o arquivo na raiz da instalação" \
  test -f "$R6/deskcommcrm/.deskcomm-instalado"
check "e o arquivo registra a versão que subiu" \
  grep -q '^versao=0.9.0$' "$R6/deskcommcrm/.deskcomm-instalado"
check "e registra quando (ISO-8601 em UTC, para o log do dono)" \
  grep -qE '^instalado_em=[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$' \
    "$R6/deskcommcrm/.deskcomm-instalado"
check "e nasce com o mesmo rigor do .env (600), que é onde ele mora" \
  test "$(stat -c '%a' "$R6/deskcommcrm/.deskcomm-instalado" 2>/dev/null || stat -f '%Lp' "$R6/deskcommcrm/.deskcomm-instalado" 2>/dev/null)" = 600
# And the guard recognizes him from the file, without asking Docker anything.
: > "$DOCKER_LOG"
(
  cd "$R6" && bash -c '. "$0"
                  if instalacao_real_do_kit_aqui; then echo REAL; else echo NOVA; fi' "$COMMON"
) > "$WORK/caso6.txt" 2>&1
check "a guarda reconhece o marcador sem chamar o docker" \
  grep -q '^REAL$' "$WORK/caso6.txt"
check "e de fato não chamou o docker" docker_nao_falou

# install.sh records the marker ONLY with the healthy app, and the two
# "recomeçar" recipes erase it together with `.env`. A marker left over after
# taking down everything would make the guard lie about an installation that
# no longer exists — the same class of defect that this repair came to remove.
check "o install.sh só grava o marcador quando o app está saudável" \
  grep -qE 'if \[ "\$\{APP_SAUDAVEL:-0\}" = 1 \]; then' "$REPO_ROOT/hostgator-setup-kit/install.sh"
check "e a receita de 'recomeçar' apaga o marcador junto com o .env" \
  grep -q 'rm -f .env ${MARCA_INSTALACAO_NOME' "$REPO_ROOT/hostgator-setup-kit/install.sh"
check "e o painel de recuperação do install.sh também o apaga" \
  grep -q 'rm -f \${MARCA_INSTALACAO_NOME' "$REPO_ROOT/hostgator-setup-kit/install.sh"
check "e o marcador está no .gitignore (estado da VPS, não do repositório)" \
  grep -qx '.deskcomm-instalado' "$REPO_ROOT/.gitignore"
# update.sh also records, with the healthy app. After this fix, a NEW installation
# on an unsupported architecture is rejected — so every installation on that
# architecture that exists came from before and has NO marker; the only sign of it
# would be the container, and a `down` without `-v` (or a `prune`) would cause it to
# be rejected as new, the same defect as #1775. Saving to update closes this from the
# next update. The proof is the ORDER: the recording lives within the healthy app block.
check "o update.sh grava o marcador só depois de o app voltar saudável" \
  awk '/^if \[ -n "\$ok" \]; then$/{d=1; next} d && /^(else|elif|fi)/{exit} d && /marcar_instalacao_feita/{achou=1; exit} END{exit !achou}' \
    "$REPO_ROOT/hostgator-setup-kit/update.sh"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 7. O NOME ANTIGO FOI REMOVIDO: nada chama mais o critério do .env'
# `instalacao_do_kit_ja_existe` was the criterion function of
# `main` (compose + `.env`). If it had been left in the file,
# the next guard repair would mistakenly use it again — and
# the defect would return without any visible change in the diff.
check "a função do critério antigo (compose + .env) não existe mais" \
  bash -c '! grep -q "^instalacao_do_kit_ja_existe()" "$0"' "$COMMON"
check "e ninguém no kit a chama" \
  bash -c '! grep -rq "instalacao_do_kit_ja_existe" hostgator-setup-kit/' "$REPO_ROOT"

printf '\nprovas: %d vermelho(s) de %d\n' "$FAILS" "$TOTAL"
if [ "$FAILS" -eq 0 ]; then
  echo "OK — a guarda só considera instalação real (#1778) e o caminho de recuperação do #1775 continua aberto."
else
  echo "FALHOU — $FAILS prova(s)."
fi
exit $((FAILS > 0))
