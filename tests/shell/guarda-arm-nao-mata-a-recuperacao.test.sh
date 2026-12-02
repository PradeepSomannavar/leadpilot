#!/usr/bin/env bash
# ── #1266 — guarding #1042 cannot kill #1060/#1143 recovery ─────
#
# THE DEFECT, and why the two tests that already existed did not catch it:
#
#   The architecture guard (#1042) ran at the TOP of `source
#   _common.sh`, invoking `exit 1` whenever `uname -m` was
#   not a published architecture. Local-build recovery
#   (#1060/#1143, `construir_aqui_e_subir` + the
#   `docker-compose.build.yml` overlay) runs much LATER in
#   update.sh. Both changes passed their ISOLATED tests —
#   `arquitetura-kit.test.sh` proves rejection; no test ran
#   `update.sh` end to end with an unpublished `uname`. Together,
#   rejection terminated the script immediately and made recovery
#   unreachable: users with EXISTING working installations on that
#   architecture could never run `update.sh` again, without any indication.
#
# WHAT THIS FILE PROVES, AND WHAT IT DOESN’T PROVE:
#
#   It proves that with `uname -m` = riscv64 (architecture not yet published)
#   and an installation that ALREADY EXISTS (compose + `.env`), `update.sh`
#   REACHES the recovery path: `docker compose -f docker-compose.build.yml
#   build` is executed and the update ends with the CRM up and running. It also
#   proves that a NEW installation in riscv64 continues to be rejected with the
#   current message, ARM64 new is accepted and x86_64 has not changed anything.
#
#   It DOESN'T prove anything on a real VPS: `docker`, `curl`,
#   `crontab`, `psql` and `uname` are duplicates, the git
#   repository is disposable (mktemp) and no container goes up. What is
#   proven is the SCRIPT PATH, which is where the two changes intersect.
#
#   bash tests/shell/guarda-arm-nao-mata-a-recuperacao.test.sh
set -uo pipefail
# Git isolation: an inherited GIT_DIR (suite run from within a hook or a
# `rebase --exec`) overrides all `cd`/`git init` from the disposable repositories
# below and writes to the repository of the person running it. Clear the environment
# git local and gives the identity by environment: no test here measures the author.
unset $(git rev-parse --local-env-vars)
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.t

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
# The published image namespace, read from the SOURCE (_common.sh) rather than
# repeated here: what this file measures is independent of who publishes the images.
NS="$(sed -n 's/^IMG_NS="\(.*\)"$/\1/p' "$REPO_ROOT/hostgator-setup-kit/_common.sh" | head -1)"
[ -n "$NS" ] || { echo "não consegui ler IMG_NS de _common.sh"; exit 1; }
export NS

WORK="$(mktemp -d)"
# Range guard: with TMPDIR pointing to non-existent directory the
# `mktemp` above fails and WORK is EMPTY — then "$WORK/bin/docker" becomes
# /bin/docker and the doubles below overwrite the binaries of the machine running
# it. Without your own sandbox there is no honest proof: stop before planting anything.
if [ -z "$WORK" ] || [ ! -d "$WORK" ] || [ "$WORK" = / ]; then
  echo "abortado: mktemp -d não devolveu um sandbox (WORK='$WORK') — TMPDIR inválido?" >&2
  exit 1
fi
trap '[ "${DK_KEEP:-0}" = 1 ] || rm -rf "$WORK"' EXIT

REAL_UNAME="$(command -v uname)"
FAILS=0
check() {  # check <description> <check command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}
nao_contem() { ! grep -q -- "$1" "$2"; }  # nao_contem <text> <file>

# ── test doubles ───────────────────────────────── ──────────────────────────────────
mkdir -p "$WORK/bin"
# `docker` is the entire theater of this event. He:
#   * logs EVERY call to $DOCKER_LOG (that's why it is proven that the
#     local build overlay was REALLY invoked, not that the message appeared);
#   * CAUSES `pull` and `up -d` of PUBLISHED IMAGES to FAIL when
#     architecture has no manifest — it is the "no
#     matching manifest" that #1143 exists to fix,
#     reproduced by the OUTPUT code, never by English text;
#   * makes OVERLAY's `build` and `up -d` (`-f docker-compose.build.yml`)
#     succeed, because that's what `construir_aqui_e_subir` requires to
#     follow: the images built here are on disk and the overlay brings
#     `pull_policy: never`, so the second `up` uploads what was built;
#   * responds 'healthy' to the app probe, for update.sh to close successfully.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
# O WAHA que o compose vai puxar: o ambiente vence o .env no compose.
case " $* " in *" pull"*) printf 'ambiente WAHA_IMAGE=%s\n' "${WAHA_IMAGE:-}" >> "$DOCKER_LOG" ;; esac
case " $* " in
  *" imagetools inspect --raw "*) printf '%s' '{"schemaVersion":2,"manifests":[{"platform":{"os":"linux","architecture":"amd64"}},{"platform":{"os":"linux","architecture":"arm64"}}]}'; exit 0 ;;
  *" imagetools inspect --format "*) printf 'linux/amd64\nlinux/arm64\n'; exit 0 ;;
  # O overlay de build local: build e up são sucesso por definição aqui, e é a
  # diferença entre as DUAS chamadas de `up -d` que o update.sh faz.
  *" -f docker-compose.build.yml "*) exit 0 ;;
esac
# Sem imagem publicada para a arquitetura desta VPS, o pull e o up falham.
# `ARM_SEM_IMAGEM` é o interruptor: em x86_64 o pull funciona, e é por isso que
# o caso de amd64 prova que aquele caminho não mudou.
if [ "${ARM_SEM_IMAGEM:-0}" = 1 ]; then
  case " $* " in
    *" pull"*|*" up -d"*) exit 1 ;;
  esac
fi
case " $* " in
  *" exec "*) printf 'healthy\n{"data":{"status":"healthy","version":"0.9.0","checks":{"supabase":{"status":"ok","latency_ms":12}}}}\n' ;;
esac
exit 0
STUB
# `crontab` stores the table in a file: update.sh installs the agent line at the
# end, and writing to the real crontab of whoever runs the suite is not acceptable.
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
# curl: update.sh requests the latest release from GitHub. The answer has to be
# the SAME JSON that the API returns, with the tag that the fixture has —
# otherwise `ultima_release_estavel` finds nothing and the script dies for another reason.
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *ghcr.io/token*) printf '%s' '{"token":"teste"}' ;;
  *ghcr.io/v2/*) printf 200 ;;
  *) printf '{"tag_name":"v0.9.0"}' ;;
esac
STUB
# `uname -m` is the ARCHITECTURE that the test chooses, and is the
# only dubbed use: the rest of `uname` goes to the real binary.
# The custody of #1042 and the new verdict (#1266) read exactly this.
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf '%s\n' "\${FAKE_ARCH:-x86_64}"; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
# `docker compose` is what the kit calls it; and `psql` never gets to run
# because the fixture's baseline is a SELECT — but the double exists so that,
# if it ever arrives, it doesn't go to the database of whoever runs the suite.
cat > "$WORK/bin/psql" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$WORK/bin/docker" "$WORK/bin/crontab" "$WORK/bin/flock" "$WORK/bin/curl" "$WORK/bin/uname" "$WORK/bin/psql"
export DOCKER_LOG="$WORK/docker.log" FAKE_CRONTAB="$WORK/crontab.txt"
export PATH="$WORK/bin:$PATH"

# ── Fixture ──────────────────────────────────────────────────────────────────
# A REAL installation of the kit: the kit within the project, compose,
# `.env`, baseline, and a disposable git repo with a published tag.
# `com_env` = 1 is the installation that ALREADY EXISTS (the case of the
# issue); `com_env` = 0 is the NEW installation, in which the clone does not yet
# have any `.env` — which is how install.sh gets to `source _common.sh` in practice.
montar_instalacao() {  # montar_instalacao <root> <0|1 without .env> [WAHA_IMAGE]
  local raiz="$1" sem_env="${2:-0}" waha="${3:-devlikeapro/waha:latest-2026.7.2}" proj="$1/deskcommcrm"
  mkdir -p "$proj"
  cp -RL "$REPO_ROOT/hostgator-setup-kit" "$proj/"
  mkdir -p "$proj/supabase"
  printf 'select 1;\n' > "$proj/supabase/baseline.sql"
  printf 'services:\n  app:\n    image: \${APP_IMAGE:-x}\n' > "$proj/docker-compose.prod.yml"
  if [ "$sem_env" = 0 ]; then
    cat > "$proj/.env" <<ENV
APP_IMAGE=${NS}/deskcommcrm:0.9.0
APP_PULL_POLICY=missing
WAHA_IMAGE=${waha}
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
NUVEMSHOP_OAUTH_ENCRYPTION_KEY=chave
ENV
    chmod 600 "$proj/.env"
    # The marker that install.sh records with the stack in the air (#1778). This
    # fixture represents an installation that has ALREADY PASSED through the
    # installer, so it has the marker — and even without it, it would have the
    # project container, which is the other sign of a real installation. Without
    # this line, the test doubles's `docker ps -a -q` (which returns empty) would make
    # this test measure a NEW installation, which is not the case it exists to prove.
    printf 'instalado_em=2026-09-27T00:00:00Z\nversao=0.9.0\n' > "$proj/.deskcomm-instalado"
    chmod 600 "$proj/.deskcomm-instalado"
  fi
  # The #1143 overlay must EXIST in the project:
  # `construir_aqui_e_subir` passes `-f $COMPOSE_BUILD` to
  # compose, and a non-existent file `-f` dies before any construction.
  cp "$REPO_ROOT/docker-compose.build.yml" "$proj/"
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

# rodar_update <root> <arch> <0|1 no image published> <output> → Global RC
#
# The invocation is RELATIVE (`bash deskcommcrm/hostgator-setup-kit/update.sh`) on
# purpose: with the absolute path the `cd` of `enter_project` would not change
# anything and the proof would measure less. `--to v0.9.0 --force` fixes the target, so
# the test does not depend on any new tags. `< /dev/null` avoids braking in a `read -p`.
rodar_update() {
  local raiz="$1" arch="$2" sem_imagem="$3" saida="$4"
  : > "$DOCKER_LOG"
  RC=0
  ( cd "$raiz" && \
    env FAKE_ARCH="$arch" ARM_SEM_IMAGEM="$sem_imagem" \
        bash deskcommcrm/hostgator-setup-kit/update.sh --to v0.9.0 --force \
  ) > "$saida" 2>&1 < /dev/null || RC=$?
}

# ─────────────────────────────────────────────────────────────────────────────
echo '── 1. A RECUPERAÇÃO: riscv64 numa instalação que JÁ EXISTE alcança a'
echo '      recuperação por build local, e não morrer na guarda do #1042'
# This is the issue's report, word for word: an ARM clone, with the CRM in the
# air, and the `bash hostgator-setup-kit/update.sh` being nothing more than
# "Procurando atualizações". The three assertions together are proof: the guard
# missed it, the build overlay was REALLY executed, and the update ended well.
R1="$WORK/caso1"; mkdir -p "$R1"; montar_instalacao "$R1" 0
OUT1="$WORK/saida1.txt"
rodar_update "$R1" riscv64 1 "$OUT1"; RC1="$RC"
check "o update.sh NÃO morre na guarda de arquitetura (o 'Procurando atualizações' aparece)" \
  grep -qF 'Looking for updates' "$OUT1"
check "a guarda em vez de recusar AVISA que a instalação já existe" \
  grep -qF 'this installation ALREADY EXISTS' "$OUT1"
check "a arquitetura encontrada é dita ao dono (riscv64)" \
  grep -q 'riscv64' "$OUT1"
# update.sh rereads _common.sh after checkout (update.sh, step
# 3), and the guard runs again on top of it: without the process
# lock, the same warning would come out twice in the same update.
check "o aviso sai UMA vez só, mesmo com a releitura do _common.sh depois do checkout" \
  test "$(grep -cF 'this installation ALREADY EXISTS' "$OUT1")" -eq 1
# The trigger of #1143 is the EXIT CODE of the person who failed, and its
# fix is `dc -f $COMPOSE_BUILD build`. Proving from docker's log (and not
# from a message) is what separates "construiu" from "disse que ia construir".
check "a recuperação por build local foi EXECUTADA (docker compose ... -f docker-compose.build.yml build)" \
  grep -q -- '-f docker-compose.build.yml build' "$DOCKER_LOG"
check "e o serviço subiu pelo mesmo overlay" \
  grep -q -- '-f docker-compose.build.yml up -d' "$DOCKER_LOG"
check "a atualização terminou com o CRM no ar" \
  grep -qF '✓ Update complete — app live and healthy' "$OUT1"
check "o update.sh saiu com 0 (rc=$RC1)" test "$RC1" -eq 0
# The recovery warning cannot refuse a new installation.
check "a saída NÃO traz a recusa de instalação nova" \
  nao_contem 'Use an x86_64/amd64 or ARM64/aarch64 VPS' "$OUT1"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 2. A GUARDA CONTINUA: instalação NOVA numa arquitetura sem imagem é recusada'
# Mandatory counterweight, and it's the reason the guard wasn't removed: in a new
# installation there is no local build to recover — there is no image, there is no
# `.env`, and `construir_aqui_e_subir` is only reached AFTER database provisioning.
# What changes is that the refusal is once again that of #1042, with the right cause.
R2="$WORK/caso2"; mkdir -p "$R2"; montar_instalacao "$R2" 1
OUT2="$WORK/saida2.txt"
rodar_update "$R2" riscv64 1 "$OUT2"; RC2="$RC"
check "a instalação NOVA em riscv64 é recusada (rc=$RC2, e != 0)" test "$RC2" -ne 0
check "a recusa diz qual arquitetura foi encontrada" \
  grep -q 'riscv64' "$OUT2"
check "a recusa lista as arquiteturas publicadas" \
  grep -qF 'linux/amd64 and linux/arm64' "$OUT2"
check "a recusa orienta a VPS suportada" \
  grep -qF 'Use an x86_64/amd64 or ARM64/aarch64 VPS' "$OUT2"
check "a instalação NOVA em arquitetura sem imagem NÃO tenta construir imagens aqui" \
  nao_contem '-f docker-compose.build.yml build' "$DOCKER_LOG"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 3. x86_64 NÃO MUDA: nem a guarda nem a recuperação aparecem'
# A `dc pull` that works is the usual way; With no local image to build and
# no guard, `construir_aqui_e_subir` isn't even called. This is what
# guarantees that on amd64 it continues to be worth exactly what it was worth before.
R3="$WORK/caso3"; mkdir -p "$R3"; montar_instalacao "$R3" 0
OUT3="$WORK/saida3.txt"
rodar_update "$R3" x86_64 0 "$OUT3"; RC3="$RC"
check "em x86_64 o update.sh sai com 0 (rc=$RC3)" test "$RC3" -eq 0
check "em x86_64 a guarda não diz nada sobre arquitetura" \
  nao_contem 'architecture' "$OUT3"
check "em x86_64 não há construção local (o pull resolveu)" \
  nao_contem '-f docker-compose.build.yml build' "$DOCKER_LOG"
check "em x86_64 a atualização pullou a imagem do app" \
  grep -q 'compose .*pull' "$DOCKER_LOG"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 3b. ARM64 acompanha as próximas versões pelas imagens multiarch publicadas'
# Simulates an existing ARM installation: update.sh updates CRM's
# own images using the same tag, preserves WAHA's ARM image saved in
# .env, and uses registry pull without trying to compile on the VPS.
R3B="$WORK/caso3b"; mkdir -p "$R3B"
montar_instalacao "$R3B" 0 devlikeapro/waha:noweb-arm-2026.7.2
OUT3B="$WORK/saida3b.txt"
rodar_update "$R3B" aarch64 0 "$OUT3B"; RC3B="$RC"
ENV3B="$R3B/deskcommcrm/.env"
check "em ARM64 o update.sh sai com 0 (rc=$RC3B)" test "$RC3B" -eq 0
check "em ARM64 o update usa as imagens publicadas por pull" \
  grep -q 'compose .*pull' "$DOCKER_LOG"
check "em ARM64 não tenta compilar as imagens localmente" \
  nao_contem '-f docker-compose.build.yml build' "$DOCKER_LOG"
check "o app recebe a versão da atualização" \
  grep -q "^APP_IMAGE=${NS}/deskcommcrm:0.9.0$" "$ENV3B"
check "o worker recebe a mesma versão do app" \
  grep -q "^WORKER_IMAGE=${NS}/deskcomm-worker:0.9.0$" "$ENV3B"
check "o scheduler recebe a mesma versão do app" \
  grep -q "^SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:0.9.0$" "$ENV3B"
check "a voz recebe a mesma versão do app" \
  grep -q "^VOICE_AGENT_IMAGE=${NS}/deskcomm-voice-agent:0.9.0$" "$ENV3B"
check "a atualização preserva o WAHA ARM64 escolhido na instalação" \
  grep -q '^WAHA_IMAGE=devlikeapro/waha:noweb-arm-2026.7.2$' "$ENV3B"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 3c. ARM64 que já roda com o WAHA amd64 do install.sh antigo passa para o NOWEB ARM64'
# The old install.sh wrote `latest-2026.7.2`, whose index only has linux/amd64.
# The swap lives in `gravar_imagens`, which update.sh calls after rereading the kit.
R3C="$WORK/caso3c"; mkdir -p "$R3C"
montar_instalacao "$R3C" 0 '"devlikeapro/waha:latest-2026.7.2"'
OUT3C="$WORK/saida3c.txt"
rodar_update "$R3C" aarch64 0 "$OUT3C"; RC3C="$RC"
ENV3C="$R3C/deskcommcrm/.env"
check "em ARM64 com WAHA amd64 o update.sh sai com 0 (rc=$RC3C)" test "$RC3C" -eq 0
check "o .env passa a ter o WAHA NOWEB ARM64" \
  grep -q '^WAHA_IMAGE=devlikeapro/waha:noweb-arm-2026.7.2$' "$ENV3C"
check "e só uma linha de WAHA_IMAGE" test "$(grep -c '^WAHA_IMAGE=' "$ENV3C")" -eq 1
check "o pull já sai com o WAHA ARM64 no ambiente (o ambiente vence o .env)" \
  grep -q '^ambiente WAHA_IMAGE=devlikeapro/waha:noweb-arm-2026.7.2$' "$DOCKER_LOG"
check "a troca é anunciada numa linha" grep -qF 'WAHA switched to the official ARM64 variant' "$OUT3C"

R3D="$WORK/caso3d"; mkdir -p "$R3D"
montar_instalacao "$R3D" 0 devlikeapro/waha-plus:2026.7.2
OUT3D="$WORK/saida3d.txt"
rodar_update "$R3D" aarch64 0 "$OUT3D"; RC3D="$RC"
check "em ARM64 um WAHA escolhido pelo operador fica intacto (rc=$RC3D)" \
  grep -q '^WAHA_IMAGE=devlikeapro/waha-plus:2026.7.2$' "$R3D/deskcommcrm/.env"

check "em x86_64 o WAHA amd64 não muda" \
  grep -q '^WAHA_IMAGE=devlikeapro/waha:latest-2026.7.2$' "$R3/deskcommcrm/.env"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 4. A DECISÃO, isolada: a função pura que decide'
# The answers, without `uname` and without disk — is what allows the gate to read
# the decision without setting up any installation. amd64 and arm64 are native; only
# an imageless architecture depends on there being a previous installation to recover.
R4="$WORK/caso4"; mkdir -p "$R4"
OUT4="$R4/veredito.txt"
(
  . "$REPO_ROOT/hostgator-setup-kit/_common.sh"
  for par in "x86_64 0" "amd64 1" "aarch64 0" "aarch64 1" "arm64 1" "riscv64 0" "riscv64 1"; do
    # shellcheck disable=SC2086
    set -- $par
    printf '%s %s → %s\n' "$1" "$2" "$(veredito_da_arquitetura "$1" "$2")"
  done
) > "$OUT4" 2>&1
check "amd64 (nova ou existente) → amd64" \
  grep -q '^x86_64 0 → amd64$' "$OUT4"
check "amd64 em instalação existente também é amd64" \
  grep -q '^amd64 1 → amd64$' "$OUT4"
check "aarch64 em instalação NOVA → arm64" \
  grep -q '^aarch64 0 → arm64$' "$OUT4"
check "aarch64 em instalação existente → arm64" \
  grep -q '^aarch64 1 → arm64$' "$OUT4"
check "arm64 em instalação existente → arm64" \
  grep -q '^arm64 1 → arm64$' "$OUT4"
check "arquitetura sem imagem em instalação NOVA → nova" \
  grep -q '^riscv64 0 → nova$' "$OUT4"
check "arquitetura sem imagem em instalação existente → recuperar" \
  grep -q '^riscv64 1 → recuperar$' "$OUT4"

# ─────────────────────────────────────────────────────────────────────────────
echo
echo '── 5. RECUPERAÇÃO: um kit antigo ainda protege arquiteturas sem imagem'
# The update.sh gives `source` on the _common.sh that is ON DISK
# before the new version checkout. For architecture without a
# published image, the old guard protects new installations. An existing
# installation can swap code by hand once and then use local build recovery.
#
# The "velho" kit is PR's own with installation detection turned off, which is exactly
# the behavior of the #1042 old guard: it refuses RISC-V without looking at anything.
R5="$WORK/caso5"; mkdir -p "$R5"; montar_instalacao "$R5" 0
(
  cd "$R5/deskcommcrm" || exit 1
  git checkout --quiet v0.9.0
  sed -i.bak 's/instalacao_real_do_kit_aqui && existe=1/: guarda velha/' hostgator-setup-kit/_common.sh
  rm -f hostgator-setup-kit/_common.sh.bak
  git commit --quiet -am "kit com a guarda velha"
  git tag v0.8.0
) >/dev/null 2>&1
OUT5A="$WORK/saida5a.txt"; OUT5B="$WORK/saida5b.txt"
: > "$DOCKER_LOG"; RC5A=0
( cd "$R5" && env FAKE_ARCH=riscv64 ARM_SEM_IMAGEM=1 \
    bash deskcommcrm/hostgator-setup-kit/update.sh --to v0.9.0 --force \
) > "$OUT5A" 2>&1 < /dev/null || RC5A=$?
check "com o kit velho no disco, nem --to/--force passam da guarda (rc=$RC5A, e != 0)" \
  test "$RC5A" -ne 0
check "e o que ele lê é a recusa do #1042" \
  grep -qF 'Use an x86_64/amd64 or ARM64/aarch64 VPS' "$OUT5A"
# After manually switching the code to the version containing the recovery.
: > "$DOCKER_LOG"; RC5B=0
( cd "$R5/deskcommcrm" && git checkout --quiet v0.9.0 && \
  env FAKE_ARCH=riscv64 ARM_SEM_IMAGEM=1 \
    bash hostgator-setup-kit/update.sh --to v0.9.0 --force \
) > "$OUT5B" 2>&1 < /dev/null || RC5B=$?
check "depois do checkout à mão, o update.sh da versão nova sai com 0 (rc=$RC5B)" \
  test "$RC5B" -eq 0
check "e ele chega à recuperação por build local" \
  grep -q -- '-f docker-compose.build.yml build' "$DOCKER_LOG"

printf '\nstatus: caso1(arquitetura sem imagem+recuperação)=%s caso2(nova arquitetura sem imagem)=%s caso3(amd64)=%s caso3b(arm64 updates)=%s\n' \
  "$RC1" "$RC2" "$RC3" "$RC3B"
if [ "$FAILS" -eq 0 ]; then
  echo "OK — a guarda preserva a recuperação de arquiteturas sem imagem e aceita as arquiteturas publicadas."
else
  echo "FALHOU — $FAILS prova(s)."
fi
exit $((FAILS > 0))
