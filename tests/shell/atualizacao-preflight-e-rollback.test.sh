#!/usr/bin/env bash
# Proof of issue #1955 criteria: `update.sh` cannot take
# installation offline when image registration is unresponsive.
#
#   bash tests/shell/atualizacao-preflight-e-rollback.test.sh
#
# ## The defect (actual installation HostGator, reproduced 2x)
#
# When updating from the screen, the Docker resolver saturated (`[resolver]
# more than 1024 concurrent queries`, `dial udp 8.8.4.4:53: i/o timeout`),
# `pull` and `up -d` died, the script fell into the LOCAL CONSTRUCTION
# fallback (OOM in `next-build`) and the app exited without returning: services
# in `Created`/`Exited`, 502 for everyone, until a manual restart from Docker.
#
# ## The three cases under test
#
#   1. FAILED PREFLIGHT STOPS NOTHING — if the registry/DNS does not respond there
#      forward, the update refuses (RC 3) before backup, checkout
#      and any `docker stop`: the current version remains untouched;
#   2. NO REGISTRATION IN THE MIDDLE OF UPDATE — local build is NOT triggered by
#      default, the run ends with persisted diagnosis, and NO service
#      ends in `Created`/`Exited` (rollback returns the previous version);
#   3. CONTROL — with `DESKCOMM_BUILD_LOCAL=1` (who wants it on purpose) the
#      build happens and the update closes live. Without this
#      control, code that never built would pass the 2 case by accident.
#
# Nothing here touches the machine of the person running it: `docker`,
# `crontab`, `flock`, `curl` and `uname` are doubles, no containers go up,
# no real crontab is written, and the git repository is disposable (mktemp).
set -uo pipefail
# Git isolation: an inherited GIT_DIR (suite run from within a hook
# or a `rebase --exec`) overrides all `cd`/`git init` from the
# disposable repositories below. Zeroes the local git environment and
# gives the identity per environment: no test here measures the author.
unset $(git rev-parse --local-env-vars)
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.t

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# The namespace of images, read from SOURCE (_common.sh) rather than repeated here.
NS="$(sed -n 's/^IMG_NS="\(.*\)"$/\1/p' "$RAIZ/hostgator-setup-kit/_common.sh" | head -1)"
[ -n "$NS" ] || { echo "não consegui ler IMG_NS de _common.sh"; exit 1; }
export NS

falhas=0
ok()  { printf '  ✓ %s\n' "$1"; }
nao() { printf '  ✗ %s\n     esperava: %s\n     veio:     %s\n' "$1" "$2" "$3"; falhas=$((falhas + 1)); }
nao_contem() { ! grep -q -- "$1" "$2"; }

WORK="$(mktemp -d)"
# Range guard: with TMPDIR pointing to non-existent directory the
# `mktemp` fails and WORK is EMPTY — then "$WORK/bin/docker" becomes /bin/docker and the
# stunt drivers overwrite the binaries of the rider's machine.
if [ -z "$WORK" ] || [ ! -d "$WORK" ] || [ "$WORK" = / ]; then
  echo "abortado: mktemp -d não devolveu um sandbox (WORK='$WORK')" >&2
  exit 1
fi
trap 'rm -rf "$WORK"' EXIT
REAL_UNAME="$(command -v uname)"

# ── test doubles ───────────────────────────────── ─────────────────────────────────
mkdir -p "$WORK/bin"
export DOCKER_LOG="$WORK/docker.log"
export FAKE_CRONTAB="$WORK/crontab.txt"
export DUB="$WORK/dub"
mkdir -p "$DUB"

# `docker` is the entire theater of this event. It
# maintains a MODEL of the installation in `$DUB`: registry
#   — the image registry is reachable (blackout sum)
#   local-images — tags that exist on the disk of this "VPS"
#   state.txt — "serviço estado" of each container (running/created/exited)
#
# And it is faithful to what happened on the real VPS: `pull` dies And the
# record disappears in the same pass (this is how a DNS blackout manifests
# itself), `up -d` with an image that is not on the disk leaves the service in
# `created` and leaves 1, and the overlay build publishes the tag on the disk.
cat > "$WORK/bin/docker" <<'DUBLE'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
ESTADO="$DUB/estado.txt"
# Caso 6: o daemon travado pelo resolver saturado — todo comando fica preso.
[ -f "$DUB/trava" ] && exec sleep 20

reg() {  # reg <serviço> <estado>
  local s="$1" e="$2" tmp="$ESTADO.tmp.$$"
  grep -v "^$s " "$ESTADO" 2>/dev/null > "$tmp" || true
  printf '%s %s\n' "$s" "$e" >> "$tmp"
  mv "$tmp" "$ESTADO"
}

# Caso 5: a versão NOVA sobe o app, mas o worker cai (`exited`) ou nem chega
# a existir no `ps` (`some`) — o critério 6 da issue. Vale para todo `up` da
# 0.9.0 (o do build e o do proxy); o da volta, na 0.8.0, sobe inteiro.
queda_da_versao_nova() {
  [ "${APP_IMAGE##*:}" = 0.9.0 ] || return 0
  if [ -f "$DUB/worker-exited" ]; then reg worker exited; fi
  if [ -f "$DUB/worker-some" ]; then
    grep -v '^worker ' "$ESTADO" > "$ESTADO.tmp.$$"; mv "$ESTADO.tmp.$$" "$ESTADO"
  fi
  return 0
}

case "${1:-}" in
  info|ps|image|inspect|images|run|network|start|rm|volume|logs) exit 0 ;;
  buildx)
    # `docker buildx version`: o plugin existe, salvo no caso 7.
    if [ "${2:-}" = version ]; then [ -f "$DUB/sem-buildx" ] && exit 1; exit 0; fi
    # `docker buildx imagetools inspect` é a SONDA do registro: só responde
    # enquanto `$DUB/registro` existir — e, com ele de pé, só para as imagens
    # cuja publicação TERMINOU (`$DUB/voz-pronta` é o interruptor do caso 4).
    [ -f "$DUB/registro" ] || exit 1
    case "$*" in
      *deskcomm-voice-agent*) [ -f "$DUB/voz-pronta" ] || exit 1 ;;
    esac
    exit 0 ;;
esac

if [ "${1:-}" = compose ]; then
  args="$*"
  case "$args" in
    *"docker-compose.build.yml"*)
      # O overlay de build local: o `build` publica a tag no disco e o `up`
      # sobe tudo, como numa VPS de verdade depois da construção.
      case "$args" in *" build"*) printf '0.9.0\n' >> "$DUB/imagens-locais" ;; esac
      for s in app worker scheduler caddy; do reg "$s" running; done
      queda_da_versao_nova
      exit 0 ;;
    *" exec "*)
      printf 'healthy\n{"data":{"status":"healthy","version":"0.9.0","checks":{"supabase":{"status":"ok","latency_ms":12}}}}\n'
      exit 0 ;;
    *" pull"*)
      # O pull falha E o registro cai junto: o apagão que a issue descreve.
      rm -f "$DUB/registro"
      exit 1 ;;
    *" stop "*)
      for s in app worker scheduler; do reg "$s" exited; done
      exit 0 ;;
    *" up "*)
      # A imagem pedida está no disco? O `.env` exportado diz qual é — e é
      # por isso que o rollback só funciona se voltar TAMBÉM as variáveis do
      # ambiente: o compose (e este dublê) preferem o ambiente ao `.env`.
      tag="${APP_IMAGE##*:}"
      if [ -n "$tag" ] && grep -qx "$tag" "$DUB/imagens-locais" 2>/dev/null; then
        for s in app worker scheduler caddy; do reg "$s" running; done
        queda_da_versao_nova
        exit 0
      fi
      for s in app worker scheduler; do reg "$s" created; done
      exit 1 ;;
    *" ps "*)
      cat "$ESTADO" 2>/dev/null
      exit 0 ;;
  esac
fi
exit 0
DUBLE

# `crontab` saves the table in a file: update.sh installs the agent line.
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
[ "${1:-}" = "-l" ] && { [ -f "$FAKE_CRONTAB" ] && cat "$FAKE_CRONTAB"; exit 0; }
[ "${1:-}" = "-" ] && { cat > "$FAKE_CRONTAB"; exit 0; }
exit 0
STUB
# flock does not exist on macOS and kit depends on it; is not under proof here.
cat > "$WORK/bin/flock" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
# curl: none of this file's output touches the network.
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '{"tag_name":"v0.9.0"}\n'
STUB
# `uname -m` responds x86_64: _common.sh refuses update.sh outside of
# amd64/arm64, and the processor running the suite is not the target of any of these tests.
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf 'x86_64\n'; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
chmod +x "$WORK/bin/docker" "$WORK/bin/crontab" "$WORK/bin/flock" "$WORK/bin/curl" "$WORK/bin/uname"
export PATH="$WORK/bin:$PATH"

# ── Fixture ─────────────────────────────────────────────────────────────────
# A VPS that IS ALREADY live, at 0.8.0, with the four images pinned in the
# .env — this is the state of whoever clicks on "Atualizar" on the screen.
montar_instalacao() {  # montar_instalacao <root>
  local raiz="$1" proj="$1/deskcommcrm"
  mkdir -p "$proj/supabase"
  cp -RL "$RAIZ/hostgator-setup-kit" "$proj/"
  # The backup double writes the mark ONLY if it is executed — this is
  # how the 1 case proves that the preflight aborted before the backup.
  case "$proj/hostgator-setup-kit/backup.sh" in
    "$RAIZ"/*) echo "recuso plantar o dublê dentro do repo"; exit 1 ;;
  esac
  cat > "$proj/hostgator-setup-kit/backup.sh" <<STUB
#!/usr/bin/env bash
printf 'zero=%s\n' "\$0" > "$raiz/marca-backup"
STUB
  chmod +x "$proj/hostgator-setup-kit/backup.sh"
  printf 'select 1;\n' > "$proj/supabase/baseline.sql"
  printf 'services:\n  app:\n    image: \${APP_IMAGE:-x}\n' > "$proj/docker-compose.prod.yml"
  # The build overlay needs to EXIST in the project: without it `-f` dies
  # before any build and the 3 case (control) would measure something else.
  cp "$RAIZ/docker-compose.build.yml" "$proj/"
  cat > "$proj/.env" <<ENV
APP_IMAGE=${NS}/deskcommcrm:0.8.0
APP_PULL_POLICY=missing
WORKER_IMAGE=${NS}/deskcomm-worker:0.8.0
WORKER_PULL_POLICY=missing
SCHEDULER_IMAGE=${NS}/deskcomm-scheduler:0.8.0
SCHEDULER_PULL_POLICY=missing
VOICE_AGENT_IMAGE=${NS}/deskcomm-voice-agent:0.8.0
VOICE_AGENT_PULL_POLICY=missing
WAHA_IMAGE=devlikeapro/waha:latest-2026.7.2
SUPABASE_DB_URL=postgresql://x/y
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br
INTERNAL_SECRET=segredo
NUVEMSHOP_OAUTH_ENCRYPTION_KEY=chave
ENV
  chmod 600 "$proj/.env"
  (
    cd "$proj" || exit 1
    git init --quiet
    # The 8* cases need a file that the target version SWITCHES (version.txt)
    # and one that it BRINGS and the top one does not have (so-na-version.txt).
    printf 'alvo\n' > versao.txt
    printf 'nova\n' > so-na-versao.txt
    git add -A
    git commit --quiet -m "v0.9.0"
    git tag v0.9.0
    echo topo > topo.txt
    printf 'topo\n' > versao.txt
    git rm --quiet so-na-versao.txt
    git add -A
    git commit --quiet -m "topo da main"
  ) >/dev/null 2>&1
}

# The state of "VPS" between cases: record reachable, 0.8.0 on disk, all in the air.
preparar_vps() {
  : > "$DOCKER_LOG"
  : > "$DUB/estado.txt"
  local s
  for s in app worker scheduler caddy; do printf '%s running\n' "$s" >> "$DUB/estado.txt"; done
  printf '0.8.0\n' > "$DUB/imagens-locais"
  : > "$DUB/registro"                          # the record is reachable
  : > "$DUB/voz-pronta"                        # and the FOUR images published
  rm -f "$DUB/worker-exited" "$DUB/worker-some" "$DUB/trava" "$DUB/sem-buildx"
}

# rodar_update <root> <output> [VAR=value ...] → status in RC RELATIVE
# invocation on purpose, and `< /dev/null` to not get stuck in a `read -p`.
rodar_update() {
  local raiz="$1" saida="$2"; shift 2
  RC=0
  ( cd "$raiz" && env "$@" bash deskcommcrm/hostgator-setup-kit/update.sh \
      --to v0.9.0 --force ) > "$saida" 2>&1 < /dev/null || RC=$?
}

fora_do_ar() { grep -cE ' (created|exited)$' "$DUB/estado.txt" 2>/dev/null || true; }

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 1 — preflight falho: recusa ANTES de parar qualquer coisa"
preparar_vps
rm -f "$DUB/registro"                      # registry/DNS inaccessible
R1="$WORK/caso1"; mkdir -p "$R1"; montar_instalacao "$R1"
OUT1="$WORK/saida1.txt"
rodar_update "$R1" "$OUT1"; RC1="$RC"
DIAG1="$R1/deskcommcrm/.deskcomm-update-diagnostico.log"

if [ "$RC1" -eq 3 ]; then
  ok "o update RECUSOU sem começar (RC 3 — o agente não tenta desfazer)"
else
  nao "recusa antes de tudo" "RC 3" "RC $RC1"
fi
if grep -qiE 'image registry|DNS|preflight' "$OUT1"; then
  ok "e diz o MOTIVO (registro/DNS), não uma falha muda"
else
  nao "motivo da recusa" "frase citando registro/DNS" "$(tail -3 "$OUT1" | tr '\n' ' ')"
fi
if [ ! -f "$R1/marca-backup" ]; then
  ok "o backup NUNCA rodou (a recusa veio antes dele)"
else
  nao "backup não iniciado" "marca-backup ausente" "marca-backup foi criada"
fi
if grep -qE ' stop | up -d| rm -f' "$DOCKER_LOG"; then
  nao "nenhum serviço foi parado/recriado" "sem stop/up/rm no log do docker" \
      "$(grep -E ' stop | up -d| rm -f' "$DOCKER_LOG" | head -2 | tr '\n' ';')"
else
  ok "nenhum serviço foi parado, recriado ou removido"
fi
if grep -q "^APP_IMAGE=$NS/deskcommcrm:0.8.0$" "$R1/deskcommcrm/.env"; then
  ok "o .env segue apontando para a versão de antes (0.8.0)"
else
  nao ".env intocado" "APP_IMAGE=:0.8.0" "$(grep '^APP_IMAGE=' "$R1/deskcommcrm/.env")"
fi
if [ -f "$DIAG1" ]; then
  ok "o run terminou com diagnóstico PERSISTIDO"
else
  nao "diagnóstico persistido" ".deskcomm-update-diagnostico.log existe" "arquivo ausente"
fi
if [ -f "$DIAG1" ] && grep -qiE 'registry|failure' "$DIAG1"; then
  ok "e o diagnóstico é legível (cita a causa e o status)"
else
  nao "diagnóstico legível" "cita registro/falha" "$(tail -3 "$DIAG1" 2>/dev/null | tr '\n' ' ')"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 2 — registro cai NO MEIO do update: sem build local e sem serviço morto"
preparar_vps
R2="$WORK/caso2"; mkdir -p "$R2"; montar_instalacao "$R2"
OUT2="$WORK/saida2.txt"
rodar_update "$R2" "$OUT2"; RC2="$RC"
DIAG2="$R2/deskcommcrm/.deskcomm-update-diagnostico.log"

if [ "$RC2" -ne 0 ]; then
  ok "o update terminou como FALHA (RC $RC2), não como sucesso"
else
  nao "run com falha" "RC diferente de 0" "RC 0"
fi
if grep -q 'docker-compose.build.yml' "$DOCKER_LOG"; then
  nao "NÃO dispara build local quando o registro não responde" \
      "sem '-f docker-compose.build.yml'" \
      "$(grep 'docker-compose.build.yml' "$DOCKER_LOG" | head -1)"
else
  ok "o build local NÃO foi disparado (o registro não respondia)"
fi
if grep -qE ' (created|exited)$' "$DUB/estado.txt"; then
  nao "nenhum serviço em Created/Exited" "tudo running" \
      "$(grep -E ' (created|exited)$' "$DUB/estado.txt" | tr '\n' ' ')"
else
  ok "NENHUM serviço saiu em Created/Exited — o rollback religou o que estava no ar"
fi
for chave in APP WORKER SCHEDULER VOICE_AGENT; do
  if grep -q "^${chave}_IMAGE=$NS/.*:0.8.0$" "$R2/deskcommcrm/.env"; then
    ok "o pin ${chave}_IMAGE voltou para a versão anterior (0.8.0)"
  else
    nao "rollback do pin ${chave}_IMAGE" "…:0.8.0" \
        "$(grep "^${chave}_IMAGE=" "$R2/deskcommcrm/.env" 2>/dev/null)"
  fi
done
if [ -f "$DIAG2" ] && grep -qE '^status:[[:space:]]+FAILURE' "$DIAG2"; then
  ok "diagnóstico persistido e legível, com o desfecho da falha"
else
  nao "diagnóstico da falha" "arquivo com status de falha" \
      "$(tail -4 "$DIAG2" 2>/dev/null | tr '\n' ' ')"
fi
if grep -qiE 'registry|DESKCOMM_BUILD_LOCAL' "$OUT2"; then
  ok "a saída explica POR QUE não construiu e como construir de propósito"
else
  nao "explicação na saída" "menção ao registro ou a DESKCOMM_BUILD_LOCAL" \
      "$(tail -3 "$OUT2" | tr '\n' ' ')"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 3 — CONTROLE: com DESKCOMM_BUILD_LOCAL=1 o build ACONTECE"
# Without this control, code that never built would pass the 2 case by
# accident (the docker log would be empty of build for any other reason).
preparar_vps
R3="$WORK/caso3"; mkdir -p "$R3"; montar_instalacao "$R3"
OUT3="$WORK/saida3.txt"
rodar_update "$R3" "$OUT3" DESKCOMM_BUILD_LOCAL=1; RC3="$RC"
DIAG3="$R3/deskcommcrm/.deskcomm-update-diagnostico.log"

if grep -q -- '-f docker-compose.build.yml build' "$DOCKER_LOG"; then
  ok "o build local foi EXECUTADO (prova que o que trava o caso 2 é o portão)"
else
  nao "build local executado" "docker compose … -f docker-compose.build.yml build" \
      "$(grep -c 'docker-compose.build.yml' "$DOCKER_LOG") ocorrência(s)"
fi
if [ "$RC3" -eq 0 ] && grep -qF '✓ Update complete' "$OUT3"; then
  ok "a atualização fechou no ar (RC 0, 'Atualização concluída')"
else
  nao "atualização concluída" "RC 0 com a frase final" "RC $RC3"
fi
if grep -qE ' (created|exited)$' "$DUB/estado.txt"; then
  nao "todos os serviços de pé" "sem created/exited" \
      "$(grep -E ' (created|exited)$' "$DUB/estado.txt" | tr '\n' ' ')"
else
  ok "app, worker, scheduler e proxy saíram SAUDÁVEIS"
fi
if grep -q "^APP_IMAGE=$NS/deskcommcrm:0.9.0$" "$R3/deskcommcrm/.env"; then
  ok "sem rollback: o .env ficou na versão nova (0.9.0)"
else
  nao ".env na versão nova" "APP_IMAGE=:0.9.0" "$(grep '^APP_IMAGE=' "$R3/deskcommcrm/.env")"
fi
if [ -f "$DIAG3" ] && grep -qiE 'concluído|sucesso' "$DIAG3"; then
  ok "o run de sucesso TAMBÉM deixa diagnóstico (status legível)"
else
  nao "diagnóstico do sucesso" "status de concluído" \
      "$(tail -4 "$DIAG3" 2>/dev/null | tr '\n' ' ')"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 3b — a saída de escape vale com o registro FORA desde o início"
# Gate refusal teaches `DESKCOMM_BUILD_LOCAL=1 … --force`. With
# registration still out, preflight cannot rightly refuse this request.
preparar_vps
rm -f "$DUB/registro"
R3B="$WORK/caso3b"; mkdir -p "$R3B"; montar_instalacao "$R3B"
OUT3B="$WORK/saida3b.txt"
rodar_update "$R3B" "$OUT3B" DESKCOMM_BUILD_LOCAL=1; RC3B="$RC"
if [ "$RC3B" -eq 0 ] && grep -q -- '-f docker-compose.build.yml build' "$DOCKER_LOG"; then
  ok "com DESKCOMM_BUILD_LOCAL=1 o preflight não recusa: construiu e concluiu (RC 0)"
else
  nao "saída de escape aceita" "RC 0 com build local" "RC $RC3B; $(grep -m1 'Motivo' "$OUT3B")"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 5 — critério 6: app saudável com outro serviço fora do ar VOLTA a versão"
# The app responds, but the new version's worker crashed (`exited`) or didn't even
# appear in `ps`. The update cannot close as a success: it has to exit with failure and
# return the pins. The control with everything `running` is the 3 case, which concludes.
for jeito in exited some; do
  preparar_vps
  : > "$DUB/worker-$jeito"
  R5="$WORK/caso5-$jeito"; mkdir -p "$R5"; montar_instalacao "$R5"
  OUT5="$WORK/saida5-$jeito.txt"
  rodar_update "$R5" "$OUT5" DESKCOMM_BUILD_LOCAL=1; RC5="$RC"
  if [ "$RC5" -ne 0 ] && grep -qF 'services did NOT start: worker' "$OUT5"; then
    ok "worker $jeito: a atualização FALHOU e nomeou o worker (RC $RC5)"
  else
    nao "worker $jeito acusado" "RC≠0 e 'NÃO subiram: worker'" "RC $RC5; $(tail -2 "$OUT5" | tr '\n' ' ')"
  fi
  if grep -q "^APP_IMAGE=$NS/deskcommcrm:0.8.0$" "$R5/deskcommcrm/.env" \
     && grep -q "^WORKER_IMAGE=$NS/deskcomm-worker:0.8.0$" "$R5/deskcommcrm/.env"; then
    ok "worker $jeito: os pins voltaram para a versão anterior (0.8.0)"
  else
    nao "worker $jeito: pins de volta" "…:0.8.0" "$(grep -E '^(APP|WORKER)_IMAGE=' "$R5/deskcommcrm/.env" | tr '\n' ' ')"
  fi
done

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 4 — critério 1: release com imagem faltando NÃO é oferecida"
# shellcheck disable=SC1091
. "$RAIZ/hostgator-setup-kit/_common.sh"
set +e
preparar_vps
v="$(veredito_das_imagens_da_release 0.9.0)"
if [ "$v" = "prontas" ]; then ok "as quatro prontas: a release pode ser anunciada"
else nao "as quatro prontas" "prontas" "$v"; fi

rm -f "$DUB/voz-pronta"
v="$(veredito_das_imagens_da_release 0.9.0)"
if [ "$v" = "incompleta" ]; then ok "voz sem publicar: a release está INCOMPLETA e não se oferece"
else nao "release incompleta" "incompleta" "$v"; fi
v="$(veredito_das_imagens_da_release v0.9.0)"
if [ "$v" = "incompleta" ]; then ok "e o 'v' da tag não confunde a sonda"
else nao "sonda com o v da tag" "incompleta" "$v"; fi

rm -f "$DUB/registro"
v="$(veredito_das_imagens_da_release 0.9.0)"
if [ "$v" = "indisponivel" ]; then
  ok "CONTROLE: registro fora → indisponível, que é o estado que NÃO cala o agente"
else nao "registro fora" "indisponivel" "$v"; fi

AGENTE="$(cat "$RAIZ/hostgator-setup-kit/agent.sh")"
case "$AGENTE" in
  *veredito_das_imagens_da_release*) ok "o agent.sh consulta as QUATRO imagens antes de anunciar" ;;
  *) nao "agent.sh consulta as quatro" "chamada a veredito_das_imagens_da_release" "ausente" ;;
esac
case "$AGENTE" in
  *'= "incompleta"'*) ok "e só cala quando há imagem FALTANDO (incompleta)" ;;
  *) nao "silencia em incompleta" 'teste contra "incompleta"' "ausente" ;;
esac

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 6 — Docker travado: a conferência e o diagnóstico têm PRAZO"
# The diagnostic runs on the exit trigger, even when the preflight refused
# because Docker didn't respond: without a deadline on `ps`, the update would
# never finish. The `timeout` here shortens any deadline to 2s (and it
# exists on macOS, which doesn't have one), so the test doesn't cost 30s per call.
mkdir -p "$WORK/bin-prazo"
cat > "$WORK/bin-prazo/timeout" <<'STUB'
#!/usr/bin/env bash
shift
"$@" & p=$!
( sleep 2; kill -TERM "$p" ) >/dev/null 2>&1 & k=$!
wait "$p"; rc=$?
kill "$k" 2>/dev/null
exit "$rc"
STUB
chmod +x "$WORK/bin-prazo/timeout"
PATH_ANTES="$PATH"; PATH="$WORK/bin-prazo:$PATH"
preparar_vps
: > "$DUB/trava"
inicio=$SECONDS; fora6="$(servicos_fora_do_ar)"; dur=$((SECONDS - inicio))
if [ "$dur" -lt 10 ] && [ -z "$fora6" ]; then
  ok "servicos_fora_do_ar volta em ${dur}s com o Docker travado, e 'não sei' não acusa ninguém"
else
  nao "conferência com prazo" "menos de 10s e lista vazia" "${dur}s, lista '$fora6'"
fi
DIAGNOSTICO_ARQUIVO="$WORK/diag6.log"
inicio=$SECONDS; diagnostico_de_atualizacao 3; dur=$((SECONDS - inicio))
if [ "$dur" -lt 10 ] && grep -q 'não respondeu' "$DIAGNOSTICO_ARQUIVO" 2>/dev/null; then
  ok "o diagnóstico volta em ${dur}s e escreve que o Docker não respondeu"
else
  nao "diagnóstico com prazo" "menos de 10s e 'não respondeu' no arquivo" "${dur}s; $(tail -2 "$DIAGNOSTICO_ARQUIVO" 2>/dev/null | tr '\n' ' ')"
fi
rm -f "$DUB/trava"
PATH="$PATH_ANTES"

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 7 — sem o plugin buildx, o motivo diz buildx, não DNS"
preparar_vps
: > "$DUB/sem-buildx"
motivo7="$(preflight_atualizacao 0.9.0)"; rc7=$?
if [ "$rc7" -ne 0 ] && printf '%s' "$motivo7" | grep -q 'buildx' \
   && ! printf '%s' "$motivo7" | grep -q 'DNS'; then
  ok "recusa nomeando o plugin buildx ausente"
else
  nao "motivo do buildx ausente" "rc≠0 citando buildx e não DNS" "rc $rc7: $motivo7"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 7b — a remediação manda instalar o pacote que ESTA VPS tem (#2754)"
# Measured defect: the reason was to install `docker-buildx-plugin`, which
# is the name of the official Docker repository — on an Ubuntu VPS with
# Docker from the Ubuntu repository, `apt-get install` returns "E: Não é
# possível encontrar o pacote". The right name comes out of the apt's LOCAL cache,
# so the two `apt-cache` doubles decide what name "VPS" has, without any network.
mkdir -p "$WORK/bin-apt-ubuntu" "$WORK/bin-apt-repo-docker" "$WORK/bin-apt-vazio" \
         "$WORK/bin-apt-ambos"
cat > "$WORK/bin-apt-ubuntu/apt-cache" <<'STUB'
#!/usr/bin/env bash
# Ubuntu: o plugin existe como `docker-buildx` (#2754)
[ "${1:-}" = show ] || exit 2
case "${2:-}" in docker-buildx) exit 0 ;; *) exit 100 ;; esac
STUB
cat > "$WORK/bin-apt-repo-docker/apt-cache" <<'STUB'
#!/usr/bin/env bash
# Repo oficial do Docker habilitado: lá o nome é `docker-buildx-plugin`
[ "${1:-}" = show ] || exit 2
case "${2:-}" in docker-buildx-plugin) exit 0 ;; *) exit 100 ;; esac
STUB
cat > "$WORK/bin-apt-vazio/apt-cache" <<'STUB'
#!/usr/bin/env bash
# Sem nenhum dos dois nomes no índice: o motivo tem de citar os DOIS
[ "${1:-}" = show ] || exit 2
exit 100
STUB
cat > "$WORK/bin-apt-ambos/apt-cache" <<'STUB'
#!/usr/bin/env bash
# docker-ce (repo do Docker) + universe do Ubuntu: os DOIS nomes no índice.
# O `docker-buildx` do Ubuntu depende de docker.io, que conflita com docker-ce.
[ "${1:-}" = show ] || exit 2
case "${2:-}" in docker-buildx|docker-buildx-plugin) exit 0 ;; *) exit 100 ;; esac
STUB
chmod +x "$WORK/bin-apt-ubuntu/apt-cache" "$WORK/bin-apt-repo-docker/apt-cache" \
         "$WORK/bin-apt-vazio/apt-cache" "$WORK/bin-apt-ambos/apt-cache"
PATH_ANTES7="$PATH"

PATH="$WORK/bin-apt-ubuntu:$PATH"
motivo7b="$(preflight_atualizacao 0.9.0)"; rc7b=$?
PATH="$PATH_ANTES7"
if [ "$rc7b" -ne 0 ] && grep -qF 'Install the docker-buildx package.' <<<"$motivo7b"; then
  ok "com o pacote do Ubuntu no cache, manda instalar docker-buildx"
else
  nao "pacote do Ubuntu" "rc≠0 com 'Instale o pacote docker-buildx. '" "rc $rc7b: $motivo7b"
fi
if ! printf '%s' "$motivo7b" | grep -q 'docker-buildx-plugin'; then
  ok "e NÃO manda instalar docker-buildx-plugin, que o apt desta VPS não tem"
else
  nao "sem o nome do repo Docker" "sem 'docker-buildx-plugin' na remediação" "$motivo7b"
fi

PATH="$WORK/bin-apt-repo-docker:$PATH"
motivo7c="$(preflight_atualizacao 0.9.0)"; rc7c=$?
PATH="$PATH_ANTES7"
if [ "$rc7c" -ne 0 ] && grep -qF 'Install the docker-buildx-plugin package.' <<<"$motivo7c"; then
  ok "com o repo do Docker habilitado, manda instalar docker-buildx-plugin"
else
  nao "pacote do repo Docker" "rc≠0 com 'Instale o pacote docker-buildx-plugin. '" "rc $rc7c: $motivo7c"
fi

PATH="$WORK/bin-apt-ambos:$PATH"
motivo7e="$(preflight_atualizacao 0.9.0)"; rc7e=$?
PATH="$PATH_ANTES7"
if [ "$rc7e" -ne 0 ] && grep -qF 'Install the docker-buildx-plugin package.' <<<"$motivo7e"; then
  ok "com os dois nomes no índice (docker-ce + universe), manda instalar docker-buildx-plugin"
else
  nao "dois nomes no índice" "rc≠0 com 'Instale o pacote docker-buildx-plugin. '" "rc $rc7e: $motivo7e"
fi

PATH="$WORK/bin-apt-vazio:$PATH"
motivo7d="$(preflight_atualizacao 0.9.0)"; rc7d=$?
PATH="$PATH_ANTES7"
# 'docker-buildx' must appear ALONE ('docker-buildx-plugin' already
# contains it as a prefix — a loose grep would pass with just one name).
if [ "$rc7d" -ne 0 ] && printf '%s' "$motivo7d" | grep -qE 'docker-buildx[^-]' \
   && printf '%s' "$motivo7d" | grep -q 'docker-buildx-plugin'; then
  ok "sem os nomes no índice, cita os DOIS nomes em vez de adivinhar"
else
  nao "sem índice do apt" "rc≠0 citando os dois nomes" "rc $rc7d: $motivo7d"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 8 — árvore suja: recusa ANTES do backup, nomeando o arquivo"
# Defect measured on a real VPS in 15/10/2026: whoever clicked on "Atualizar"
# on the screen went through the preflight, had the entire backup made
# (database + WhatsApp sessions + 403 MB of attachments) and only then stopped at
# "Your local changes to the following files would be overwritten by checkout:
# hostgator-setup-kit/install.sh", without saying what to do with the file.
# Preflight is where the "dá para atualizar?" question came from — and the answer was no.
preparar_vps
R8="$WORK/caso8"; mkdir -p "$R8"; montar_instalacao "$R8"
# `topo.txt` exists at the top and does NOT exist in v0.9.0: it is one of the
# files that the version change affects, and that is why `git checkout` would
# refuse (measured: git rejects exactly the files that `git diff HEAD <tag>` lists).
printf 'ajuste local de quem opera\n' >> "$R8/deskcommcrm/topo.txt"
OUT8="$WORK/saida8.txt"
rodar_update "$R8" "$OUT8"; RC8="$RC"

if [ "$RC8" -eq 3 ]; then
  ok "o update RECUSOU sem começar (RC 3 — o agente não tenta desfazer)"
else
  nao "recusa em árvore suja" "RC 3" "RC $RC8"
fi
# In the KIT MESSAGE (the line "Motivo:"), not in the raw git error: the raw
# error also names the file, and it is what the owner saw when the refusal came late.
if grep -q 'Motivo:.*topo\.txt' "$OUT8"; then
  ok "e o motivo NOMEIA o arquivo alterado (não é um 'parece haver')"
else
  nao "motivo nomeia o arquivo" "topo.txt na mensagem" "$(tail -3 "$OUT8" | tr '\n' ' ')"
fi
if [ ! -f "$R8/marca-backup" ]; then
  ok "o backup NUNCA rodou (a recusa veio antes dele)"
else
  nao "backup não iniciado" "marca-backup ausente" "marca-backup foi criada"
fi
if grep -qE ' stop | up -d| rm -f' "$DOCKER_LOG"; then
  nao "nenhum serviço foi parado/recriado" "sem stop/up/rm no log do docker" \
      "$(grep -E ' stop | up -d| rm -f' "$DOCKER_LOG" | head -2 | tr '\n' ';')"
else
  ok "nenhum serviço foi parado, recriado ou removido"
fi

# The phrase in the frame of update.sh ("nada foi parado") comes out
# ONCE: the motif repeated "Nada foi parado nem baixado" right below it.
n8="$(grep -ci 'nada foi parado' "$OUT8")"
if [ "$n8" -eq 1 ]; then
  ok "'nada foi parado' aparece uma vez só na tela"
else
  nao "frase sem repetição" "1 ocorrência de 'nada foi parado'" "$n8"
fi

# ════════════════════════════════════════════════════════════════════════════
echo "── caso 8b — CONTROLE: alteração local que a versão alvo NÃO troca não trava"
# The pair in the 8 case isolates the variable: same installation, same
# dirt, different file. `hostgator-setup-kit/install.sh` is IDENTICAL in
# 0.8.0 (HEAD) and 0.9.0 (the tag), and that's what git measures before
# refusing a checkout — so this update must FOLLOW. Without this control, a
# preflight that refused to accept any changed file would pass in the 8 case
# and stop anyone who only edited a file that the new version doesn't even touch.
preparar_vps
R8B="$WORK/caso8b"; mkdir -p "$R8B"; montar_instalacao "$R8B"
printf '# ajuste local de quem opera\n' >> "$R8B/deskcommcrm/hostgator-setup-kit/install.sh"
OUT8B="$WORK/saida8b.txt"
rodar_update "$R8B" "$OUT8B" DESKCOMM_BUILD_LOCAL=1; RC8B="$RC"

if [ "$RC8B" -eq 0 ] && grep -qF '✓ Update complete' "$OUT8B"; then
  ok "a atualização SEGUIU e fechou no ar (RC 0, 'Atualização concluída')"
else
  nao "árvore suja irrelevante não trava" "RC 0 com a frase final" "RC $RC8B: $(tail -3 "$OUT8B" | tr '\n' ' ')"
fi
if grep -qE ' (created|exited)$' "$DUB/estado.txt"; then
  nao "todos os serviços de pé" "sem created/exited" \
      "$(grep -E ' (created|exited)$' "$DUB/estado.txt" | tr '\n' ' ')"
else
  ok "app, worker, scheduler e proxy saíram SAUDÁVEIS"
fi

# ════════════════════════════════════════════════════════════════════════════
# Cases 8c–8g: the preflight rule is the SAME as the checkout rule (doc 144). The #2932
# measurement criterion differed in three measured cases; each one becomes a case here, and
# each one turns red with the old measurement criterion back (sabotage conferred when writing).
#
# segue_8 <name> <description> <preparation>: the update must FOLLOW and close on air.
segue_8() {
  local nome="$1" desc="$2" preparo="$3" r out
  preparar_vps
  r="$WORK/caso$nome"; mkdir -p "$r"; montar_instalacao "$r"
  ( cd "$r/deskcommcrm" && eval "$preparo" ) >/dev/null 2>&1
  out="$WORK/saida$nome.txt"
  rodar_update "$r" "$out" DESKCOMM_BUILD_LOCAL=1
  if [ "$RC" -eq 0 ] && grep -qF '✓ Update complete' "$out"; then
    ok "$desc: a atualização SEGUIU e fechou no ar"
  else
    nao "$desc" "RC 0 com 'Atualização concluída'" "RC $RC: $(grep -m1 'Motivo:' "$out" || tail -3 "$out" | tr '\n' ' ')"
  fi
}
# recusa_8 <name> <description> <preparation> <regex...>: RC 3
# before backup, and the "Motivo:" line from the kit matches EACH regex.
recusa_8() {
  local nome="$1" desc="$2" preparo="$3" r out padrao; shift 3
  preparar_vps
  r="$WORK/caso$nome"; mkdir -p "$r"; montar_instalacao "$r"
  ( cd "$r/deskcommcrm" && eval "$preparo" ) >/dev/null 2>&1
  out="$WORK/saida$nome.txt"
  rodar_update "$r" "$out"
  if [ "$RC" -eq 3 ] && [ ! -f "$r/marca-backup" ]; then
    ok "$desc: recusou ANTES do backup (RC 3)"
  else
    nao "$desc" "RC 3 sem marca-backup" "RC $RC, backup $( [ -f "$r/marca-backup" ] && echo rodou || echo 'não rodou')"
  fi
  for padrao in "$@"; do
    if grep -q "Motivo:.*$padrao" "$out"; then
      ok "$desc: a mensagem do kit diz '$padrao'"
    else
      nao "$desc" "'$padrao' na linha Motivo:" "$(grep -m1 'Motivo:' "$out" || tail -3 "$out" | tr '\n' ' ')"
    fi
  done
}

echo "── caso 8c — arquivo APAGADO na VPS que a versão nova troca: segue"
segue_8 8c "apagado sem git rm" 'rm versao.txt'

echo "── caso 8d — alteração no índice IGUAL ao arquivo da versão nova: segue"
segue_8 8d "staged igual ao alvo" 'printf "alvo\n" > versao.txt && git add versao.txt'

echo "── caso 8e — só a data mudou (mtime) num arquivo que a versão troca: segue"
segue_8 8e "mtime-only" 'touch -t 202001010000 versao.txt'

echo "── caso 8f — arquivo FORA do git que a versão nova traz: recusa antes do backup"
recusa_8 8f "untracked sobrescrito" 'printf "meu\n" > so-na-versao.txt' \
  'so-na-versao\.txt' 'outside git' 'Move them out'

echo "── caso 8g — vários: a mensagem nomeia TODOS, não só o primeiro"
recusa_8 8g "vários de uma vez" \
  'echo x >> topo.txt && echo x >> versao.txt && printf "meu\n" > so-na-versao.txt' \
  'topo\.txt' ' versao\.txt' 'so-na-versao\.txt' 'git checkout HEAD -- '

printf '\n'
if [ "$falhas" -eq 0 ]; then echo "TUDO VERDE"; exit 0; fi
echo "$falhas caso(s) vermelho(s)"
exit 1
