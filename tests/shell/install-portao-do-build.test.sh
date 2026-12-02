#!/usr/bin/env bash
# ── install.sh: #1955 memory gate decides BEFORE building (#2631) ─
#
# THE DEFECT: the two kit scripts decided differently on the SAME failure.
# When `docker compose up -d` dies because `app`'s image did not arrive
# (registration down, tag still publishing, VPS architecture different from
# that of the published images), `update.sh` consulted
# `build_local_permitido` — the gate of #1955 — and REFUSED to build without a
# response from the registry; `install.sh` called `construir_aqui_e_subir`
# directly, without the gate, and a new installation used up the VPS memory on
# `next-build` (OOM) with the registration out. Asymmetry was recorded in the #2517 triage.
#
# WHAT THIS FILE PROVES — the install.sh end to end,
# with docker, curl, crontab and uname replaced by doubles
# (no containers going up, no files outside the sandbox):
#
#   1. GATE CLOSED: registry probe does not respond AND `up -d` failed →
#      install does NOT build. It dies (RC 1) with the installation's own
#      message, which says what didn't respond, what to do next and how to
#      build on purpose — and `docker-compose.build.yml` is never touched.
#   2. GATE OPEN: registry responds And `up -d` failed → build here.
#      It is the recovery of the #1060/#1143 architecture and it cannot disappear.
#   3. THE PURPOSE ESCAPE: record out + DESKCOMM_BUILD_LOCAL=1 → the order
#      human opens the gate and install builds.
#   4. WAITING is the same as update.sh: the probe that the gate makes is the function
#      shared `veredito_das_imagens_da_release`, and it runs under
#      `com_prazo 20` per image — a stuck resolver does not arrest the installation.
#
# The two sides are a mirror of what update.sh already has
# (tests/shell/ atualizacao-preflight-e-rollback.test.sh and
# update-guard.test.sh exercise the same gate in the other script).
#
# It DOES NOT prove anything about a real VPS: no container goes up.
#
#   bash tests/shell/install-portao-do-build.test.sh
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
WORK="$(mktemp -d)"
if [ -z "$WORK" ] || [ ! -d "$WORK" ] || [ "$WORK" = / ]; then
  echo "abortado: mktemp -d não devolveu um sandbox (WORK='$WORK')" >&2
  exit 1
fi
trap '[ "${DK_KEEP:-0}" = 1 ] || rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <check command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

# ── test doubles ───────────────────────────────── ──────────────────────────────────
REAL_UNAME="$(command -v uname)"
mkdir -p "$WORK/bin"
# docker: records EVERY call.
#   REGISTRO_FORA=1 → probe `buildx imagetools inspect` fails (registry unavailable);
#   UP_D_FORA=1 → `up -d` from step 9 fails (app image missing);
#   the `docker-compose.build.yml` overlay ALWAYS responds: that's what the
#   `construir_aqui_e_subir` calls, and it is only reached with the gate open. The
# trigger is the VARIABLE, never the error text — it is the same criteria as the kit.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
# A sonda do portão: build_local_permitido → veredito_das_imagens_da_release →
# `docker buildx imagetools inspect`, UMA por imagem, sob `com_prazo 20`.
case "$*" in
  *"buildx imagetools inspect"*)
    [ "${REGISTRO_FORA:-0}" = 1 ] && exit 1
    exit 0 ;;
  *baseline.sql*) exit 0 ;;
  *psql*) exit 0 ;;
esac
case "${1:-}" in
  compose)
    case "$*" in
      *"docker-compose.build.yml"*) exit 0 ;;
      *"up -d"*)
        [ "${UP_D_FORA:-0}" = 1 ] && exit 1
        exit 0 ;;
      *" exec "*) printf 'healthy\n{"data":{"status":"healthy"}}\n'; exit 0 ;;
    esac ;;
esac
exit 0
STUB
# curl: the pre-flight of the published images (ghcr_status) answers 200 — the case
# closed is from the REGISTRY, and it is simulated by the
# probe at the gate above, which is the one who decides to build.
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *ghcr.io/token*) printf '{"token":"duble"}' ;;
  *ghcr.io/v2/*)   printf 200 ;;
  */auth/v1/verify*) printf '{"msg":"Verify requires a verification type"}\n400' ;;
  *)               printf 200 ;;
esac
STUB
# crontab: never that of the machine that runs it.
cat > "$WORK/bin/crontab" <<'STUB'
#!/usr/bin/env bash
case "${1:-}" in
  -l) [ -f "$FAKE_CRONTAB" ] && cat "$FAKE_CRONTAB"; exit 0 ;;
  -)  cat > "$FAKE_CRONTAB" ;;
esac
exit 0
STUB
cat > "$WORK/bin/uname" <<STUB
#!/usr/bin/env bash
[ "\$*" = "-m" ] && { printf 'x86_64\n'; exit 0; }
exec "$REAL_UNAME" "\$@"
STUB
chmod +x "$WORK/bin/"*

mkjwt() {
  local payload; payload="$(printf '{"iss":"supabase","ref":"%s","role":"%s"}' "$2" "$1" \
    | base64 | tr -d '\n' | tr '+/' '-_' | tr -d '=')"
  printf 'eyJhbG...NiJ9.%s.assinatura' "$payload"
}

# rodar <case name> [VAR=value of docker...] → OUT, DOCKERLOG, RC
rodar() {
  local caso="$1"; shift
  local raiz="$WORK/$caso" proj="$WORK/$caso/crm"
  mkdir -p "$proj/supabase" "$raiz"
  cp -R "$REPO_ROOT/hostgator-setup-kit" "$proj/"
  : > "$proj/supabase/baseline.sql"
  : > "$proj/docker-compose.prod.yml"
  cat > "$proj/.env" <<ENV
DOMAIN='crm.exemplo.com.br'
ACME_EMAIL='eu@exemplo.com.br'
NEXT_PUBLIC_SUPABASE_URL='https://abcdefghijklmnop.supabase.co'
NEXT_PUBLIC_SUPABASE_ANON_KEY='$(mkjwt anon abcdefghijklmnop)'
SUPABASE_SERVICE_ROLE_KEY='$(mkjwt service_role abcdefghijklmnop)'
SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnop:***@aws-1-sa-east-1.pooler.supabase.com:5432/postgres'
ANTHROPIC_API_KEY='sk-ant-teste'
OWNER_EMAIL='eu@exemplo.com.br'
OWNER_PASSWORD='senha12345'
ENV
  OUT="$raiz/saida.txt"; DOCKERLOG="$raiz/docker.log"; RC=0
  ( cd "$proj" && env PATH="$WORK/bin:$PATH" \
      DOCKER_LOG="$raiz/docker.log" FAKE_CRONTAB="$raiz/crontab.txt" \
      SUPABASE_ACCESS_TOKEN= "$@" \
      bash hostgator-setup-kit/install.sh --yes
  ) 2>&1 < /dev/null | sed -E 's/\x1b\[[0-9;]*m//g' > "$OUT" || RC=$?
}
# Did the local build overlay enter the log? (it's proof that IT BUILT)
construiu() { grep -q 'docker-compose.build.yml' "$DOCKERLOG"; }
# Has the gate been CONSULTED? (log probe appears in docker's log)
sondou_o_registro() { grep -q 'buildx imagetools inspect' "$DOCKERLOG"; }

echo "── 1. PORTÃO FECHADO: o registro não responde → o install.sh NÃO constrói"
rodar fechado REGISTRO_FORA=1 UP_D_FORA=1
check "saiu com 1 (a instalação para e o autômato sabe que não terminou)" [ "$RC" -eq 1 ]
check "o portão foi consultado antes de decidir (a sonda do registro rodou)" sondou_o_registro
check "NÃO constrói: o overlay docker-compose.build.yml nunca é chamado" \
  eval '! construiu'
check "e o aviso de construção do construir_aqui_e_subir nem aparece" \
  bash -c '! grep -qF "$1" "$2"' _ "I'll build the three images here" "$OUT"
check "a mensagem é a da INSTALAÇÃO e diz que foi o registro que não respondeu" \
  grep -qF "the image registry didn't respond for version" "$OUT"
check "ela diz o que fazer em seguida (rodar de novo em alguns minutos)" \
  grep -qF 'Run this install.sh again in a few minutes.' "$OUT"
check "e ensina a saída de propósito, com DESKCOMM_BUILD_LOCAL=1" \
  grep -q 'DESKCOMM_BUILD_LOCAL=1 bash hostgator-setup-kit/install.sh --yes' "$OUT"

echo
echo "── 2. PORTÃO ABERTO: o registro responde → constrói aqui (recuperação #1060/#1143)"
rodar aberto REGISTRO_FORA=0 UP_D_FORA=1
check "o portão foi consultado (a mesma sonda, agora respondendo)" sondou_o_registro
check "CONSTRÓI: o overlay docker-compose.build.yml build foi chamado" \
  grep -q 'docker-compose.build.yml' "$DOCKERLOG"
check "terminou com 0" [ "$RC" -eq 0 ]
check "chegou à tela final (controle: a instalação inteira rodou)" \
  grep -qF 'Installation complete!' "$OUT"
check "e diz em português que as imagens saíram daqui" \
  grep -qF 'were built here on this VPS' "$OUT"
check "nunca passou pela recusa da #2631" \
  bash -c '! grep -qF "$1" "$2"' _ "the image registry didn't respond for version" "$OUT"

echo
echo "── 3. O ESCAPE DE PROPÓSITO: registro fora, mas quem opera pediu com DESKCOMM_BUILD_LOCAL=1"
rodar proposito REGISTRO_FORA=1 UP_D_FORA=1 DESKCOMM_BUILD_LOCAL=1
check "o pedido humano abre o portão mesmo sem resposta do registro" \
  grep -q 'docker-compose.build.yml' "$DOCKERLOG"
check "terminou com 0" [ "$RC" -eq 0 ]
check "não caiu na recusa" \
  bash -c '! grep -qF "$1" "$2"' _ "the image registry didn't respond for version" "$OUT"

echo
echo "── 4. A espera é a MESMA do update.sh (a sonda corre sob com_prazo 20)"
# The gate is a function of _common.sh, shared: whoever calls it inherits the
# deadline. Without the deadline, the registry probe would trap the installation in a
# saturated resolver — that's what stuck healthcheck in step "▶ Containers" (#1955).
check "a sonda das quatro imagens roda sob com_prazo (o mesmo prazo do update.sh)" \
  grep -q 'com_prazo 20 docker buildx imagetools inspect' "$REPO_ROOT/hostgator-setup-kit/_common.sh"
check "e as quatro imagens foram sondadas nesta instalação recusada" \
  test "$(grep -c 'buildx imagetools inspect' "$WORK/fechado/docker.log")" -eq 4

echo
echo "── 5. A ordem no install.sh: portão ANTES de construir, dentro do bloco do up -d"
INSTALL="$REPO_ROOT/hostgator-setup-kit/install.sh"
linha_up="$(grep -n 'if ! dc up -d; then' "$INSTALL" | head -1 | cut -d: -f1)"
linha_portao="$(grep -n 'if ! build_local_permitido' "$INSTALL" | head -1 | cut -d: -f1)"
linha_build="$(grep -n 'if construir_aqui_e_subir' "$INSTALL" | head -1 | cut -d: -f1)"
# Without the gate, the file `linha_portao` is EMPTY and a `test -lt` with an
# empty operand prints "integer expression expected" on stderr — the result
# remains ✗, but it is a noise from the instrument in the middle of the proof,
# and proof that complains about the instrument itself is proof that no one
# reads. The order short-circuits: it only compares NUMBERS when all three exist.
ordem_do_portao() {
  [ -n "$linha_up" ] && [ -n "$linha_portao" ] && [ -n "$linha_build" ] || return 1
  [ "$linha_up" -lt "$linha_portao" ] && [ "$linha_portao" -lt "$linha_build" ]
}
check "o bloco do 'up -d' existe" test -n "$linha_up"
check "o portão está DEPOIS do 'up -d' e ANTES de construir" ordem_do_portao

echo
if [ "$FAILS" -eq 0 ]; then
  echo "OK — o install.sh consulta o portão antes de construir e recusa sem registro."
else
  echo "FALHOU — $FAILS prova(s)."
fi
exit $((FAILS > 0))
