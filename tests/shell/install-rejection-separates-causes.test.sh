#!/usr/bin/env bash
# ── install.sh: the refusal to build SEPARATES the causes (#2648) ───────────────
#
# THE DEFECT: the `build_local_permitido` gate reads the 'indisponivel' verdict,
# and it JOINS causes with OPPOSITE diagnoses — VPS without the buildx plugin (the
# Docker installed by apt), registration down, tag still publishing and probe
# burst in `com_prazo 20` all fall into the same verdict. update.sh already
# separated this in preflight (`preflight_atualizacao`); install.sh cited "o registro
# de imagens não respondeu" for everything, and the owner of a VPS whose network was
# good would mess with the network for nothing while what was missing was the package
# docker-buildx-plugin. Origin: triage of #2644.
#
# WHAT THIS FILE PROVES — end-to-end install.sh, with
# docker, curl, apt-cache, crontab and uname replaced with
# doubles (no containers going up, no files outside the sandbox):
#
#   1. VPS WITHOUT BUILDX: ALL buildx subcommands fail and `up -d` failed →
#      the refusal cites buildx and the package that this VPS
#      has — and DOES NOT blame the registry (this is the defect
#      of #2648: the single verdict put both in the same bucket).
#   2. REGISTRATION OFF (with buildx installed): refusal cites registration — and NO
#      blame buildx. Same gate, different cause, different diagnosis.
#   3. EXPLICIT PROHIBITION (DESKCOMM_BUILD_LOCAL=0): refusal says that whoever
#      opera banned — it's not the registry's fault either.
#   4. PURPOSE ESCAPE remains above all: no buildx + registration outside
#      + DESKCOMM_BUILD_LOCAL=1 → the human request opens the gate and builds.
#   5. The order in the file: the gate decides, and the reason is consulted WITHIN the
#      his block, before `construir_aqui_e_subir`.
#
# The separation is the SAME as update.sh's preflight already did (check
# the plugin before attributing the failure to the registry). What is not
# separated from the outside — registration out × tag without images ×
# deadline exceeded — is the SAME exit code, and the kit never guesses from the
# error TEXT; so the 2 case covers the remaining bucket with the honest phrase.
#
# It DOES NOT prove anything about a real VPS: no container goes up.
#
#   bash tests/shell/install-rejection-separates-causes.test.sh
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
#   SEM_BUILDX=1 → plugin does not exist: EVERY buildx subcommand fails, as
#                      on a VPS with the Docker of the apt (this is the case
#                      that the single verdict confused with "registro fora");
#   REGISTRO_FORA=1 → probe `buildx imagetools inspect` fails (registry unavailable);
#   UP_D_FORA=1 → `up -d` from step 9 fails (app image missing);
#   the `docker-compose.build.yml` overlay ALWAYS responds: that's what the
#   `construir_aqui_e_subir` calls, and it is only reached with the gate open. The
# trigger is the VARIABLE, never the error text — it is the same criteria as the kit.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
# SEM_BUILDX antes de tudo: sem o plugin NEM a inspeção existe, e o veredito
# sai 'indisponivel' — o mesmo de registro fora, que é o defeito da #2648.
# O gabarito casa o PRIMEIRO argumento (docker buildx …), nunca o caminho no
# volume: o nome do diretório do caso podia conter "buildx" e derrubava até o
# `psql` do baseline (medido — este teste nasceu com esse falso-vermelho).
case "${1:-}" in
  buildx) [ "${SEM_BUILDX:-0}" = 1 ] && exit 1 ;;
esac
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
# apt-cache: the index of an Ubuntu VPS with apt's Docker — the plugin exists
# like `docker-buildx`; `docker-buildx-plugin` is from Docker's repository and
# is not here. This is the case where installing `docker-buildx-plugin` returns
# "E: Não é possível encontrar o pacote" (#2754). Never the apt of those who drive.
cat > "$WORK/bin/apt-cache" <<'STUB'
#!/usr/bin/env bash
case "${2:-}" in docker-buildx) exit 0 ;; *) exit 100 ;; esac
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

echo "── 1. SEM BUILDX: a recusa cita o buildx — e NÃO culpa o registro"
rodar sem_buildx SEM_BUILDX=1 UP_D_FORA=1
check "saiu com 1 (a instalação para e o autômato sabe que não terminou)" [ "$RC" -eq 1 ]
check "cita o diagnóstico certo: 'plugin buildx do Docker não está instalado'" \
  grep -qF "Docker's buildx plugin isn't installed on this VPS" "$OUT"
check "e ensina o pacote que ESTA VPS tem (docker-buildx, o nome do Ubuntu — #2754)" \
  grep -qF 'Install the docker-buildx package and run this install.sh again' "$OUT"
check "e NÃO manda instalar docker-buildx-plugin, que o apt do Ubuntu não acha" \
  bash -c "! grep -q 'docker-buildx-plugin' '$OUT'"
check "NÃO culpa o registro (o defeito da #2648: o veredito único punha os dois no mesmo balde)" \
  bash -c '! grep -qF "$1" "$2"' _ "the image registry didn't respond for version" "$OUT"
check "não constrói: o overlay docker-compose.build.yml nunca é chamado" \
  eval '! construiu'

echo
echo "── 2. REGISTRO FORA (com buildx): a recusa cita o registro — e NÃO culpa o buildx"
rodar registro_fora REGISTRO_FORA=1 UP_D_FORA=1
check "saiu com 1" [ "$RC" -eq 1 ]
check "cita o diagnóstico certo: 'o registro de imagens não respondeu'" \
  grep -qF "the image registry didn't respond for version" "$OUT"
check "NÃO culpa o buildx (esta VPS tem o plugin)" \
  bash -c '! grep -qF "$1" "$2"' _ "Docker's buildx plugin isn't installed" "$OUT"
check "não constrói" eval '! construiu'

echo
echo "── 3. PROIBIÇÃO EXPLÍCITA: DESKCOMM_BUILD_LOCAL=0 → a recusa diz que quem opera proibiu"
rodar proibido DESKCOMM_BUILD_LOCAL=0 UP_D_FORA=1
check "saiu com 1" [ "$RC" -eq 1 ]
check "diz que a proibição veio do ambiente, não do registro" \
  grep -qF 'you turned off local building yourself in this run (DESKCOMM_BUILD_LOCAL=0)' "$OUT"
check "NÃO culpa o registro (a sonda nem precisou rodar)" \
  bash -c '! grep -qF "$1" "$2"' _ "the image registry didn't respond for version" "$OUT"
check "não constrói" eval '! construiu'

echo
echo "── 4. O ESCAPE DE PROPÓSITO continua acima de tudo: sem buildx, mas com DESKCOMM_BUILD_LOCAL=1"
rodar escape SEM_BUILDX=1 UP_D_FORA=1 DESKCOMM_BUILD_LOCAL=1
check "o pedido humano abre o portão: o overlay docker-compose.build.yml foi chamado" \
  grep -q 'docker-compose.build.yml' "$DOCKERLOG"
check "terminou com 0" [ "$RC" -eq 0 ]
check "e a recusa de buildx/registro nunca aparece" \
  bash -c '! grep -qF -e "$1" -e "$2" "$3"' _ \
    "Docker's buildx plugin isn't installed" "the image registry didn't respond for version" "$OUT"

echo
echo "── 5. A ordem no arquivo: o portão decide e o motivo é consultado DENTRO do bloco dele"
COMMON="$REPO_ROOT/hostgator-setup-kit/_common.sh"
INSTALL="$REPO_ROOT/hostgator-setup-kit/install.sh"
check "a função motivo_da_recusa_do_build_local existe no _common.sh" \
  grep -q 'motivo_da_recusa_do_build_local()' "$COMMON"
linha_portao="$(grep -n 'if ! build_local_permitido' "$INSTALL" | head -1 | cut -d: -f1)"
linha_motivo="$(grep -n 'motivo_da_recusa_do_build_local "\$VERSAO_ALVO"' "$INSTALL" | head -1 | cut -d: -f1)"
linha_build="$(grep -n 'if construir_aqui_e_subir' "$INSTALL" | head -1 | cut -d: -f1)"
# Same lesson as install-portao-do-build.test.sh: without the three lines, no
# `test -lt` runs — the comparison only happens with NUMBERS on the three sides.
ordem_da_separacao() {
  [ -n "$linha_portao" ] && [ -n "$linha_motivo" ] && [ -n "$linha_build" ] || return 1
  [ "$linha_portao" -lt "$linha_motivo" ] && [ "$linha_motivo" -lt "$linha_build" ]
}
check "o portão está DEPOIS do 'up -d' e ANTES de construir" test -n "$linha_portao"
check "o motivo é chamado DEPOIS do portão e ANTES do construir_aqui_e_subir" \
  ordem_da_separacao
check "e a sonda do registro continua sob com_prazo (um resolver travado não prende)" \
  grep -q 'com_prazo 20 docker buildx imagetools inspect' "$COMMON"

echo
if [ "$FAILS" -eq 0 ]; then
  echo "OK — a recusa de construir no install.sh separa buildx, registro e proibição."
else
  echo "FALHOU — $FAILS prova(s)."
fi
exit $((FAILS > 0))
