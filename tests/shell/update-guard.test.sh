#!/usr/bin/env bash
# Proof of `hostgator-setup-kit/update.sh` in a disposable git repository, with
# `docker` and `crontab` replaced by doubles — nothing here touches the
# machine of the person running it (no containers go up, no real crontab is written).
#
#   bash tests/shell/update-guard.test.sh
#
# What is under test (real defects found in the final branch review):
#   1. Target BEFORE the one installed is rejected BEFORE the backup — in a
#      installation that follows `main`, `git describe --exact-match` is
#      empty and the tag comparison goes unnoticed: without the ancestry
#      guard, the script rewound the installation to the last published tag.
#   2. `--force` continues to be the explicit exit for those who really want to return.
#   3. The chosen image is SAVED in the .env (not just exported), without duplicating the
#      key with each execution — otherwise the owner's next
#      `docker compose up -d` returns to ":latest" and undoes the update.
#   4. The agent's cron line goes into the project folder (the agent.sh resolves
#      the project by the current directory, and in cron the CWD is the home).
#   5. Even when the update is refused, the screen agent remains installed — it is the
#      which makes the bootstrap through the terminal end.
#   6. `compare_failed` in heartbeat has TWO independent lines in
#      agent.sh that can light it (CONTIDA=2 coming from
#      `is_already_in_head`, and the fallback from "nenhuma tag conhecida + fetch
#      falhou") — cases 8 and 9 isolate each, proven by surgical sabotage of each line.
set -uo pipefail
# Git isolation: an inherited GIT_DIR (suite run from within a hook or a `rebase
# --exec`) overrides all `cd`/`git -C` from the disposable repositories below,
# and init/commit/config falls into the repository of whoever runs it — it was
# written by `user.*` as soon as it was signed as "Pessoa <alguem@fork.dev>" 829
# commits from main from from 10/09/2026. Zeroes the local git environment (git's own
# language) and gives the identity by environment: no test here measures the author.
unset $(git rev-parse --local-env-vars)
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.t

# The namespace of published images, read from SOURCE
# (hostgator-setup-kit/_common.sh) rather than repeated here. This file had the literal in
# 29 places — fixtures and assertions —, which tied the suite to ONE publisher: a fork that
# publishes its own images is red without having broken anything. What these cases prove is
# that the three images are in the SAME version, and this is independent of who publishes it.
#
# THE COST OF DERIVING, and where it is paid. While the literal was here,
# this file was the repo's only canary against a wrong IMG_NS: a swapped value
# failed 4 cases (measured). By deriving, it stops failing — the tests start
# to agree among themselves on the wrong value, which is the family of the
# test that measures itself. The protection didn't disappear: it changed place,
# to `tests/unit/namespace-das-imagens.test.ts`, which asserts the literal ONCE
# and checks that the compose, the example `.env` and the publication workflow
# say the same. If you ended up here looking for namespace custody, this is it.
NS="$(sed -n 's/^IMG_NS="\(.*\)"$/\1/p' "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../hostgator-setup-kit" && pwd)/_common.sh" | head -1)"
[ -n "$NS" ] || { echo "não consegui ler IMG_NS de _common.sh"; exit 1; }
# Exported because the double of `docker` (written below in a
# heredoc quoted) resolves $NS at runtime, already within another process.
export NS


# Captured BEFORE any `cd`: the script changes directories several times, and
# `${BASH_SOURCE[0]}` is relative to the summoner's cwd. Solve it down there
# returned an empty string, and `.` became `/_common.sh`.
KIT_DIR_TESTE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../hostgator-setup-kit" && pwd)"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Real git, resolved BEFORE $WORK/bin enters PATH (otherwise the shim
# below would find itself and recurse forever).
REAL_GIT="$(command -v git)"
REAL_UNAME="$(command -v uname)"

FAILS=0
check() {  # check <description> <check command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

# ── Doubles of `docker` and `crontab` ───────────────────── ──────────────────────
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case " $* " in *" up -d --no-deps app worker "*) printf 'pull_policy=%s/%s\n' "${APP_PULL_POLICY:-}" "${WORKER_PULL_POLICY:-}" >> "$DOCKER_LOG" ;; esac
case " $* " in
  # Healthcheck do update.sh: "docker compose ... exec -T app node -e ...".
  # O dublê responde o que o app RESPONDE DE VERDADE — capturado da instalação
  # em produção. Antes aqui vinha {"status":"ok"}, um formato que /api/v1/health
  # nunca emitiu: `ok` é o vocabulário dos CHECKS individuais, e o status geral
  # usa healthy|degraded|unhealthy. Um dublê que fala um dialeto inventado
  # aprova código que o app real reprovaria — foi exatamente por casar
  # '"status":"ok"' no JSON cru que o kit dava por saudável um app com o BANCO
  # FORA, desde que qualquer outro check estivesse de pé.
  # São duas linhas porque o probe imprime o status geral e depois o corpo.
  *" exec "*)   printf 'healthy\n{"data":{"status":"healthy","version":"0.1.0","checks":{"supabase":{"status":"ok","latency_ms":268},"redis":{"status":"ok","latency_ms":4},"waha":{"status":"ok","latency_ms":6}}}}\n' ;;
  # Imagem em execução, que o agent.sh guarda para poder voltar. Precisa
  # devolver algo: com PREV_IMAGE vazio o rollback nem seria tentado, e o teste
  # do agente passaria mesmo com o defeito de volta.
  *" images "*) printf 'sha256:deadbeef\n' ;;
  # Caso 13: o aviso de manutenção de uma atualização anterior ficou de pé
  # (AVISO_PRESO=1), e a imagem local é a mesma do registro (IMAGEM_EM_DIA=1) —
  # a combinação que leva o update.sh à saída "nada a atualizar".
  *" ps "*) [ "${AVISO_PRESO:-0}" = "1" ] && printf 'deskcomm-manutencao\n' ;;
  *" image inspect "*) [ "${IMAGEM_EM_DIA:-0}" = "1" ] && printf 'x@sha256:aaa\n' ;;
  *" imagetools inspect "*) [ "${IMAGEM_EM_DIA:-0}" = "1" ] && printf 'Digest: sha256:aaa\n' ;;
  # Aplicação do baseline. Só com BASELINE_ROTEIRO no ambiente (caso 4c): cada
  # chamada imprime a próxima passada do roteiro. Fora dele, sai limpa como antes.
  *" -f /b.sql "*)
    if [ -n "${BASELINE_ROTEIRO:-}" ]; then
      n=$(( $(cat "$BASELINE_ROTEIRO/n" 2>/dev/null || echo 0) + 1 ))
      printf '%s' "$n" > "$BASELINE_ROTEIRO/n"
      [ -f "$BASELINE_ROTEIRO/passada.$n" ] && cat "$BASELINE_ROTEIRO/passada.$n"
    fi ;;
  # VPS cuja arquitetura não é a das imagens publicadas (issue 1060): o registro
  # responde que não tem manifest para ela, então o `pull` não traz nada e o
  # `up -d` seguinte morre junto. Só vale com ARQ_DIFERENTE=1 — o gatilho do
  # caso 12; fora dele o dublê é tão transparente quanto sempre foi.
  *" pull "*)
    if [ "${ARQ_DIFERENTE:-0}" = "1" ] && [ ! -f "${DOCKER_BUILD_FEITO:-/nao-existe}" ]; then
      printf 'no matching manifest for linux/arm64/v8 in the manifest list entries\n' >&2
      exit 1
    fi ;;
  *" up "*)
    if [ "${ARQ_DIFERENTE:-0}" = "1" ] && [ ! -f "${DOCKER_BUILD_FEITO:-/nao-existe}" ]; then
      exit 1
    fi ;;
  # O build local é o que destrava os dois acima: a partir dele as imagens
  # existem no disco e o `up` sobe, como numa VPS de verdade depois do build.
  *" build "*)
    [ -n "${DOCKER_BUILD_FEITO:-}" ] && : > "$DOCKER_BUILD_FEITO" ;;
esac
exit 0
STUB
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
[ "${1:-}" = "-l" ] && { [ -f "$FAKE_CRONTAB" ] && cat "$FAKE_CRONTAB"; exit 0; }
[ "${1:-}" = "-" ] && { cat > "$FAKE_CRONTAB"; exit 0; }
exit 0
STUB
# flock does not exist on macOS and agent.sh depends on it; here mutual
# exclusion is not under proof, so the test doubles just lets it pass.
cat > "$WORK/bin/flock" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
# "app": responds to the heartbeat that SOMEONE REQUESTED an update
# (this is what makes the agent leave the heartbeat and go execute) and
# stores each body sent, which is how the proof reads the reported outcome.
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
payload=""
while [ $# -gt 0 ]; do
  [ "$1" = "-d" ] && { shift; payload="$1"; }
  shift
done
printf '%s\n' "$payload" >> "$CURL_LOG"
case "$payload" in
  *heartbeat*) printf '{"data":{"update_requested":true,"run_id":"11111111-1111-4111-8111-111111111111"}}\n200' ;;
  *)           printf '{"data":{}}\n200' ;;
esac
STUB
# True `git` for everything EXCEPT `fetch --unshallow` when
# FORCE_UNSHALLOW_FAIL=1 is in the environment — this is what isolates the 8 case (the
# comparison genuinely DOESN'T KNOW why the unshallow failed)
# of a common fetch --tags, which continues to work against
# the real origin. Outside this gate (most calls in the
# entire file, 1-7 cases included) the double is 100% transparent.
cat > "$WORK/bin/git" <<STUB
#!/usr/bin/env bash
if [ "\${FORCE_UNSHALLOW_FAIL:-0}" = "1" ]; then
  for a in "\$@"; do
    if [ "\$a" = "--unshallow" ]; then
      echo "fatal: simulated unshallow failure" >&2
      exit 1
    fi
  done
fi
exec "$REAL_GIT" "\$@"
STUB
# `uname -m` returns x86_64. `_common.sh` rejects non-amd64
# `update.sh` runs before doing any work — this test measures
# update.sh, not the suite runner's processor. Without the test double,
# an Apple Silicon Mac (`arm64`) exited at the guard before all cases
# (measured: 45 failed checks). ARM rejection has its own proof in
# tests/shell/architecture-kit.test.sh; other `uname` uses call the real command.
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf 'x86_64\n'; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
chmod +x "$WORK/bin/docker" "$WORK/bin/crontab" "$WORK/bin/flock" "$WORK/bin/curl" "$WORK/bin/git" "$WORK/bin/uname"
export DOCKER_LOG="$WORK/docker.log" CURL_LOG="$WORK/curl.log"
export FAKE_CRONTAB="$WORK/crontab.txt"
export PATH="$WORK/bin:$PATH"

# ── Fake installation: git repo + kit + .env ─────────────────────────────
PROJ="$WORK/deskcommcrm"
mkdir -p "$PROJ/hostgator-setup-kit" "$PROJ/supabase"
cp "$REPO_ROOT/hostgator-setup-kit/_common.sh" "$REPO_ROOT/hostgator-setup-kit/_manifests.sh" "$REPO_ROOT/hostgator-setup-kit/_i18n.sh" \
   "$REPO_ROOT/hostgator-setup-kit/update.sh" \
   "$REPO_ROOT/hostgator-setup-kit/agent.sh" "$REPO_ROOT/hostgator-setup-kit/maintenance.sh" \
   "$PROJ/hostgator-setup-kit/"
# The maintenance notice enters the fixture because `update.sh` loads it with
# `source` HARD, as it does with `_common.sh`. Leaving it out does not give a
# red that talks about maintenance: from 22 there are scattered red cases,
# all saying "a atualizacao nao explicou nada" — because the script dies on the
# 21 line, before any message. That's exactly what happened when writing this.
cp -R "$REPO_ROOT/hostgator-setup-kit/maintenance" "$PROJ/hostgator-setup-kit/"
# backup.sh of lies: leaves a trail. It's the "o script já começou a
# mexer" milestone — the throwback guard is only valid if you abort BEFORE it.
BACKUP_MARK="$WORK/backup-rodou"
cat > "$PROJ/hostgator-setup-kit/backup.sh" <<STUB
#!/usr/bin/env bash
touch "$BACKUP_MARK"
STUB
# shellcheck disable=SC2016  # o ${APP_IMAGE} é literal DENTRO do compose
printf 'services:\n  app:\n    image: \${APP_IMAGE:-x}\n' > "$PROJ/docker-compose.prod.yml"
# The local build overlay actually exists in the repo and the
# recovery path for the 12 case references it by name: without it
# here, the case would refer to a file that exists on the client machine.
printf 'services:\n  app:\n    pull_policy: never\n    build:\n      context: .\n' > "$PROJ/docker-compose.build.yml"
printf 'select 1;\n' > "$PROJ/supabase/baseline.sql"
cat > "$PROJ/.env" <<ENV
APP_IMAGE=${NS}/deskcommcrm:latest
APP_PULL_POLICY=always
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
NUVEMSHOP_OAUTH_ENCRYPTION_KEY=chave
ENV
chmod 600 "$PROJ/.env"

cd "$PROJ" || exit 1
# As in the real repository (`.gitignore`: `.env*`): the .env is not
# versioned. Versioned, every kit written to it before checkout (the
# VAPID pair is born before the version decision) turned into "alteração
# local" and the update refused — a defect in the fixture, not the product.
printf '.env*\n' > .gitignore
git init --quiet
git add -A
git commit --quiet -m "v0.9.0"
git tag v0.9.0
# Installation that FOLLOWS MAIN: HEAD ahead of the last published tag.
echo topo > topo.txt; git add -A; git commit --quiet -m "topo da main"

OUTFILE="$WORK/saida.txt"
run_update() {  # run_update <args...> → output in $OUTFILE, status in $RC
  rm -f "$BACKUP_MARK"
  # `|| RC=$?` instead of `RC=$?` on the next line: the 10 case carries the
  # _common.sh of the kit, which brings `set -e` along with the functions. Without
  # this guard, a path that the test EXPECTS to fail ("antes" from issue 1060) would
  # drop the harness in the middle of the case — the suite would exit 1 without
  # printing WHICH test failed, which is precisely the silence that this file exists to hunt.
  RC=0
  bash hostgator-setup-kit/update.sh "$@" > "$OUTFILE" 2>&1 || RC=$?
}

echo "── 1. Alvo anterior ao instalado é recusado antes do backup"
run_update --to v0.9.0
check "aborta com status != 0" test "$RC" -ne 0
check "explica em português que é retrocesso" grep -q "ANTERIOR à que já está instalada" "$OUTFILE"
check "não chegou a rodar o backup" test ! -f "$BACKUP_MARK"

echo "── 2. Sem --to, a última tag publicada também é recusada se já está no HEAD"
# This is the case with the defect: the owner copies the command from the screen without any arguments.
run_update
check "aborta com status != 0" test "$RC" -ne 0
check "não chegou a rodar o backup" test ! -f "$BACKUP_MARK"
check "mesmo recusando, deixou o agente da tela instalado (com cd no diretório do projeto)" \
  grep -q "cd ${PROJ} && bash hostgator-setup-kit/agent.sh" "$FAKE_CRONTAB"

echo "── 3. --force é a saída explícita de quem quer mesmo voltar"
: > "$DOCKER_LOG"
run_update --to v0.9.0 --force
check "passou da guarda e rodou o backup" test -f "$BACKUP_MARK"
# The PLATFORM preflight (`preflight_plataforma_atualizacao`) is ARM64-only:
# every published image supports amd64. The general #1955 preflight
# (`preflight_atualizacao`) deliberately queries buildx on every architecture,
# with a stated reason — so this check measures ARM preflight REJECTION, not
# `imagetools` in the docker log. If AMD64 enters that preflight again, this
# registry-less test double makes it reject the update, and the message appears in the output.
check "em AMD64 a atualização não passa pelo pré-voo de plataforma do ARM64" bash -c "! grep -q 'não está completa para' '$OUTFILE'"

echo "── 4. Atualização de verdade grava a imagem no .env, sem duplicar a chave"
# State of who was rolled back before: the agent left the image pointing to a
# local ID and the policy at "missing" (ID is not pulled from the registry).
set_env_missing() { grep -v '^APP_PULL_POLICY=' .env > .env.t; echo 'APP_PULL_POLICY=missing' >> .env.t; mv .env.t .env; }
set_env_missing
git checkout --quiet main 2>/dev/null || git checkout --quiet master
echo nova > nova.txt; git add -A; git commit --quiet -m "v1.1.0"; git tag v1.1.0
git checkout --quiet v0.9.0
run_update --to v1.1.0
check "a atualização termina com sucesso" test "$RC" -eq 0
check ".env aponta para a imagem da versão instalada" grep -q "^APP_IMAGE=${NS}/deskcommcrm:1.1.0$" .env
check "a chave APP_IMAGE não duplicou" test "$(grep -c '^APP_IMAGE=' .env)" -eq 1
# The forward route keeps where it came from: it is the only return target that the host
# agent accepts from the app (agent.sh). Reinstalling the same version does not rewrite.
check "a ida para frente grava a versão de onde saiu" grep -qx 'v0.9.0' .update-de-onde-vim
run_update --to v1.1.0 --force
check "segunda execução também não duplica" test "$(grep -c '^APP_IMAGE=' .env)" -eq 1
check "reinstalar a mesma versão não troca a origem gravada" grep -qx 'v0.9.0' .update-de-onde-vim
check "as outras chaves do .env sobreviveram" grep -q '^INTERNAL_SECRET=segredo$' .env
check "a política de pull vira 'missing' — a tag é imutável, e 'always' derrubaria o CRM se o GHCR caísse" \
  grep -q '^APP_PULL_POLICY=missing$' .env
check "e sem duplicar a chave" test "$(grep -c '^APP_PULL_POLICY=' .env)" -eq 1
check ".env continua 600 (só o dono lê)" test -n "$(find .env -perm 600)"

# This test required 'always' to 2026-08-13, and the reason written was
# real: a rollback left 'missing' in the .env with a LOCAL image ID, and no
# one undo it — the `up -d` owner's manual stopped pulling images forever.
#
# What changed was not the concern, it was the measurement criterion. Measured:
# with 'always' and the registry not responding to that reference, `up -d`
# FAILS and the container DOES NOT GO UP, even with the image already on disk.
# As the installation is now born and remains pinned to an immutable tag,
# 'always' no longer protects against anything and starts tying the rise of a paid
# customer's CRM to the availability of GHCR. The original fear continues to be
# covered by another path: update.sh does an EXPLICIT `dc pull`, which is
# independent of pull_policy, and rewrites the tag over the local ID of the rollback —
# which is what the proof above verifies. See docs/doctrine/packaging.md, invariant 5.

echo "── 4b. As três imagens sobem juntas, na mesma versão"
# The worker and scheduler were `build:`-only in compose: `dc pull` skipped
# them and `up -d` without --build recreated the container over the old
# image. The worker — the AI agent runtime — was frozen in the code on the day
# of installation. If these three lines diverge again, the defect has returned.
check "o worker é pinado na MESMA versão do app" \
  grep -q "^WORKER_IMAGE=${NS}/deskcomm-worker:1.1.0$" .env
check "o scheduler é pinado na MESMA versão do app" \
  grep -q "^SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:1.1.0$" .env
check "o worker herda a política da tag imutável" \
  grep -q '^WORKER_PULL_POLICY=missing$' .env
check "o scheduler herda a política da tag imutável" \
  grep -q '^SCHEDULER_PULL_POLICY=missing$' .env
check "nenhuma das chaves novas duplicou" \
  test "$(grep -cE '^(WORKER|SCHEDULER)_(IMAGE|PULL_POLICY)=' .env)" -eq 4

echo "── 4c. Deadlock com o app no ar: o banco é aplicado de novo antes do ✓"
# Measured on a real VPS in v1.27.3: with the app serving, `create policy`,
# right after a `drop policy`, lost a deadlock, the script warned and
# continued, and the table was left without the read policy. The function has its
# own suite (baseline-reaplica-apos-disputa.test.sh); this case proves that the
# update.sh goes through it and that the screen tells the truth in both outcomes.
ROTEIRO_UG="$WORK/roteiro-baseline"
DEADLOCK_UG='psql:/b.sql:16766: ERROR:  deadlock detected'
mkdir -p "$ROTEIRO_UG"
printf '%s\n' "$DEADLOCK_UG" > "$ROTEIRO_UG/passada.1"
: > "$DOCKER_LOG"
BASELINE_ROTEIRO="$ROTEIRO_UG" BASELINE_ESPERA_S=0 run_update --to v1.1.0 --force
check "a atualização termina com sucesso" test "$RC" -eq 0
check "o update.sh aplicou o baseline duas vezes" test "$(grep -c -- '-f /b.sql' "$DOCKER_LOG")" -eq 2
check "e diz ✓ banco atualizado" grep -qF "✓ database updated" "$OUTFILE"
check "  contando que foi na 2ª passada (o ✓ depois de disputa não é mudo)" grep -qF "✓ database updated on pass 2" "$OUTFILE"
# linha_de <fixed text>: number of the first line of the output containing the text (0 if none).
linha_de() { grep -nF -- "$1" "$OUTFILE" | head -1 | cut -d: -f1 | grep . || echo 0; }
check "  e a linha que perdeu a disputa foi listada ANTES do ✓" \
  test "$(linha_de 'psql:/b.sql:16766: ERROR:  deadlock detected')" -gt 0 -a \
       "$(linha_de 'psql:/b.sql:16766: ERROR:  deadlock detected')" -lt "$(linha_de '✓ database updated on pass 2')"
check "  sem o aviso de banco" test -z "$(grep -F 'NOT the expected ones' "$OUTFILE" || true)"
check "  e o fim diz Atualização concluída" grep -qF "✓ Update complete" "$OUTFILE"
# With --force in the same tag, no one checked the image: the old phrase ("o app
# está rodando uma imagem antiga") was lying to those who followed the tip to repeat it.
check "--force na mesma tag diz que está refazendo, sem inventar imagem antiga" grep -qF "Redoing version v1.1.0" "$OUTFILE"
check "  (a frase da imagem antiga não aparece)" test -z "$(grep -F 'running an old image' "$OUTFILE" || true)"

rm -rf "$ROTEIRO_UG"; mkdir -p "$ROTEIRO_UG"
for n in 1 2 3; do printf '%s\n' "$DEADLOCK_UG" > "$ROTEIRO_UG/passada.$n"; done
: > "$DOCKER_LOG"
BASELINE_ROTEIRO="$ROTEIRO_UG" BASELINE_ESPERA_S=0 run_update --to v1.1.0 --force
check "deadlock que não passa aplica 3 vezes e desiste" test "$(grep -c -- '-f /b.sql' "$DOCKER_LOG")" -eq 3
check "  NÃO vira ✓ banco atualizado" test -z "$(grep -F '✓ database updated' "$OUTFILE" || true)"
check "  a tela mostra o deadlock" grep -q "deadlock detected" "$OUTFILE"
# Without --force, repeating update.sh would respond "já
# está na versão mais recente" and not touch the database.
check "  e ensina a repetir de um jeito que re-aplica" grep -qF "update.sh --to v1.1.0 --force" "$OUTFILE"
# In v1.27.3 of a real VPS, the warning for step 4 was buried by the docker
# pull, and the last sentence on the screen was "Atualização concluída". The
# header of the FINAL block, not the phrase from step 6: both said "banco NÃO
# terminou limpo", and the check passed with the final block erased (measured in sabotage).
check "  o FIM da tela repete que o banco NÃO terminou limpo" \
  grep -qF "Warning: the database did NOT finish clean in this update" "$OUTFILE"
check "  e não diz Atualização concluída" test -z "$(grep -F '✓ Update complete' "$OUTFILE" || true)"
check "  a dica aparece no passo do banco E no fim" test "$(grep -cF 'update.sh --to v1.1.0 --force' "$OUTFILE")" -eq 2
# The backup does not return to the database in use (#2120): the
# warning about this comes after what can be done, which is to repeat.
check "  no passo do banco, repetir vem ANTES do aviso sobre o backup" \
  test "$(linha_de 'update.sh --to v1.1.0 --force')" -gt 0 -a \
       "$(linha_de 'update.sh --to v1.1.0 --force')" -lt "$(linha_de 'The backup made before this update does NOT go back')"
check "  e a orientação é a ÚLTIMA coisa da saída, depois do passo 7" \
  test -n "$(tail -n 8 "$OUTFILE" | grep -F 'update.sh --to v1.1.0 --force' || true)"

# Large list (unowned scroll: thousands of "must be owner") with the dispute at the
# top. `printf | head -20` under pipefail took SIGPIPE and the set -e killed update.sh
# with 141 — before the PERMISSION warning, which exists for this case and now closes it.
rm -rf "$ROTEIRO_UG"; mkdir -p "$ROTEIRO_UG"
{ printf '%s\n' "$DEADLOCK_UG"; for i in $(seq 1 4000); do printf 'psql:/b.sql:%s: ERROR:  must be owner of table tabela_%s\n' "$i" "$i"; done; } > "$ROTEIRO_UG/passada.1"
cp "$ROTEIRO_UG/passada.1" "$ROTEIRO_UG/passada.2"; cp "$ROTEIRO_UG/passada.1" "$ROTEIRO_UG/passada.3"
: > "$DOCKER_LOG"
BASELINE_ROTEIRO="$ROTEIRO_UG" BASELINE_ESPERA_S=0 run_update --to v1.1.0 --force
check "lista de erros maior que o buffer do pipe não mata o update.sh (para com 1)" test "$RC" -eq 1
check "  a disputa no topo foi reconhecida (3 passadas)" test "$(grep -c -- '-f /b.sql' "$DOCKER_LOG")" -eq 3
check "  o aviso de PERMISSÃO chegou à tela" grep -qF "There are PERMISSION errors" "$OUTFILE"
check "  e o fim diz que o banco NÃO terminou limpo" grep -qF "database did NOT finish clean" "$OUTFILE"
# Mixed list: repeat cures the dispute part and DOES NOT cure the permission
# part. The two halves are said — choosing one hid the possible action of the other.
check "  a metade que repetir cura é dita" grep -qF "Part didn't apply because the database stayed busy" "$OUTFILE"
check "  e a metade que repetir NÃO cura também" grep -qF "repeating won't cure those" "$OUTFILE"
check "  e o fim orienta a conexão do dono" test -n "$(tail -n 8 "$OUTFILE" | grep -F 'SUPABASE_DB_ADMIN_URL' || true)"

# Just permission, without any dispute: one pass, and the end tells you what to do.
rm -rf "$ROTEIRO_UG"; mkdir -p "$ROTEIRO_UG"
for i in $(seq 1 200); do printf 'psql:/b.sql:%s: ERROR:  must be owner of table tabela_%s\n' "$i" "$i"; done > "$ROTEIRO_UG/passada.1"
: > "$DOCKER_LOG"
BASELINE_ROTEIRO="$ROTEIRO_UG" BASELINE_ESPERA_S=0 run_update --to v1.1.0 --force
check "só permissão: uma passada (repetir não cura)" test "$(grep -c -- '-f /b.sql' "$DOCKER_LOG")" -eq 1
check "  sem a metade de banco ocupado (não houve disputa)" test -z "$(grep -F "Part didn't apply" "$OUTFILE" || true)"
check "  e o FIM orienta a conexão do dono" test -n "$(tail -n 8 "$OUTFILE" | grep -F 'SUPABASE_DB_ADMIN_URL' || true)"
check "  e PARA com 1, sem baixar a imagem nova" test "$RC" -eq 1
check "  (nenhum pull depois do banco)" test -z "$(grep -E ' pull( |$)' "$DOCKER_LOG" || true)"

# Error that repeating does not cure AFTER a `drop policy` that `create` did not
# redo. The stop due to incomplete database comes AFTER the rules check: leaving
# before it, the trap would raise the app, worker and scheduler without the rule — an
# empty screen for everyone. With the right order, the CRM stops with the red warning.
printf 'drop policy if exists "leitura" on public.leads;\ncreate policy "leitura" on public.leads using (true);\n' > "$PROJ/supabase/baseline.sql"
rm -rf "$ROTEIRO_UG"; mkdir -p "$ROTEIRO_UG"
printf 'psql:/b.sql:2: ERROR:  column "organization_id" does not exist\n' > "$ROTEIRO_UG/passada.1"
: > "$DOCKER_LOG"
BASELINE_ROTEIRO="$ROTEIRO_UG" BASELINE_ESPERA_S=0 run_update --to v1.1.0 --force
check "regra derrubada + erro não curável: o baseline aplicado tinha a regra (controle)" \
  grep -q 'create policy "leitura" on public.leads' "$PROJ/supabase/baseline.sql"
check "  para com 1" test "$RC" -eq 1
check "  a conferência das regras rodou e acusou a ausente" grep -qF "ISOLATION RULES MISSING" "$OUTFILE"
check "  e o CRM NÃO subiu depois do banco" \
  test -z "$(awk '/-f \/b.sql/ {b=1} b && / up -d/' "$DOCKER_LOG")"
git -C "$PROJ" checkout --quiet -- supabase/baseline.sql

# ── Clone RASO: a topologia que o install.sh realmente entrega ───────────────
# `install.sh` installs with `git clone --depth 1`. In a shallow
# repository, `merge-base --is-ancestor` responds "não é ancestral"
# to ANYTHING outside of the single downloaded commit — including an
# old tag. It was the hole that kept the rollback alive even with the
# guard: the fixture above (complete git init) had no way to catch it.
SRC="$WORK/src"
mkdir -p "$SRC"
cp -R "$PROJ/hostgator-setup-kit" "$SRC/"
mkdir -p "$SRC/supabase"; printf 'select 1;\n' > "$SRC/supabase/baseline.sql"
# shellcheck disable=SC2016  # o ${APP_IMAGE} é literal DENTRO do compose
printf 'services:\n  app:\n    image: \${APP_IMAGE:-x}\n' > "$SRC/docker-compose.prod.yml"
printf '.env\n' > "$SRC/.gitignore"
cd "$SRC" || exit 1
git init --quiet
git add -A; git commit --quiet -m "release antiga"; git tag v0.9.0
echo topo > topo.txt; git add -A; git commit --quiet -m "main, depois da release"

clona_raso() {  # clona_raso <destino> — igual ao install.sh: --depth 1
  git clone --depth 1 --quiet "file://$SRC" "$1"
  cat > "$1/.env" <<ENV
APP_IMAGE=${NS}/deskcommcrm:latest
APP_PULL_POLICY=always
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
NUVEMSHOP_OAUTH_ENCRYPTION_KEY=chave
ENV
  chmod 600 "$1/.env"
}

echo "── 5. Clone raso (o do install.sh): a tag velha continua sendo recusada"
RASO="$WORK/raso"
clona_raso "$RASO"
cd "$RASO" || exit 1
check "o fixture é mesmo um clone raso (senão esta prova não vale nada)" \
  test "$(git rev-parse --is-shallow-repository)" = "true"
HEAD_ANTES="$(git rev-parse HEAD)"
run_update
check "aborta com o código de recusa (3), não com falha genérica" test "$RC" -eq 3
check "explica em português que é retrocesso" grep -q "ANTERIOR à que já está instalada" "$OUTFILE"
check "não chegou a rodar o backup" test ! -f "$BACKUP_MARK"
check "NÃO rebobinou: o HEAD é o mesmo de antes" test "$(git rev-parse HEAD)" = "$HEAD_ANTES"
check "a imagem do .env continua intacta" grep -q "^APP_IMAGE=${NS}/deskcommcrm:latest$" .env
check "completou a história para poder decidir (deixou de ser raso)" \
  test "$(git rev-parse --is-shallow-repository)" = "false"

echo "── 6. Clone raso que NÃO consegue completar a história: recusa em vez de chutar"
CEGO="$WORK/cego"
clona_raso "$CEGO"
cd "$CEGO" || exit 1
git fetch --tags --quiet origin            # conhece a tag…
git remote set-url origin "$WORK/nao-existe"  # …mas perdeu o caminho de volta
HEAD_ANTES="$(git rev-parse HEAD)"
run_update
check "aborta com o código de recusa (3)" test "$RC" -eq 3
check "diz que não teve CERTEZA, em vez de agir" grep -q "consegui ter CERTEZA" "$OUTFILE"
check "não chegou a rodar o backup" test ! -f "$BACKUP_MARK"
check "NÃO rebobinou: o HEAD é o mesmo de antes" test "$(git rev-parse HEAD)" = "$HEAD_ANTES"

echo "── 7. Recusa não é falha no meio: o agente não desfaz o que nunca foi feito"
# update.sh refuses (RC=3) and agent.sh, previously, treated any RC!=0 as
# "quebrou": restarted the container, rewrote the .env and reported
# "failed_rolled_back" — invented damage, for a run that didn't touch anything.
AGENTE="$WORK/agente"
clona_raso "$AGENTE"
cd "$AGENTE" || exit 1
: > "$DOCKER_LOG"; : > "$CURL_LOG"; rm -f "$BACKUP_MARK"
bash hostgator-setup-kit/agent.sh > "$WORK/agente.out" 2>&1
check "o agente chegou a executar o update (o app de mentira pediu)" \
  grep -q '"kind":"run_progress"\|"kind":"run_result"' "$CURL_LOG"
check "NÃO reiniciou o container" test -z "$(grep -F 'up -d app' "$DOCKER_LOG" || true)"
check "NÃO reescreveu a imagem do .env" grep -q "^APP_IMAGE=${NS}/deskcommcrm:latest$" .env
check "reportou 'failed', não 'failed_rolled_back'" \
  test -n "$(grep -F '"status":"failed"' "$CURL_LOG" || true)"
check "não reportou rollback nenhum" test -z "$(grep -F 'failed_rolled_back' "$CURL_LOG" || true)"
check "o motivo em português chegou no log que a tela mostra" \
  grep -qi 'anterior' "$CURL_LOG"

echo "── 8. CONTIDA=2 (unshallow falhou) SOZINHO já acende compare_failed, mesmo com fetch --tags OK"
# Isolates the `[ "$CONTIDA" = 2 ] && COMPARE_FAILED=true` line. The failure mode
# most likely on a weak VPS is exactly this: a `fetch --tags` is cheap and
# passes (FETCH_OK=1), but the `--unshallow` (which downloads the entire story) is
# expensive and fails — origin remains reachable all the time, unlike the 9 case.
echo mid > "$SRC/mid.txt"; git -C "$SRC" add -A; git -C "$SRC" commit --quiet -m "depois da 0.9.0"
echo nova > "$SRC/nova.txt"; git -C "$SRC" add -A; git -C "$SRC" commit --quiet -m "release nova"
git -C "$SRC" tag v1.1.0
CONTIDA2="$WORK/contida2"
git -c advice.detachedHead=false clone --depth 1 --branch v0.9.0 --quiet "file://$SRC" "$CONTIDA2"
cp "$RASO/.env" "$CONTIDA2/.env"; chmod 600 "$CONTIDA2/.env"
cd "$CONTIDA2" || exit 1
check "fixture: ainda é raso, e a origin CONTINUA alcançável (nada quebrado)" \
  test "$(git rev-parse --is-shallow-repository)" = "true"
: > "$CURL_LOG"
FORCE_UNSHALLOW_FAIL=1 bash hostgator-setup-kit/agent.sh > "$WORK/agente-contida2.out" 2>&1
check "o heartbeat diz explicitamente que não conseguiu comparar (CONTIDA=2 isolado)" \
  grep -q '"compare_failed":true' "$CURL_LOG"
check "e não anuncia a tag que não conseguiu confirmar" \
  grep -q '"latest_version":""' "$CURL_LOG"

echo "── 9. Sem NENHUMA tag conhecida + fetch --tags falhou: fallback isolado"
# Isolates the `[ -z "$LATEST_TAG" ] && [ "$FETCH_OK" = 0 ]` line. Different from
# 8 case: here the origin is UNREACHABLE from the first fetch
# (FETCH_OK=0), and the CONTIDA is never calculated because
# there is no known tag locally (`--no-tags` in the clone) —
# only this fallback can light compare_failed in this scenario.
SEM_TAG="$WORK/sem-tag"
git clone --depth 1 --no-tags --quiet "file://$SRC" "$SEM_TAG"
cp "$RASO/.env" "$SEM_TAG/.env"; chmod 600 "$SEM_TAG/.env"
cd "$SEM_TAG" || exit 1
check "fixture: nenhuma tag v* conhecida localmente" test -z "$(git tag -l 'v*')"
git remote set-url origin "$WORK/nao-existe"   # fetch --tags vai falhar (FETCH_OK=0)
: > "$CURL_LOG"
bash hostgator-setup-kit/agent.sh > "$WORK/agente-sem-tag.out" 2>&1
check "sem tag nenhuma conhecida e sem conseguir buscar, o heartbeat diz que não sabe (fallback isolado)" \
  grep -q '"compare_failed":true' "$CURL_LOG"
check "e não anuncia versão nenhuma" \
  grep -q '"latest_version":""' "$CURL_LOG"

echo

echo "── 10. Pin pela metade: o estado que a 1ª atualização deixa, e ninguém via"
# Measured in testing and then in production: the person who performs the first
# update of a legacy installation is the `update.sh` that was already on the disk —
# the old one — and it only writes APP_IMAGE. The worker falls into the compose
# default (`:stable`, MOBILE channel) and the script ends with "Atualização
# concluída — app no ar e saudável". Nothing on the screen said that the worker was
# left loose; in the next release the channel moves and a `up -d` would take the
# worker alone, with the app in the old version. The function lives in _common.sh of
# the kit and needs to be loaded HERE. Without this, cases whose expected value is
# empty would be considered EMPTY — "comando não encontrado" returns an empty string,
# which matches the expected. Three out of five greens were fake until this line existed.
# shellcheck source=/dev/null
. "$KIT_DIR_TESTE/_common.sh"
command -v pin_incompleto >/dev/null || { echo "  ✗ pin_incompleto não carregou — teste inconclusivo"; FAILS=$((FAILS+1)); }

pin_caso() {  # pin_caso <description> <contents of .env> <expected>
  local d="$1" env="$2" esperado="$3" r
  printf '%s\n' "$env" > "$PROJ/.env.pin"
  r="$(cd "$PROJ" && pin_incompleto .env.pin || true)"
  check "$d" test "$r" = "$esperado"
}
pin_caso "app pinado + worker/scheduler AUSENTES → acusa os dois" \
  "APP_IMAGE=${NS}/deskcommcrm:1.3.0" "worker scheduler"
pin_caso "app pinado + worker em canal móvel → acusa" \
  "APP_IMAGE=${NS}/deskcommcrm:1.3.0
WORKER_IMAGE=${NS}/deskcomm-worker:stable
SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:1.3.0" "worker"
pin_caso "as três na mesma versão → silêncio" \
  "APP_IMAGE=${NS}/deskcommcrm:1.3.0
WORKER_IMAGE=${NS}/deskcomm-worker:1.3.0
SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:1.3.0" ""
pin_caso "app num canal deliberado (:latest) → não é 'metade', silêncio" \
  "APP_IMAGE=${NS}/deskcommcrm:latest" ""
# SINGLE quotes are the object of this case — `install.sh` writes like this. They
# are literal because they are INSIDE the double-quote string; Replacing them with
# doubles CLOSES the string, and the content comes out without any quotation
# marks. Measured: in this way the case becomes byte-by-byte equal to "as três na
# mesma versão" just above, and the label starts to lie about what is being exercised.
pin_caso "valores entre aspas, como o install grava → silêncio" \
  "APP_IMAGE='${NS}/deskcommcrm:1.3.0'
WORKER_IMAGE='${NS}/deskcomm-worker:1.3.0'
SCHEDULER_IMAGE='${NS}/deskcomm-scheduler:1.3.0'" ""
rm -f "$PROJ/.env.pin"



echo "── 11. Autocorreção do pin: preenche lacuna, nunca sobrescreve decisão"
# `agent.sh` (5 min cron) completes the ABSENT pin with the version that
# the running image declares. The rule that makes this safe: missing key
# is omission of old `update.sh`; The key to this is the decision of
# whoever operates — including whether to follow a mobile channel. A cron
# that corrected someone else's choice would be worse than the defect it fixes.
#
# Here docker is dubbed: what is tested is the RULE, not the daemon.
# The path with real image was exercised on the VPS, with real cron.
PIN_DIR="$WORK/autopin"; mkdir -p "$PIN_DIR/bin"
cat > "$PIN_DIR/bin/docker" <<'STUBDOCKER'
#!/usr/bin/env bash
# inspect de contêiner → devolve o nome da imagem; de imagem → devolve a versão
case "$*" in
  # O heredoc é quoted ('STUBDOCKER') para proteger $* e $DUBLE_VERSION, então
  # $NS NÃO é expandido na escrita: ele chega literal aqui e é resolvido quando o
  # dublê RODA, lendo do ambiente (por isso o `export NS` lá em cima). Sem essa
  # resolução o dublê devolvia a string `${NS}/deskcomm-worker:stable` — uma
  # fixture que não representa instalação nenhuma. O `:?` faz o dublê morrer alto
  # se a variável não vier, em vez de devolver um nome começando em "/".
  *"Config.Image"*)  printf '%s/deskcomm-worker:stable\n' "${NS:?dublê de docker sem NS no ambiente}" ;;
  *"image.version"*) printf '%s
' "${DUBLE_VERSION:-1.3.0}" ;;
  *) exit 1 ;;
esac
STUBDOCKER
chmod +x "$PIN_DIR/bin/docker"

autopin() {  # autopin <contents of .env> → echoes what the function fixed
  printf '%s
' "$1" > "$PIN_DIR/.env"
  ( cd "$PIN_DIR" && PATH="$PIN_DIR/bin:$PATH" bash -c \
      ". '$KIT_DIR_TESTE/_common.sh'; completar_pin_ausente .env" 2>/dev/null ) || true
}

R="$(autopin "APP_IMAGE=${NS}/deskcommcrm:1.3.0")"
check "chave AUSENTE → preenche os dois" test "$R" = "worker scheduler"
check "  e grava a versão da imagem em execução, não um canal" \
  grep -q "^WORKER_IMAGE=${NS}/deskcomm-worker:1.3.0$" "$PIN_DIR/.env"
check "  com pull_policy de tag imutável" \
  grep -q "^WORKER_PULL_POLICY=missing$" "$PIN_DIR/.env"

# Run again on the result: nothing to do, and the file does not change.
ANTES_MD5="$(md5sum "$PIN_DIR/.env" | cut -d' ' -f1)"
R="$( ( cd "$PIN_DIR" && PATH="$PIN_DIR/bin:$PATH" bash -c ". '$KIT_DIR_TESTE/_common.sh'; completar_pin_ausente .env" 2>/dev/null ) || true )"
check "idempotente: 2ª passada não corrige nada" test -z "$R"
check "  e não altera um byte do .env" test "$ANTES_MD5" = "$(md5sum "$PIN_DIR/.env" | cut -d' ' -f1)"

# THE RULE THAT PROTECTS THE OPERATOR. If this falls, cron starts overwriting the
# explicit choice — and the decision to implement self-correction is no longer valid.
R="$(autopin "APP_IMAGE=${NS}/deskcommcrm:1.3.0
WORKER_IMAGE=${NS}/deskcomm-worker:stable
SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:stable")"
check "canal móvel EXPLÍCITO → não toca (é decisão de quem opera)" test -z "$R"
check "  o :stable escolhido continua lá, intacto" \
  grep -q "^WORKER_IMAGE=${NS}/deskcomm-worker:stable$" "$PIN_DIR/.env"

R="$(autopin "APP_IMAGE=${NS}/deskcommcrm:1.3.0
WORKER_IMAGE=${NS}/deskcomm-worker:1.3.0
SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:1.3.0")"
check "já pinada → silêncio" test -z "$R"

# Image without the label (local build): there is no version
# to save, and inventing one would be worse than doing nothing.
R="$( printf "APP_IMAGE=${NS}/deskcommcrm:1.3.0\n" > "$PIN_DIR/.env"
      cd "$PIN_DIR" && PATH="$PIN_DIR/bin:$PATH" DUBLE_VERSION="<no value>" bash -c \
        ". '$KIT_DIR_TESTE/_common.sh'; completar_pin_ausente .env" 2>/dev/null || true )"
check "imagem sem label de versão → não inventa pin" test -z "$R"

# ── 11. Repairs that live in a function of the kit are valid ON THE FIRST pass ─────
# `update.sh` loads `_common.sh` on the 16 line, BEFORE the `git checkout` of
# the new tag. Without rereading the file after checkout, the rest of the
# update runs with the functions of the OLD version — and a fix that resides in
# a kit function only arrives in the NEXT update. Measured in production with
# the secret fix in crontab (GHSA-vm36-w42w-rr5v): the old line, with the secret
# written on it, remained in crontab after upgrading to the version that fixes it.
#
# The installation of this case comes from the OLD kit — which is the situation for those
# who have already installed it — and the destination tag has the NEW kit. Just one pass.
echo "── 11. Conserto em função do kit vale já na primeira passada"
CASO11="$WORK/caso11"
cp -R "$PROJ" "$CASO11"
cd "$CASO11" || exit 1
NOVO_COMMON="$WORK/common-novo.sh"
cp hostgator-setup-kit/_common.sh "$NOVO_COMMON"
# OLD kit: the cron line carries the secret, as before the repair.
python3 - "$CASO11/hostgator-setup-kit/_common.sh" <<'PATCH'
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
# A linha do kit ATUAL é a do vigia (#2235): o segundo dreno do host deixou de
# rodar de minuto em minuto e passou a perguntar ao `docker` se o `scheduler`
# desta instalação está no ar antes de drenar. O veículo da prova (uma linha de
# cron que o conserto muda) continua o mesmo; o que mudou foi a forma dela.
nova = 'local cron_line="*/15 * * * * \\"${vigia}\\" \\"${url_drain}\\" \\"${cabecalho}\\" \\"${projeto}\\" ${marcador}"'
velha = 'local cron_line="* * * * * curl -fsS -H \\"Authorization: Bearer ${secret}\\" \\"${url_drain}\\" >/dev/null 2>&1 ${marcador}"'
assert s.count(nova) == 1, "a linha nova do cron mudou de forma: %d ocorrência(s)" % s.count(nova)
s = s.replace(nova, velha)
# O kit de ANTES do conserto não gravava arquivo de cabeçalho nenhum — tirar só a
# linha do cron deixaria o fixture mais moderno que a realidade, e a sabotagem
# deste caso nem alcançaria a prova da permissão 600.
grava = '''  local cabecalho="${PROJECT_DIR:-$PWD}/.env.cron-drain"
  gravar_cabecalho_do_cron "$cabecalho" "$secret" \\
    || { c_ylw "$(t "⚠ não consegui gravar {1} — não ativei o cron das automações." "$cabecalho")"; return 0; }
'''
assert s.count(grava) == 1, "o bloco que grava o cabeçalho mudou de forma: %d" % s.count(grava)
s = s.replace(grava, "")
open(p, "w", encoding="utf-8").write(s)
PATCH
git add -A; git commit --quiet -m "kit antigo (linha do cron com o segredo)"
# Destination tag: NEW kit.
cp "$NOVO_COMMON" hostgator-setup-kit/_common.sh
git add -A; git commit --quiet -m "kit novo (linha do cron aponta para o arquivo)"
git tag v9.9.9
git checkout --quiet HEAD~1   # installation is in the OLD kit
: > "$FAKE_CRONTAB"
rm -f "$CASO11/.env.cron-drain"
bash hostgator-setup-kit/update.sh --to v9.9.9 --skip-backup > "$WORK/saida11.txt" 2>&1
check "a linha do cron é a do vigia e leva o arquivo de cabeçalho (conserto aplicado nesta passada)" \
  bash -c "grep -q 'drain-watchdog.sh' \"$FAKE_CRONTAB\" && grep -q '.env.cron-drain' \"$FAKE_CRONTAB\""
check "  e o segredo NÃO está escrito na linha do cron" \
  bash -c '! grep -q "Authorization: Bearer" "$FAKE_CRONTAB"'
# `stat -c` (GNU) FIRST and `stat -f` (BSD) as the reserve, in this
# order: on Linux, `stat -f %Lp` DOES NOT fail — it responds about the
# FILE SYSTEM and exits 0 — so the reverse order never reaches the
# reserve and the proof fails CI saying the permission is wrong when it
# is right. Measured: failed 1 test in `verify` of #1115, just this one.
modo_do_arquivo() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1" 2>/dev/null; }
check "  o arquivo de cabeçalho nasceu com permissão 600" \
  test "$(modo_do_arquivo "$CASO11/.env.cron-drain")" = "600"
cd "$PROJ" || exit 1

echo "── 12. VPS de outra arquitetura: atualizar se recupera sozinho (issue 1060)"
# The defect: the registry responds "no matching manifest for linux/arm64/v8",
# `pull` does not bring any image and `up -d` dies together. Measured in
# Compose, worker, scheduler and voice — which HAVE `build:` next to `image:` —
# are rebuilt on their own on any pull failure; `app` is left WITHOUT `build:` on
# purpose (#1060), and it is the lack of his image that makes `up -d` fail and
# hand over the decision to the guard, who is the one who judges when the registry
# does not respond. Before the guard, the script ended as if it had worked: the
# CRM remained in the old version and the owner was not notified. Using the
# "Atualizar" button, not even that, because the agent runs alone in cron. The right
# outcome is to build the SAME target version here and say, in Portuguese, what happened.
cd "$PROJ" || exit 1
export DOCKER_BUILD_FEITO="$WORK/build-feito"
rm -f "$DOCKER_BUILD_FEITO"
# Installed in a version earlier than the target: without
# this the rewind guard would fail before reaching `up -d`.
sed -i.bak "s|^APP_IMAGE=.*|APP_IMAGE=${NS}/deskcommcrm:0.9.0|" .env && rm -f .env.bak
: > "$DOCKER_LOG"
export ARQ_DIFERENTE=1
run_update --to v1.1.0
unset ARQ_DIFERENTE
check "termina com sucesso, sem intervenção manual" test "$RC" -eq 0
check "o pull falhou de verdade no meio do caminho" \
  grep -q "no matching manifest for linux/arm64/v8" "$OUTFILE"
check "caiu para o build local do overlay de build" \
  grep -q -- "-f docker-compose.build.yml build" "$DOCKER_LOG"
check "subiu pelo override (pull_policy: never), sem voltar ao registro" \
  grep -q -- "-f docker-compose.build.yml up -d" "$DOCKER_LOG"
check "explica em português o que aconteceu" grep -qF "ready-made images don't work on this VPS" "$OUTFILE"
# The website displays the output's tail (agent.sh: tail -40). An
# explanation only at the top never reaches the person who clicked "Atualizar".
fim_tem() { tail -40 "$OUTFILE" | grep -F "$1" >/dev/null; }
check "e diz no FIM, que é o que o agente manda para a tela" \
  fim_tem "built here on this VPS"

# The happy path does NOT change behavior: image available, no build
# location and no mention of architecture.
sed -i.bak "s|^APP_IMAGE=.*|APP_IMAGE=${NS}/deskcommcrm:0.9.0|" .env && rm -f .env.bak
: > "$DOCKER_LOG"
run_update --to v1.1.0
check "caminho feliz: conclui normalmente" test "$RC" -eq 0
check "caminho feliz: não constrói nada aqui (não paga o build à toa)" \
  bash -c "! grep -q 'docker-compose.build.yml' '$DOCKER_LOG'"
check "caminho feliz: a saída não fala em arquitetura nem em construção local" \
  bash -c "! grep -qiE 'architecture|built here on this VPS' '$OUTFILE'"

# install.sh's 9 step had the SAME hole as the unguarded `up -d`, and so
# did its exit. Recovery is the SAME function as _common.sh, exercised
# above from end to end by update.sh; here it is proven that install.sh
# calls it — and right after `up -d` that it can fail, not anywhere else.
#
# The grep window was -A1 and became -A6 at #2631: the gate
# `build_local_permitido` entered EXACTLY between the `if ! dc up -d;
# then` and the recovery call, and -A1 started to point to the gate. The
# intention of the test has not changed (the recovery is in the `up -d`
# block); what we gained is the second half of the same rule: the gate
# comes BEFORE building. The behavior of both sides — open gate and closed
# gate — is proved end-to-end in tests/shell/install-portao-do-build.test.sh.
check "install.sh consulta o portão build_local_permitido no mesmo bloco do up -d, antes de chamar a recuperação" \
  bash -c "b=\"\$(grep -A6 'if ! dc up -d; then' '$REPO_ROOT/hostgator-setup-kit/install.sh')\"; printf '%s\n' \"\$b\" | grep -q build_local_permitido && printf '%s\n' \"\$b\" | grep -q construir_aqui_e_subir"

echo "── 12b. Worker, scheduler e voz com image: + build:; o app SEM build:, de propósito (#1060)"
# The good part in Compose is: with `image:` + `build:` in the same block,
# `up -d` BUILDS on ANY pull failure (non-existent tag, registration out
# via DNS, "no matching manifest", with `pull_policy` `always`, `missing`
# or without the key) — it is the `up -d` escape by hand that the messages
# in the kit itself teach (`docker compose ... up -d`), and the worker,
# scheduler and voice build is cheap (`pnpm install` and `apk add`). `app`
# is left WITHOUT `build:` on purpose, and it is the other side of the same
# measurement criterion: it is the only heavy build, and with `build:` here
# Compose would build Next alone on ANY pull failure — update.sh's
# `build_local_permitido` gate, which refuses to build with the register out, is
# only consulted when `up -d` FAILS (#1955). Whoever wants to build the app uses the
# docker-compose.build.yml, which passes APP_VERSION as an argument (hence
# `build:` he would go out with `APP_VERSION=dev`). `build:`-only
# service remains prohibited (1 invariant of the packaging doctrine)
# — so the test requires BOTH keys in the services they build.
# Sabotage: putting `build:` back into `app` at docker-compose.prod.yml
# fails the unit test (packaging-artifact-of-the-client) And this proof.
bloco_do_servico() { # <name> → block (4 spaces) of the service in the production compose
  awk -v alvo="  $1:" '
    $0 == alvo { dentro = 1; next }
    dentro && /^  [A-Za-z0-9_-]+:$/ { exit }
    dentro { print }
  ' "$REPO_ROOT/docker-compose.prod.yml"
}
# `grep -q` inside `set -o pipefail` is trapped (grep closes the pipe early and the
# awk exits through SIGPIPE), so reading is done line by line in bash: less
# processes and no false reds because of the instrument itself. The
# non-empty value rule is from the unit test (packaging-artefato-do-cliente),
# which parses the entire YAML — here what matters is the PRESENCE of the key.
tem_chave() { # <block> <line prefix> → 0 when any line starts with it
  local bloco="$1" pref="$2" linha
  while IFS= read -r linha; do
    case "$linha" in
      "$pref"*) return 0 ;;
    esac
  done <<< "$bloco"
  return 1
}
imagem_e_build_juntos() { # <service> → 0 when image: and build: coexist in the block
  local bloco
  bloco="$(bloco_do_servico "$1")"
  [ -n "$bloco" ] || return 1
  tem_chave "$bloco" "    image:" || return 1
  tem_chave "$bloco" "    build:" || return 1
  return 0
}
for svc in worker scheduler voice-agent; do
  check "o serviço '$svc' declara image: e build: no mesmo bloco" \
    imagem_e_build_juntos "$svc"
done

# The other side of the measurement criterion, inverted: `app` declares
# `image:` (never build-only) and DOES NOT declare `build:` — on
# purpose. It's the lack of his image that makes `up -d` fail and delivers
# the decision to update.sh's gate; with `build:` here Compose would
# build Next itself on ANY pull failure and the gate would never be consulted.
app_sem_build() {
  local bloco
  bloco="$(bloco_do_servico app)"
  [ -n "$bloco" ] || return 1
  tem_chave "$bloco" "    image:" || return 1
  if tem_chave "$bloco" "    build:"; then
    echo "o serviço 'app' ganhou build: no compose de produção"
    return 1
  fi
  return 0
}
check "o serviço 'app' declara image: e NÃO declara build: (o portão depende do up -d falhar)" \
  app_sem_build

# The other side of the measurement criterion: `build:` is only for OUR
# images. Building a third-party binary would mean building something on
# the client's VPS that no one here maintains — waha, redis, srh, caddy,
# asterisk and wacalls are upstream and continue to be pulled from the registry.
nenhum_build_upstream() {
  local svc
  for svc in waha redis srh caddy asterisk wacalls; do
    if tem_chave "$(bloco_do_servico "$svc")" "    build:"; then
      echo "serviço upstream ganhou build: $svc"
      return 1
    fi
  done
  return 0
}
check "nenhum serviço upstream ganhou build: (worker, scheduler e voz são as únicas com build:)" \
  nenhum_build_upstream

echo "── 13. \"Nada a atualizar\" derruba o aviso de manutenção preso (PR #1524)"
# Measured on a real VPS: the update died after uploading the warning, with the new
# tag already on the disk. Every subsequent execution fell into early exit and the
# warning — which holds the network nickname `app` — continued responding 503 for 6:30.
cd "$PROJ" || exit 1
: > "$DOCKER_LOG"
rm -f "$FAKE_CRONTAB"
IMAGEM_EM_DIA=1 AVISO_PRESO=1 run_update --to v1.1.0
check "sai com sucesso pela saída \"nada a atualizar\"" test "$RC" -eq 0
check "  no-op ainda instala o cron do agente" grep -q "cd ${PROJ} && bash hostgator-setup-kit/agent.sh" "$FAKE_CRONTAB"
check "  e a saída é mesmo a antecipada" grep -qF "Nothing to update" "$OUTFILE"
check "  não rodou o backup (não virou atualização)" test ! -f "$BACKUP_MARK"
check "  removeu o contêiner do aviso" grep -q "rm -f deskcomm-manutencao" "$DOCKER_LOG"
check "  e contou a quem opera" grep -qF "maintenance notice stuck" "$OUTFILE"
check "  e ensina a concluir com --force" grep -q -- "--to v1.1.0 --force" "$OUTFILE"
: > "$DOCKER_LOG"
IMAGEM_EM_DIA=1 run_update --to v1.1.0
check "sem aviso de pé: não mexe em contêiner nenhum" \
  bash -c "! grep -q 'rm -f deskcomm-manutencao' '$DOCKER_LOG'"
check "  e não fala de aviso preso" bash -c "! grep -qF 'maintenance notice stuck' '$OUTFILE'"

echo "── 14. O par VAPID nasce também quando não há versão nova (ADR-0006, D6)"
# The Notifications screen tells you to run the update WITHOUT --force. Those who are
# already on the latest version exit through the "nada a atualizar" exit, and those
# who follow main exit via the previous version refusal: in both cases the pair has to
# be created, and the app and the worker have to rise again to read it from the .env.
sem_vapid() { { grep -v 'VAPID_' .env || true; } > .env.sem && mv .env.sem .env; }
tamanho_da_publica() { sed -n 's/^VAPID_PUBLIC_KEY=//p' .env | tail -1 | tr -d "\"'" | awk '{print length}'; }
cd "$PROJ" || exit 1
sem_vapid; : > "$DOCKER_LOG"
IMAGEM_EM_DIA=1 run_update --to v1.1.0
check "\"nada a atualizar\" sai com sucesso" test "$RC" -eq 0
check "  e cria o par no .env" test "$(tamanho_da_publica)" = 87
check "  e sobe de novo o app e o worker para lerem o par" grep -q "up -d --no-deps app worker" "$DOCKER_LOG"
check "  sem baixar imagem nova (pull_policy never no app e no worker)" grep -qx "pull_policy=never/never" "$DOCKER_LOG"
check "  sem virar atualização (não rodou o backup)" test ! -f "$BACKUP_MARK"
cp .env .env.com-par; : > "$DOCKER_LOG"
IMAGEM_EM_DIA=1 run_update --to v1.1.0
check "2ª passada: o par segue o mesmo" cmp -s .env .env.com-par
check "  e não reinicia nada à toa" bash -c "! grep -q 'up -d --no-deps app worker' '$DOCKER_LOG'"
rm -f .env.com-par
sem_vapid; : > "$DOCKER_LOG"
run_update --to v0.9.0
check "recusa de versão anterior (quem segue a main) também cria o par" test "$(tamanho_da_publica)" = 87
check "  e sobe de novo o app e o worker" grep -q "up -d --no-deps app worker" "$DOCKER_LOG"
check "  sem baixar imagem nova, mesmo seguindo a main" grep -qx "pull_policy=never/never" "$DOCKER_LOG"
check "  e a recusa diz que as chaves foram a única mudança" grep -q "Não mexi em nada além das chaves dos avisos" "$OUTFILE"
: > "$DOCKER_LOG"
run_update --to v0.9.0
check "recusa com o par já presente: não reinicia nada" bash -c "! grep -q 'up -d --no-deps app worker' '$DOCKER_LOG'"
check "  e diz só 'Não mexi em nada', sem citar as chaves" bash -c "grep -q 'Não mexi em nada: nem no banco' '$OUTFILE' && ! grep -q 'além das chaves' '$OUTFILE'"

if [ "$FAILS" -eq 0 ]; then echo "OK — todas as provas passaram."; else echo "FALHOU — $FAILS prova(s)."; fi
exit $((FAILS > 0))
