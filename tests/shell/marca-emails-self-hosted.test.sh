#!/usr/bin/env bash
# The Supabase CLOUD token warning in an installation with Supabase on the VPS itself.
#
# UNDER TEST: `brand-emails.sh`, invoked by install.sh for a
# single-server installation, must NOT send beginners to supabase.com
# for `SUPABASE_ACCESS_TOKEN` (`sbp_...`). That token belongs to the
# CLOUD Management API; this VPS's Supabase has no Management API,
# and install-single-server.sh / update.sh already wrote email
# templates directly to GoTrue (gravar_modelos_do_gotrue, _common.sh — #2109).
#
# Measured on a real single-server installation (PR 4,
# 2026-10-07): the terminal showed "⚠ sem SUPABASE_ACCESS_TOKEN —
# não dá para configurar os e-mails de acesso sozinho." and the
# recipe for `export SUPABASE_ACCESS_TOKEN=sbp_...`. The cause is
# ORDER: the token check ran before any question about the topology.
#
# Controls: in the Supabase of the CLOUD (and with the empty URL, where it is not
# possible to know the topology) the token warning continues — there it is the right step.

set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
SCRIPT="$ROOT_DIR/hostgator-setup-kit/brand-emails.sh"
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

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# A fake project tree: the CRM's `.env`, the templates that
# the script renders, and optionally the VPS's Supabase `.env`.
montar() {  # montar <name> <CRM .env lines> [<Supabase .env lines>]
  local raiz="$WORK/$1"
  mkdir -p "$raiz/supabase/templates"
  cp "$ROOT_DIR/supabase/templates/confirmation.html" "$ROOT_DIR/supabase/templates/recovery.html" \
    "$raiz/supabase/templates/"
  printf '%s\n' "$2" > "$raiz/.env"
  if [ -n "${3:-}" ]; then
    mkdir -p "$raiz/.runtime/supabase"
    printf '%s\n' "$3" > "$raiz/.runtime/supabase/.env"
  fi
}

# It runs like install.sh runs: without token, with the requested backlog file. `env -u`
# because a token or URL in the environment of whoever runs the test would change the case.
rodar() {  # rodar <name> → $WORK/<name>.out, $WORK/<name>.pend, $WORK/<name>.rc
  : > "$WORK/$1.pend"
  env -u SUPABASE_ACCESS_TOKEN -u NEXT_PUBLIC_SUPABASE_URL -u SINGLE_SERVER -u NEXT_PUBLIC_APP_URL \
    PENDENCIA_ARQUIVO="$WORK/$1.pend" \
    bash "$SCRIPT" --projeto "$WORK/$1" > "$WORK/$1.out" 2>&1
  echo $? > "$WORK/$1.rc"
}

saiu_zero()  { [ "$(cat "$WORK/$1.rc")" = 0 ]; }
diz()        { grep -qF -- "$2" "$WORK/$1.out"; }
nao_diz()    { ! grep -qF -- "$2" "$WORK/$1.out"; }
sem_pend()   { [ ! -s "$WORK/$1.pend" ]; }
com_pend()   { [ -s "$WORK/$1.pend" ]; }

CRM_SINGLE='SINGLE_SERVER=1
NEXT_PUBLIC_SUPABASE_URL=https://crm.exemplo.com.br
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br'
SB_COM_MOLDES='SITE_URL=https://crm.exemplo.com.br
GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://crm.exemplo.com.br/email-templates/confirmation
GOTRUE_MAILER_TEMPLATES_RECOVERY=https://crm.exemplo.com.br/email-templates/recovery'

echo "brand-emails.sh com o Supabase na própria VPS"

# (1) The measured case: newly installed single-server, templates already at GoTrue.
montar single "$CRM_SINGLE" "$SB_COM_MOLDES"
rodar single
check "single-server: sai 0 (a instalação continua)" saiu_zero single
check "single-server: não pede SUPABASE_ACCESS_TOKEN" nao_diz single 'SUPABASE_ACCESS_TOKEN'
check "single-server: não manda buscar token sbp_ de outra conta" nao_diz single 'sbp_'
check "single-server: não manda ao painel da nuvem" nao_diz single 'supabase.com/dashboard'
check "single-server: diz que os moldes já estão no GoTrue desta VPS" diz single 'GoTrue'
check "single-server: não deixa pendência para a tela final" sem_pend single

# (2) Single-server without recorded templates (installation prior to #2109 that
#     has not yet been updated): the step that counts is the update.sh, not a token.
montar single-sem-moldes "$CRM_SINGLE" 'SITE_URL=https://crm.exemplo.com.br'
rodar single-sem-moldes
check "single-server sem moldes: sai 0" saiu_zero single-sem-moldes
check "single-server sem moldes: não manda buscar token sbp_" nao_diz single-sem-moldes 'sbp_'
check "single-server sem moldes: aponta o update.sh" diz single-sem-moldes 'update.sh'
check "single-server sem moldes: anota a pendência para a tela final" com_pend single-sem-moldes

# (2b) #2587 — `--render-em` prints the line to point at GoTrue. On
#      single-server, auth reaches the app via the PRIVATE NETWORK; the public
#      domain goes out through the VPS IP and, behind an external Traefik, times out.
renderizar_em() {  # renderizar_em <name>
  env -u SUPABASE_ACCESS_TOKEN -u NEXT_PUBLIC_SUPABASE_URL -u SINGLE_SERVER -u NEXT_PUBLIC_APP_URL \
    bash "$SCRIPT" --projeto "$WORK/$1" --render-em "$WORK/$1-html" > "$WORK/$1.out" 2>&1
  echo $? > "$WORK/$1.rc"
}
montar single-render "$CRM_SINGLE"
renderizar_em single-render
check "single-server --render-em: sai 0" saiu_zero single-render
check "single-server --render-em: sugere o molde pela rede privada" \
  diz single-render 'GOTRUE_MAILER_TEMPLATES_RECOVERY=http://app:3000/email-templates/recovery'
check "single-server --render-em: não sugere o domínio público" \
  nao_diz single-render 'GOTRUE_MAILER_TEMPLATES_RECOVERY=https://crm.exemplo.com.br'
montar proprio-render 'NEXT_PUBLIC_SUPABASE_URL=https://supabase.meucliente.com.br
NEXT_PUBLIC_APP_URL=https://crm.meucliente.com.br'
renderizar_em proprio-render
check "Supabase próprio --render-em (controle): segue sugerindo o domínio do app" \
  diz proprio-render 'GOTRUE_MAILER_TEMPLATES_RECOVERY=https://crm.meucliente.com.br/email-templates/recovery'

# (3) Supabase itself OUTSIDE the kit (not single-server, not cloud):
#     the path is the GoTrue env — there is also no cloud token to fetch.
montar proprio 'NEXT_PUBLIC_SUPABASE_URL=https://supabase.meucliente.com.br'
rodar proprio
check "Supabase próprio: sai 0" saiu_zero proprio
check "Supabase próprio: não manda buscar token sbp_" nao_diz proprio 'sbp_'
check "Supabase próprio: ensina o caminho do GoTrue" diz proprio 'GOTRUE_MAILER_TEMPLATES'

# (4) CONTROL: in the cloud, the token warning is the right step, and continues.
montar nuvem 'NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnop.supabase.co'
rodar nuvem
check "nuvem (controle): sai 0" saiu_zero nuvem
check "nuvem (controle): continua pedindo o SUPABASE_ACCESS_TOKEN sbp_" diz nuvem 'sbp_'
check "nuvem (controle): anota a pendência" com_pend nuvem

# (5) CONTROL: Empty URL — cannot know the topology; Here's the warning from before.
montar vazia 'APP_NAME=Loja'
rodar vazia
check "URL vazia (controle): continua nomeando SUPABASE_ACCESS_TOKEN" diz vazia 'SUPABASE_ACCESS_TOKEN'

# ── SAME defect on update.sh ────────────────────── ──────────────────────
# On the first `update.sh` WITHOUT a token, the "CONFIRA UMA COISA,
# UMA VEZ SÓ" warning appeared for every topology (install.sh never
# creates `.deskcomm-site-url-avisado`), directing users to "painel do
# Supabase" and `export SUPABASE_ACCESS_TOKEN=sbp_...`. In
# single-server mode, the kit owns Site URL (install-single-server.sh has
# always written SITE_URL and ADDITIONAL_REDIRECT_URLS); with
# independently hosted Supabase, check its .env, not the cloud dashboard. The
# text is in `aviso_do_site_url` (_common.sh), reread by update.sh after checkout.
echo
echo "update.sh: o aviso do Site URL, por topologia"

aviso() {  # aviso <name> <SINGLE_SERVER> <NEXT_PUBLIC_SUPABASE_URL>
  env -u SUPABASE_ACCESS_TOKEN SINGLE_SERVER="$2" NEXT_PUBLIC_SUPABASE_URL="$3" NO_COLOR=1 \
    bash -c '. "$1/hostgator-setup-kit/_common.sh"; set +e; aviso_do_site_url https://crm.exemplo.com.br' \
    _ "$ROOT_DIR" > "$WORK/$1.out" 2>&1
  echo $? > "$WORK/$1.rc"
}

aviso up-single 1 https://crm.exemplo.com.br
# Without the function, the "não diz" below would experience no output: the rc stops.
check "update.sh single-server: a função existe e sai 0" saiu_zero up-single
check "update.sh single-server: não pede SUPABASE_ACCESS_TOKEN" nao_diz up-single 'SUPABASE_ACCESS_TOKEN'
check "update.sh single-server: não manda ao painel do Supabase" nao_diz up-single 'Supabase dashboard'
check "update.sh single-server: não imprime o aviso (o Site URL é do kit)" nao_diz up-single 'CHECK ONE THING, JUST ONCE'

aviso up-proprio 0 https://supabase.meucliente.com.br
check "update.sh Supabase próprio: não manda buscar token sbp_" nao_diz up-proprio 'sbp_'
check "update.sh Supabase próprio: não manda ao painel do Supabase" nao_diz up-proprio 'Supabase dashboard'
check "update.sh Supabase próprio: confere o SITE_URL no .env do Supabase dele" diz up-proprio 'SITE_URL=https://crm.exemplo.com.br'
check "update.sh Supabase próprio: e o ADDITIONAL_REDIRECT_URLS" diz up-proprio 'ADDITIONAL_REDIRECT_URLS=https://crm.exemplo.com.br/auth/confirm'

aviso up-nuvem 0 https://abcdefghijklmnop.supabase.co
check "update.sh nuvem (controle): imprime o aviso" diz up-nuvem 'CHECK ONE THING, JUST ONCE'
check "update.sh nuvem (controle): aponta o painel do Supabase" diz up-nuvem 'Supabase dashboard'
check "update.sh nuvem (controle): receita o token sbp_" diz up-nuvem 'SUPABASE_ACCESS_TOKEN=sbp_'

aviso up-vazia 0 ''
check "update.sh URL vazia (controle): segue com o aviso da nuvem" diz up-vazia 'SUPABASE_ACCESS_TOKEN=sbp_'

# The wiring: update.sh prints the warning using the function,
# and no longer using its own text that ignores the topology.
UP="$ROOT_DIR/hostgator-setup-kit/update.sh"
# Anchored in the CALL: the comment that points to the function also has the name.
check "update.sh chama aviso_do_site_url" grep -qE '^ *aviso_do_site_url ' "$UP"
check "update.sh não receita o token sbp_ fora da função" bash -c '! grep -qF "SUPABASE_ACCESS_TOKEN=sbp_" "$1"' _ "$UP"

# ── MANUAL ORIENTATION of `instrua_e_saia`, by topology ──────────────────
# `instrua_e_saia` handles every unresolved requirement by explaining
# the manual step. "no painel do Supabase: Authentication → URL
# Configuration" applies only in the CLOUD — self-hosted Supabase (the
# kit's or independently hosted) has no project in the cloud
# dashboard, so sending operators there leads nowhere. Use the SAME
# criterion as `aviso_do_site_url` (_common.sh:585): `SINGLE_SERVER=1` →
# kit Supabase; `NEXT_PUBLIC_SUPABASE_URL` matching `*.supabase.co` (or
# empty, topology unknown) → cloud; another URL → independently hosted Supabase.
#
# The trigger is the same for the three topologies — missing models in
# the repo cause the script to fall into `instrua_e_saia` at the same point
# (:232). So the difference measured is only the TEXT, not the path to it.
echo
echo "brand-emails.sh: a orientação manual de instrua_e_saia, por topologia"

montar_sem_modelos() {  # montar_sem_modelos <name> <lines of CRM .env>
  montar "$1" "$2"
  rm -rf "$WORK/$1/supabase/templates"
}

montar_sem_modelos sem-modelos-single "$CRM_SINGLE"
rodar sem-modelos-single
check "single-server: o passo manual existe e a instalação sai 0" saiu_zero sem-modelos-single
check "single-server: anota a pendência para a tela final" com_pend sem-modelos-single
check "single-server: NÃO manda ao painel da nuvem" nao_diz sem-modelos-single 'Supabase dashboard'
check "single-server: NÃO mostra o caminho de painel da nuvem" \
  nao_diz sem-modelos-single 'Authentication → URL Configuration'
check "single-server: aponta o update.sh do kit" diz sem-modelos-single 'update.sh'
check "single-server: e o .env do Supabase dele (SITE_URL)" diz sem-modelos-single 'SITE_URL'
check "single-server: diz onde fica o .env do Supabase do kit" diz sem-modelos-single '.runtime/supabase'

montar_sem_modelos sem-modelos-proprio 'NEXT_PUBLIC_SUPABASE_URL=https://supabase.meucliente.com.br
NEXT_PUBLIC_APP_URL=https://crm.meucliente.com.br'
rodar sem-modelos-proprio
check "Supabase próprio: sai 0" saiu_zero sem-modelos-proprio
check "Supabase próprio: NÃO manda ao painel da nuvem" nao_diz sem-modelos-proprio 'Supabase dashboard'
check "Supabase próprio: NÃO mostra o caminho de painel da nuvem" \
  nao_diz sem-modelos-proprio 'Authentication → URL Configuration'
check "Supabase próprio: confere o SITE_URL no .env do Supabase dele" \
  diz sem-modelos-proprio 'SITE_URL'

# POSITIVE CONTROL: in the cloud, the panel path is the right one, and remains the same.
montar_sem_modelos sem-modelos-nuvem 'NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnop.supabase.co
NEXT_PUBLIC_APP_URL=https://crm.exemplo.com.br'
rodar sem-modelos-nuvem
check "nuvem (controle): imprime o passo manual" saiu_zero sem-modelos-nuvem
check "nuvem (controle): aponta o painel do Supabase" diz sem-modelos-nuvem 'Supabase dashboard'
check "nuvem (controle): e o caminho Authentication → URL Configuration" \
  diz sem-modelos-nuvem 'Authentication → URL Configuration'

if [[ "$FAILS" -ne 0 ]]; then
  printf '\n%d teste(s) falharam.\n' "$FAILS"
  for n in single single-sem-moldes proprio sem-modelos-single sem-modelos-proprio sem-modelos-nuvem up-single up-proprio; do
    printf -- '--- saída: %s ---\n' "$n"; cat "$WORK/$n.out"
  done
  exit 1
fi

printf '\nTodos os testes do aviso de token no Supabase próprio passaram.\n'
