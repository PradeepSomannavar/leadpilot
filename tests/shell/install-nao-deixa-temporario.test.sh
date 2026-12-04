#!/usr/bin/env bash
# ── install.sh does not leave a temporary file behind ─────────────────────
#
# THE DEFECT: the access emails step (step 7) creates
# `PENDENCIA_EMAIL="$(mktemp)"` for `marca-emails.sh` to write what not
# managed to do, and the final screen reads this file — but no one
# deleted it. Measured on a test VPS: one `/tmp/tmp.*` (600, 231 bytes) per
# installation that passed step 7, three left over in three installations.
#
# WHAT THIS FILE PROVES: with `TMPDIR` pointing to a folder of its own,
# install.sh runs from end to end (docker, curl, crontab and uname are
# doubles) and the folder ends up EMPTY in the three outputs that exist after step 7:
#   1. the installation is complete (the pending issue still appears on the final screen — the
#      file cannot disappear BEFORE being read);
#   2. "quase lá — falta o app responder" (the branch that turns off the output trap),
#      and the "falta o cadeado" variant, when the app refuses the domain certificate;
#   3. death in the middle, after step 7 (the owner's bootstrap fails → `die`).
# And the opposite: the trap only erases what install.sh itself created — a
# `PENDENCIA_EMAIL` inherited from the environment survives a death BEFORE the 7 step.
#
# macOS's mktemp ignores TMPDIR when it doesn't receive a model (GNU respects
# it): without the double below, on Mac the temporary would go to /var/folders and
# the test folder would be empty WITH the defect — false green. The 0 control
# proves that the mktemp that install.sh will call actually falls into the test folder.
#
# It DOES NOT prove anything about a real VPS: no container goes up.
#
#   bash tests/shell/install-nao-deixa-temporario.test.sh
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
WORK="$(mktemp -d)"
# Without their own sandbox, the test doubles below would go to /bin: before planting anything.
if [ -z "$WORK" ] || [ ! -d "$WORK" ] || [ "$WORK" = / ]; then
  echo "abortado: mktemp -d não devolveu um sandbox (WORK='$WORK')" >&2
  exit 1
fi
trap '[ "${DK_KEEP:-0}" = 1 ] || rm -rf "$WORK"' EXIT

FAILS=0
check() {  # check <description> <check command...>
  if "${@:2}"; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s\n' "$1"; FAILS=$((FAILS + 1)); fi
}

# ── Test doubles ───────────────────────────────────────────────────────────────────
REAL_UNAME="$(command -v uname)"
REAL_MKTEMP="$(command -v mktemp)"
mkdir -p "$WORK/bin"
# docker: records the call; `APP_DOENTE=1` causes the app probe to become unresponsive
# (branch "quase lá"); `FALHA_BOOTSTRAP=1` causes the owner's bootstrap psql
# to fail (branch `die`). Bootstrap is recognized by SQL on stdin, not by order.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$DOCKER_LOG"
case "$*" in
  *baseline.sql*) [ "${FALHA_BASELINE:-0}" = 1 ] && exit 1; exit 0 ;;
  *psql*)
    if [ "${FALHA_BOOTSTRAP:-0}" = 1 ] && grep -q 'declare v_org' 2>/dev/null; then exit 1; fi
    exit 0 ;;
esac
case "$1" in
  compose)
    case "$*" in
      *" exec "*) [ "${APP_DOENTE:-0}" = 1 ] && exit 1
                  # o corpo que a v1.79.0 devolveu atrás do Coolify antes do certificado sair
                  if [ "${APP_SEM_CADEADO:-0}" = 1 ]; then
                    printf 'unhealthy\n{"data":{"status":"unhealthy","checks":{"supabase":{"status":"down","reason":"tls_recusado"}}}}\n'
                    exit 0
                  fi
                  printf 'healthy\n{"data":{"status":"healthy"}}\n' ;;
    esac ;;
esac
exit 0
STUB
cat > "$WORK/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *ghcr.io/token*) printf '{"token":"duble"}' ;;
  *ghcr.io/v2/*)   printf 200 ;;
  # v_supabase_url: só o GoTrue passa (400 + o "msg" dele, como medido).
  */auth/v1/verify*) printf '{"msg":"Verify requires a verification type"}\n400' ;;
  *)               printf 200 ;;
esac
STUB
# crontab: never that of the machine that runs it. It only consumes stdin where the real one consumes it.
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
# modelless mktemp (and modelless `-d`): explicit model in $TMPDIR, which is
# where GNU already creates it. Any other way goes intact to the real mktemp.
cat > "$WORK/bin/mktemp" <<STUB
#!/usr/bin/env bash
case "\$*" in
  '')   exec "$REAL_MKTEMP" "\${TMPDIR:-/tmp}/tmp.XXXXXXXXXX" ;;
  -d)   exec "$REAL_MKTEMP" -d "\${TMPDIR:-/tmp}/tmp.XXXXXXXXXX" ;;
esac
exec "$REAL_MKTEMP" "\$@"
STUB
chmod +x "$WORK/bin/"*

mkjwt() {
  local payload; payload="$(printf '{"iss":"supabase","ref":"%s","role":"%s"}' "$2" "$1" \
    | base64 | tr -d '\n' | tr '+/' '-_' | tr -d '=')"
  printf 'eyJhbGciOiJIUzI1NiJ9.%s.assinatura' "$payload"
}

# rodar <case name> [VAR=value of docker...] → OUT, TMPD, RC
rodar() {
  local caso="$1"; shift
  local raiz="$WORK/$caso" proj="$WORK/$caso/crm"
  mkdir -p "$proj/supabase" "$raiz/tmp"
  cp -R "$REPO_ROOT/hostgator-setup-kit" "$proj/"
  : > "$proj/supabase/baseline.sql"
  : > "$proj/docker-compose.prod.yml"
  cat > "$proj/.env" <<ENV
DOMAIN='crm.exemplo.com.br'
ACME_EMAIL='eu@exemplo.com.br'
NEXT_PUBLIC_SUPABASE_URL='https://abcdefghijklmnop.supabase.co'
NEXT_PUBLIC_SUPABASE_ANON_KEY='$(mkjwt anon abcdefghijklmnop)'
SUPABASE_SERVICE_ROLE_KEY='$(mkjwt service_role abcdefghijklmnop)'
SUPABASE_DB_URL='postgresql://postgres.abcdefghijklmnop:senha@aws-1-sa-east-1.pooler.supabase.com:5432/postgres'
ANTHROPIC_API_KEY='sk-ant-teste'
OWNER_EMAIL='eu@exemplo.com.br'
OWNER_PASSWORD='senha12345'
ENV
  OUT="$raiz/saida.txt"; TMPD="$raiz/tmp"; RC=0
  # `SUPABASE_ACCESS_TOKEN=` empty: marca-emails.sh does not call the network and
  # WRITE the pending issue — this is the case where the temporary file has content.
  ( cd "$proj" && env PATH="$WORK/bin:$PATH" TMPDIR="$TMPD" \
      DOCKER_LOG="$raiz/docker.log" FAKE_CRONTAB="$raiz/crontab.txt" \
      SUPABASE_ACCESS_TOKEN= "$@" \
      bash hostgator-setup-kit/install.sh --yes
  ) 2>&1 < /dev/null | sed -E 's/\x1b\[[0-9;]*m//g' > "$OUT" || RC=$?
}
sobras() { find "$TMPD" -mindepth 1 | sed "s#^$TMPD/#  sobra: #"; }
vazio() { [ -z "$(find "$TMPD" -mindepth 1 -print -quit)" ] || { sobras; return 1; }; }
passou_do_passo_7() { grep -qF 'Creating the first admin' "$OUT"; }

echo '── 0. controle: o mktemp que o install.sh chama cai no TMPDIR do teste'
CTRL="$WORK/controle"; mkdir -p "$CTRL"
for forma in '' -d; do
  f="$(env PATH="$WORK/bin:$PATH" TMPDIR="$CTRL" mktemp $forma)"
  case "$f" in
    "$CTRL"/*) printf '  ✓ mktemp %s cria dentro do TMPDIR\n' "${forma:-(sem modelo)}"; rm -rf "$f" ;;
    *) rm -rf "$f"
       echo "  ✗ SONDA CEGA: 'mktemp $forma' criou '$f', fora de '$CTRL'." >&2
       echo "    As provas de 'pasta vazia' abaixo passariam mesmo com o defeito." >&2
       exit 1 ;;
  esac
done

echo
echo '── 1. instalação concluída'
rodar concluida
check "saiu com 0" [ "$RC" -eq 0 ]
check "chegou à tela final (controle: o cenário mede a instalação inteira)" \
  grep -qF 'Installation complete!' "$OUT"
check "a pendência dos e-mails ainda aparece na tela final" \
  grep -qF 'What the automatic step found:' "$OUT"
check "nenhum arquivo temporário ficou para trás" vazio

echo
echo '── 2. "quase lá" — o app não respondeu (o ramo que desliga o trap)'
rodar quase APP_DOENTE=1
check "saiu com 1 (contrato: automação sabe que não terminou)" [ "$RC" -eq 1 ]
check "passou do passo 7 (controle)" passou_do_passo_7
check "terminou na tela de 'falta o app responder' (controle)" \
  grep -qF 'waiting for the app to respond' "$OUT"
check "nenhum arquivo temporário ficou para trás" vazio

echo
echo '── 2b. "quase lá" — o cadeado do domínio ainda não saiu (tls_recusado)'
rodar sem_cadeado APP_SEM_CADEADO=1
check "saiu com 1 (contrato: automação sabe que não terminou)" [ "$RC" -eq 1 ]
check "passou do passo 7 (controle)" passou_do_passo_7
check "a tela fala do cadeado do domínio" grep -qF "your domain's padlock (HTTPS) is missing" "$OUT"
check "ensina a conferir o 307 no domínio desta instalação" grep -q 'curl -sSI https://crm.exemplo.com.br/app' "$OUT"
check "não manda procurar chave no .env (a causa não é o .env)" eval '! grep -qF "a missing or wrong key in .env" "$OUT"'
check "nenhum arquivo temporário ficou para trás" vazio

echo
echo '── 3. a instalação morre depois do passo 7 (bootstrap do dono falha)'
rodar morre FALHA_BOOTSTRAP=1
check "saiu com != 0" [ "$RC" -ne 0 ]
check "passou do passo 7 (controle)" passou_do_passo_7
check "morreu com a tela de recuperação (controle)" \
  grep -qF 'The installation stopped.' "$OUT"
check "nenhum arquivo temporário ficou para trás" vazio

echo
echo '── 4. PENDENCIA_EMAIL herdado do ambiente, morte ANTES do passo 7'
mkdir -p "$WORK/herdado"
ALHEIO="$WORK/herdado/arquivo-alheio.txt"; echo 'não é do install.sh' > "$ALHEIO"
rodar herdado FALHA_BASELINE=1 PENDENCIA_EMAIL="$ALHEIO"
check "morreu no baseline, antes do passo 7 (controle)" \
  grep -qF 'baseline failed on a NEW database' "$OUT"
check "não passou do passo 7 (controle)" eval '! passou_do_passo_7'
check "saiu com != 0" [ "$RC" -ne 0 ]
check "o arquivo que o install.sh não criou continua lá" [ -f "$ALHEIO" ]

echo
if [ "$FAILS" -eq 0 ]; then
  echo "OK — o install.sh não deixa temporário e só apaga o que criou."
else
  echo "FALHOU — $FAILS prova(s)."
fi
exit $((FAILS > 0))
