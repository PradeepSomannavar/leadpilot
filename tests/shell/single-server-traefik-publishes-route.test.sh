#!/usr/bin/env bash
# #2945 — the END of the installation once again PROVES that the PUBLIC route
# `/auth/v1/*` reaches GoTrue from Supabase in `REVERSE_PROXY=traefik` mode.
#
# WHAT IS UNDER TESTING
#
# #2933 sent install.sh's `v_sb_key()` to ask the INTERNAL gateway
# (`SUPABASE_INTERNAL_URL`) — the right one behind the orange Cloudflare, the
# kit's default. As a side effect, the installation lost the only thing that proved,
# unintentionally, that the public route `/auth/v1/*` reaches the Envoy from
# Supabase (#2099): without the Traefik labels, it ended up green and the error only
# appeared on the first login. The probe `sondar_rota_publica_do_supabase` (`_common.sh`)
# return this proof: hit `https://DOMINIO/auth/v1/settings` with the anon key
# and disapproves when the app responds (404, or 3xx to
# `/login` that the hosting Traefik causes), citing #2099.
#
# FOUR BLOCKS
#
#   (1) BEHAVIOR of the probe, with `curl` dubbed: 200 from GoTrue approves;
#       the app's SIGNATURE FAILS and the message mentions #2099 — and it has
#       two forms, 404 and 3xx for `/login` (which the hosting Traefik actually
#       causes: the order lands in the CRM and the CRM sends it to the login
#       screen); transient failure (000) gets a new attempt; both forms of
#       signature are DEFINITIVE (one call only, no insistence is made against
#       anyone who has already responded); and what is NOT the signature (000, 5xx,
#       a 3xx for somewhere else) does not stop installation — it returns 2, which
#       the caller treats as a warning. The double records the URL and header of
#       each call, which is what proves that the probe uses the PUBLIC URL with the
#       suffix `/auth/v1/settings` and the anon key — not the VPS's internal gateway.
#
#   (2) THE GUARD, read from install.sh and REALLY EVALUATED (not a
#       reimplementation, which would turn green with the install.sh sabotaged): the probe
#       goes into traefik mode with the Supabase of this VPS, and DOES NOT go into a caddy —
#       not even a traefik with the Supabase in the CLOUD, where the public URL does not have
#       the APIs and the 404 would be the same false alarm that #2933 took from the 2 phase.
#
#   (3) WHAT install.sh DOES WITH rc, also read from there and
#       EVALUATED: 0 approves, 1 FOR installation, 2 NOTICES and follows.
#       Without this block, "só a assinatura para a instalação" would be a
#       promise of comment: the day someone exchanges the `case` for a
#       `else die` that eliminates any failure, nothing else would be blamed.
#
#   (4) THE POINTS: where the probe lives, where it is called, and the
#       comment from install-single-server.sh, who started to mention the app's 3xx.
#
# Nothing here touches Docker, the network or the machine of the
# person running it: `curl` is a double and no HTTP calls actually happen.
#
#   bash tests/shell/single-server-traefik-publishes-route.test.sh
set -uo pipefail
unset COMPOSE_PROJECT_NAME SINGLE_SERVER REVERSE_PROXY TRAEFIK_ENABLE \
  TRAEFIK_HOST TRAEFIK_NETWORK SUPABASE_INTERNAL_URL APP_SAUDAVEL 2>/dev/null || true

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
KIT="$ROOT/hostgator-setup-kit"
COMMON="$KIT/_common.sh"
INSTALL_SH="$KIT/install.sh"
INSTALADOR="$KIT/install-single-server.sh"
DOMINIO="https://crm.exemplo.com.br"
# The destination that the app returns when Traefik delivers `/auth/v1/*` to the
# CRM: the order lands in the app, and the app sends it to the login screen with
# the `next` back. It is the MEASURED form in a real installation (307, not 404).
LOGIN="https://crm.exemplo.com.br/login?next=%2Fauth%2Fv1%2Fsettings"
ANON="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.assinatura-de-teste"
FAILS=0

check() {
  local descricao="$1"
  shift
  if "$@"; then
    printf '  ✓ %s\n' "$descricao"
  else
    printf '  ✗ %s\n' "$descricao"
    FAILS=$((FAILS + 1))
  fi
}
igual() { [ "$1" = "$2" ] || { printf '    esperado [%s], veio [%s]\n' "$2" "$1"; return 1; }; }
contem() { case "$1" in *"$2"*) return 0 ;; *) printf '    [%s] não está em [%s]\n' "$2" "$1"; return 1 ;; esac; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# ════════════════════════════════════════════════════════════════════════════
# (1) The probe — the REAL `_common.sh`, with a `curl` test double
# ════════════════════════════════════════════════════════════════════════════
# The double returns the codes in the given order (the last one repeats when the
# list ends) and RECORDS the URL and header of each call. It's the same way as the
# test-validators.sh uses for install.sh validators: the real function, under
# a `curl` that doesn't come out of the machine.
#
# The test doubles also responds `%{redirect_url}` — the probe started to ask for both
# in the same `-w` (code and destination), because without following the redirection it
# is the DESTINATION that says whether the 3xx came from the app. The destinations are
# the fourth argument, in the same form as the code list, and the empty one means "sem
# redirecionamento" (the piece comes out empty, as in real curl when there was no Location).
sonda_roda() {  # sonda_roda <home> <codes, one per line> [anon key] [destinations, one per line] → "rc|saída"
  local casa="$1" codigos="$2" anon="${3-$ANON}" destinos="${4-}" rc saida
  mkdir -p "$casa"
  saida="$(CODIGOS="$codigos" DESTINOS="$destinos" CONTADOR="$casa/contador" REGISTRO="$casa/registro" \
    bash -c '
      set -uo pipefail
      curl() {
        local prev="" url="" fmt="" so_codigo=0 hdr=""
        for a in "$@"; do
          case "$prev" in
            -w) fmt="$a";;
            -o) so_codigo=1;;
            -H) hdr="$a";;
          esac
          case "$a" in http://*|https://*) url="$a";; esac
          prev="$a"
        done
        printf "%s\t%s\n" "$url" "$hdr" >> "$REGISTRO"
        local n; n="$(cat "$CONTADOR" 2>/dev/null || printf 0)"; n=$((n + 1)); printf "%s" "$n" > "$CONTADOR"
        local code; code="$(printf "%s\n" "$CODIGOS" | sed -n "${n}p")"
        [ -n "$code" ] || code="$(printf "%s\n" "$CODIGOS" | tail -1)"
        local destino=""
        if [ -n "$DESTINOS" ]; then
          destino="$(printf "%s\n" "$DESTINOS" | sed -n "${n}p")"
          [ -n "$destino" ] || destino="$(printf "%s\n" "$DESTINOS" | tail -1)"
        fi
        [ "$so_codigo" = 1 ] || printf "%s" "{}"
        [ -z "$fmt" ] || {
          fmt="${fmt//%\{http_code\}/$code}"
          fmt="${fmt//%\{redirect_url\}/$destino}"
          printf "%s" "$fmt"
        }
        return 0
      }
      . "$1/_common.sh"
      set +e
      sondar_rota_publica_do_supabase "$2" "$3" 3 1
    ' _ "$KIT" "$DOMINIO" "$anon" 2>&1)" && rc=0 || rc=$?
  printf '%s|%s' "$rc" "$saida"
}
chamadas() { [ -f "$1/registro" ] && wc -l < "$1/registro" | tr -d '[:space:]' || printf 0; }

echo "a sonda (#2945): 200 do GoTrue aprova; 404 do app e 307 para /login reprovam"

c200="$WORK/caso-200"
check "200 do GoTrue: a sonda APROVA a instalação" \
  igual "$(sonda_roda "$c200" 200)" '0|'
check "a sonda pergunta à URL PÚBLICA, com o sufixo /auth/v1/settings" \
  contem "$(cat "$c200/registro")" "${DOMINIO}/auth/v1/settings"
check "a sonda manda a anon key no cabeçalho apikey" \
  contem "$(cat "$c200/registro")" "apikey: ${ANON}"

c404="$WORK/caso-404"
saida404="$(sonda_roda "$c404" 404)"
check "404 do app: a sonda REPROVA a instalação" igual "${saida404%%|*}" '1'
check "404 do app: a mensagem diz que a rota do Supabase no Traefik não pegou" \
  contem "$saida404" "Supabase's public route didn't take in Traefik"
check "404 do app: a mensagem cita a issue #2099" \
  contem "$saida404" "#2099"
check "404 do app: a mensagem diz que quem respondeu foi o CRM" \
  contem "$saida404" "it was the CRM that responded, not Supabase's GoTrue"
check "404 é DEFINITIVO: uma única chamada (não se insiste contra o app)" \
  igual "$(chamadas "$c404")" '1'

# ── The app signature, form 2: the 307 for /login ─────────────────────────
# The case MEASURED in a real installation behind the hosting Traefik: the
# order goes into the CRM and the CRM responds 307 to the login screen. The
# probe doesn't follow redirection, so what it receives is raw 307 — and it
# means exactly the same as 404. Previously, read as "código desconhecido", it
# cost 10 attempts (30 s) and stopped the installation via the generic message.
c307="$WORK/caso-307"
saida307="$(sonda_roda "$c307" 307 "$ANON" "$LOGIN")"
check "307 para /login (o pedido caiu no CRM): a sonda REPROVA a instalação" \
  igual "${saida307%%|*}" '1'
check "…e a mensagem é a da assinatura, não a genérica" contem "$saida307" "Supabase's public route didn't take in Traefik"
check "…citando a issue #2099" contem "$saida307" "#2099"
check "…e dizendo que quem respondeu foi o CRM" contem "$saida307" "it was the CRM that responded, not Supabase's GoTrue"
check "…com o código e o destino na mensagem (307 para …/login)" \
  contem "$saida307" "307 para https://crm.exemplo.com.br/login"
check "…e sem a mensagem do \"não consegui provar\"" \
  bash -c 'case "$1" in *"$2"*) exit 1;; esac' _ "$saida307" "I couldn't prove Supabase's public route"
check "307 é DEFINITIVO: uma única chamada (não se insiste contra o app)" \
  igual "$(chamadas "$c307")" '1'

# The 3xx that DOES NOT go to /login is not a signature at all: it is a
# transient failure like the others, and a correct installation cannot fall due to it.
c307outro="$WORK/caso-307-outro"
check "3xx para outro lugar não é a assinatura: a sonda insiste e aprova no 200" \
  igual "$(sonda_roda "$c307outro" "$(printf '307\n200')" "$ANON" "https://outro.exemplo.com/qualquer")" '0|'
check "…e foram mesmo duas chamadas" igual "$(chamadas "$c307outro")" '2'

c000200="$WORK/caso-000-200"
check "falha transitória (000) seguida de 200: aprova na segunda tentativa" \
  igual "$(sonda_roda "$c000200" "$(printf '000\n200')")" '0|'
check "…e foram mesmo duas chamadas" igual "$(chamadas "$c000200")" '2'

c000="$WORK/caso-000"
saida000="$(sonda_roda "$c000" "$(printf '000\n000\n000')")"
check "esgotadas as tentativas sem 2xx: a sonda devolve 2 (não provou — o chamador AVISA e segue)" \
  igual "${saida000%%|*}" '2'
check "…e a mensagem também cita o #2099" contem "$saida000" "#2099"
check "…e é a mensagem do \"não consegui provar\", não a da assinatura" \
  contem "$saida000" "I couldn't prove Supabase's public route"
check "…e o aviso diz que a instalação segue (não manda rodar de novo uma instalação que não parou)" \
  bash -c 'case "$1" in *"The installation continues"*) case "$1" in *"run the installation again"*) exit 1 ;; esac ;; *) exit 1 ;; esac' _ "$saida000"
check "…depois das 3 tentativas" igual "$(chamadas "$c000")" '3'

csem="$WORK/caso-sem-chave"
saidasem="$(sonda_roda "$csem" 200 "")"
check "sem a anon key a sonda reprova com o diagnóstico certo (não faz um pedido cego)" \
  igual "${saidasem%%|*}" '1'
check "…e diz qual variável falta" contem "$saidasem" "NEXT_PUBLIC_SUPABASE_ANON_KEY"
check "…sem tocar a rede (nenhuma chamada registrada)" igual "$(chamadas "$csem")" '0'

# ════════════════════════════════════════════════════════════════════════════
# (2) The guard — read by install.sh and RATED
# ════════════════════════════════════════════════════════════════════════════
echo
echo "a guarda (#2945): a sonda só entra no traefik, com o Supabase desta VPS"

# The `if` line that opens the block, READ from the file and
# executed: the truth condition, not a copy. If install.sh stops
# requiring traefik mode, this is the case that falls —
# rewriting the condition here would be green with the source sabotaged.
n_sonda="$(grep -n 'sondar_rota_publica_do_supabase' "$INSTALL_SH" | head -1 | cut -d: -f1)"
guarda=""
for ((i = n_sonda; i > 0; i--)); do
  linha="$(sed -n "${i}p" "$INSTALL_SH")"
  case "$linha" in
    if\ *then)
      guarda="${linha#if }"
      guarda="${guarda%then}"
      guarda="$(printf '%s' "$guarda" | sed 's/[[:space:];]*$//')"
      break
      ;;
  esac
done
check "li a guarda do install.sh (não é vacuidade — sem ela, o resto não mede nada)" \
  test -n "$guarda"

veredito_guarda() {  # veredito_guarda <REVERSE_PROXY> <SUPABASE_INTERNAL_URL> <APP_SAUDAVEL> → ENTRA|NAO
  REVERSE_PROXY="$1" SUPABASE_INTERNAL_URL="$2" APP_SAUDAVEL="$3" \
    bash -c "if $guarda; then printf ENTRA; else printf NAO; fi" 2>/dev/null
}
check "traefik + Supabase desta VPS + app saudável: a sonda ENTRA" \
  igual "$(veredito_guarda traefik http://127.0.0.1:8000 1)" ENTRA
check "CONTROLE Caddy: a sonda NÃO entra" \
  igual "$(veredito_guarda caddy http://127.0.0.1:8000 1)" NAO
check "CONTROLE sem REVERSE_PROXY no ambiente: o padrão caddy mantém a sonda fora" \
  igual "$(veredito_guarda '' http://127.0.0.1:8000 1)" NAO
check "CONTROLE Supabase na NUVEM (sem URL interna): a sonda NÃO entra" \
  igual "$(veredito_guarda traefik '' 1)" NAO
check "CONTROLE app não saudável: a sonda NÃO entra" \
  igual "$(veredito_guarda traefik http://127.0.0.1:8000 0)" NAO

# ════════════════════════════════════════════════════════════════════════════
# (3) What install.sh DOES with rc — read from there and RATED
# ════════════════════════════════════════════════════════════════════════════
echo
echo "o rc (#2945): 0 aprova, 1 PARA a instalação, 2 avisa e segue"

# The real block, READ from install.sh (from the line that resets the rc
# to `esac`) and EXECUTED with the probe and outputs replaced by doubles:
# it is the real decision that is under test, not a reimplementation of
# it. If the block changes shape, the "não é vacuidade" case drops and warns.
n_rc="$(grep -n '^  rota_publica_rc=0$' "$INSTALL_SH" | head -1 | cut -d: -f1)"
n_case="$(grep -n 'case "\$rota_publica_rc" in' "$INSTALL_SH" | head -1 | cut -d: -f1)"
n_esac="$(awk -v i="${n_case:-0}" 'NR >= i && /^  esac$/ { print NR; exit }' "$INSTALL_SH")"
bloco_rc=""
if [ -n "$n_rc" ] && [ -n "$n_case" ] && [ -n "$n_esac" ]; then
  bloco_rc="$(sed -n "${n_rc},${n_esac}p" "$INSTALL_SH")"
fi
check "li o tratamento do rc do install.sh (não é vacuidade)" test -n "$bloco_rc"

veredito_rc() {  # veredito_rc <rc returned by probe> → OK|FOR|WARNING
  RC_DA_SONDA="$1" BLOCO="$bloco_rc" bash -c '
    set -uo pipefail
    DOMAIN="crm.exemplo.com.br"
    t() { printf "%s" "$1"; }
    c_grn() { printf "OK"; }
    c_ylw() { printf "AVISO"; }
    die() { printf "PARA"; }
    sondar_rota_publica_do_supabase() { printf "diagnóstico do #2945"; return "$RC_DA_SONDA"; }
    eval "$BLOCO"
  ' 2>/dev/null
}
check "rc 0 (a rota chegou ao GoTrue): a instalação segue verde" \
  igual "$(veredito_rc 0)" OK
check "rc 1 (a assinatura do app): a instalação PARA" igual "$(veredito_rc 1)" PARA
check "rc 2 (não provei): a instalação AVISA e SEGUE — não aborta" \
  igual "$(veredito_rc 2)" AVISO
check "CONTROLE rc desconhecido (5xx, 521, 000 de outra origem): nunca vira verde" \
  igual "$(veredito_rc 9)" AVISO

# ════════════════════════════════════════════════════════════════════════════
# (4) The tips: where the probe lives, where it is called, and the #2099 comment
# ════════════════════════════════════════════════════════════════════════════
echo
echo "as pontas (#2945)"

check "a sonda está em _common.sh (a lib compartilhada pelo kit)" \
  grep -q '^sondar_rota_publica_do_supabase()' "$COMMON"
check "sintaxe Bash válida em _common.sh, install.sh e install-single-server.sh" \
  bash -c 'for f in "$@"; do bash -n "$f" || exit 1; done' _ "$COMMON" "$INSTALL_SH" "$INSTALADOR"
check "sintaxe Bash válida neste teste" bash -n "${BASH_SOURCE[0]}"

n_health="$(grep -n 'wait_app_healthy 30 3' "$INSTALL_SH" | head -1 | cut -d: -f1)"
check "a sonda é chamada DEPOIS do healthcheck do app" \
  test "${n_sonda:-0}" -gt "${n_health:-999999}"
n_banner="$(grep -n 'Instalação concluída!' "$INSTALL_SH" | tail -1 | cut -d: -f1)"
check "a sonda é chamada ANTES da tela final (a prova não chega depois do verde)" \
  test "${n_sonda:-0}" -lt "${n_banner:-0}"
check "a URL sondada é o domínio do .env (DOMAIN), e não a URL do Supabase da nuvem" \
  grep -q 'sondar_rota_publica_do_supabase "https://\${DOMAIN}"' "$INSTALL_SH"

# Author's 2 request: install-single-server.sh's comment stated that
# `v_sb_key()` calls the public route — no longer calls since #2933.
check "o comentário não afirma mais que v_sb_key() chama a rota pública" \
  bash -c '! grep -q "v_sb_key() chama" "$1"' _ "$INSTALADOR"
check "…e aponta a sonda que passou a provar a rota pública" \
  grep -q 'sondar_rota_publica_do_supabase' "$INSTALADOR"

echo
if [ "$FAILS" -ne 0 ]; then
  printf '%d caso(s) reprovado(s)\n' "$FAILS"
  exit 1
fi
echo "todos os casos passaram"
