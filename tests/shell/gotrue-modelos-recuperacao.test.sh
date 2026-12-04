#!/usr/bin/env bash
# #2109 — password recovery on install-single-server.sh.
#
# WHAT IS UNDER TESTING: the installer, running with an example domain,
# writes to Supabase's `.env` the two keys that make GoTrue look for the
# template IN THE APP (GOTRUE_MAILER_TEMPLATES_RECOVERY and ..._CONFIRMATION)
# — and the compose override delivers these keys to the `auth` container.
# Without them, GoTrue goes up to the standard model, the link goes to
# `/auth/v1/verify` and returns the session in the URL FRAGMENT; fragment never
# reaches the server, `app/auth/confirm` does not find `code` or `token_hash` and
# sends the click to `/login?error=link_invalido`. No one can change their own password.
#
# The PATH is the ENTIRE installer, with a double of `docker` in the PATH and
# `install.sh` exchanged for a register: nothing goes up, nothing is downloaded, no
# container is touched, and the `.env` that comes out is that of the real installer.
#
# Control case: a template that the operator has already pointed to is not overwritten.
#
# #2587 — the template points to the app via the PRIVATE NETWORK (`http://app:3000`), no
# via the public domain: from within the auth container, the domain resolves to the
# IP of the VPS itself, and behind an external Traefik this return gives a timeout.
#
# The subject of the two emails (case 10): GoTrue read it from
# `GOTRUE_MAILER_SUBJECTS_*`, and without them the single-server sent its pattern, in English.

set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
KIT="$ROOT_DIR/hostgator-setup-kit"
OVERRIDE="$KIT/supabase-single-server.override.yml"
INSTALADOR="$KIT/install-single-server.sh"
DOMINIO="crm.exemplo.com.br"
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

# ── test doubles ───────────────────────────────── ─────────────────────────────────
# `docker`: without it the installer dies at the entrance, and with it he
# doesn't touch any container. Every call leaves 0 and empty — there is no other
# tree that owns the containers (the guards pass), there is no line in the
# database (SMTP does not synchronize) and `up -d` from Supabase does not go up at all.
mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'DUBLO'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${DOCKER_LOG:-/dev/null}"
exit 0
DUBLO
chmod +x "$WORK/bin/docker"

# `install.sh`: the canonical step (images, CRM compose, bootstrap)
# is another test. Here it only proves that it was called — what is
# under proof is what the single-server installer writes around it.
instalador_canonico_dublo() {  # instalador_canonico_dublo <tree>
  cat > "$1/hostgator-setup-kit/install.sh" <<'DUBLO'
#!/usr/bin/env bash
printf 'chamado\n' >> "${INSTALL_SH_LOG:-/dev/null}"
exit 0
DUBLO
  chmod +x "$1/hostgator-setup-kit/install.sh"
}

# ── The fake tree: what the installer finds on a newly created VPS ──────
# Supabase's `.env` is what the official setup.sh LEAVES before the installer
# touches it — that's why the download block of the installer itself is skipped.
montar_arvore() {  # montar_arvore <tree> [<key>=<value> ...] (extras in Supabase's .env)
  local raiz="$1"; shift
  mkdir -p "$raiz/hostgator-setup-kit" "$raiz/.runtime/supabase"
  cp "$KIT"/*.sh "$raiz/hostgator-setup-kit/"
  cp "$OVERRIDE" "$raiz/hostgator-setup-kit/"
  instalador_canonico_dublo "$raiz"
  {
    printf 'ANON_KEY=anon_de_teste\n'
    printf 'SERVICE_ROLE_KEY=service_de_teste\n'
    printf 'POSTGRES_PASSWORD=senha_de_teste\n'
    printf 'API_GW_HTTP_PORT=8000\n'
    printf 'DISABLE_SIGNUP=false\n'
    for linha in "$@"; do printf '%s\n' "$linha"; done
  } > "$raiz/.runtime/supabase/.env"
  chmod 600 "$raiz/.runtime/supabase/.env"
}

rodar_instalador() {  # rodar_instalador <tree> [<KEY>=<value> ...] (exported)
  local raiz="$1"; shift
  PATH="$WORK/bin:$PATH" SINGLE_SERVER_ALLOW_LOW_MEMORY=1 DOCKER_LOG="$WORK/docker.log" \
    INSTALL_SH_LOG="$WORK/install-sh.log" "$@" \
    bash "$raiz/hostgator-setup-kit/install-single-server.sh" --domain "$DOMINIO" \
    > "$WORK/saida.log" 2>&1
}

# Two trees: one for the normal case, another for the
# control. The installer exits early on guard/test-double
# failures, and neither case may leave state for the other.
ARVORE="$WORK/fresca"
montar_arvore "$ARVORE"
CONTROLE="$WORK/controle"
montar_arvore "$CONTROLE" \
  'GOTRUE_MAILER_TEMPLATES_RECOVERY=https://molde.do.operador.br/recupera'

echo "modelos de recuperação do GoTrue (#2109)"

check "instalador roda até o fim com o domínio de exemplo" rodar_instalador "$ARVORE"
check "o install.sh canônico foi chamado (o instalador não morreu antes dele)" \
  test -s "$WORK/install-sh.log"
check "o dublê do docker foi o que o instalador usou (nada subiu de verdade)" \
  test -s "$WORK/docker.log"

ENV_SB="$ARVORE/.runtime/supabase/.env"
RECOVERY="GOTRUE_MAILER_TEMPLATES_RECOVERY=http://app:3000/email-templates/recovery"
CONFIRMACAO="GOTRUE_MAILER_TEMPLATES_CONFIRMATION=http://app:3000/email-templates/confirmation"
# The OLD kit standard (before #2587): the public domain.
RECOVERY_ANTIGO="GOTRUE_MAILER_TEMPLATES_RECOVERY=https://$DOMINIO/email-templates/recovery"
CONFIRMACAO_ANTIGA="GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://$DOMINIO/email-templates/confirmation"

# (1) The two lines, with the INTERNAL base of the app (private network) — not the
#     public domain, which from within the auth can only be reached via the IP of the VPS itself.
check "grava o molde de recuperação de senha apontando para o app" \
  grep -qxF "$RECOVERY" "$ENV_SB"
check "grava o molde de confirmação de cadastro apontando para o app" \
  grep -qxF "$CONFIRMACAO" "$ENV_SB"

# (2) One line per key: `set_env_var` erases the key before
#     writing, and a leftover copy would leave compose
#     interpolating the last value — invisible to anyone reading the file.
conta() { grep -c "^$1=" "$ENV_SB" || true; }
check "cada chave aparece exatamente uma vez no .env do Supabase" \
  test "$(conta GOTRUE_MAILER_TEMPLATES_RECOVERY)" = 1 -a \
       "$(conta GOTRUE_MAILER_TEMPLATES_CONFIRMATION)" = 1

# (3) The recording is BEFORE `dc_supabase up -d --wait`: on the first boot, the
#     auth is already configured, and upon re-execution, compose recreates the
#     container whose environment changed. If you recorded it later, the installation
#     would end with GoTrue in the default model until someone restarted the service by hand.
linha_gravacao="$(grep -n '^[[:space:]]*gravar_modelos_do_gotrue ' "$INSTALADOR" | head -1 | cut -d: -f1)"
linha_boot="$(grep -nE '^[[:space:]]*dc_supabase up -d --wait' "$INSTALADOR" | head -1 | cut -d: -f1)"
gravacao_antes_do_boot() {
  [ -n "$linha_gravacao" ] && [ -n "$linha_boot" ] && [ "$linha_gravacao" -lt "$linha_boot" ]
}
check "modelos gravados antes de o Supabase subir" gravacao_antes_do_boot

# (4) Re-run (installer taught to run again) does not duplicate or swap.
check "segunda execução termina sem erro" rodar_instalador "$ARVORE"
check "segunda execução é idempotente: as mesmas duas linhas, ainda uma por chave" \
  bash -c 'grep -qxF "$1" "$2" && grep -qxF "$3" "$2" && [ "$(grep -c "^GOTRUE_MAILER_TEMPLATES_RECOVERY=" "$2")" = 1 ] && [ "$(grep -c "^GOTRUE_MAILER_TEMPLATES_CONFIRMATION=" "$2")" = 1 ]' \
  _ "$RECOVERY" "$ENV_SB" "$CONFIRMACAO"

# (5) CONTROL CASE: the operator has already indicated a specific mold.
#     The installer preserves what exists and only completes what is missing.
check "controle: instalador roda sobre um .env que já tem um molde" \
  rodar_instalador "$CONTROLE"
ENV_C="$CONTROLE/.runtime/supabase/.env"
check "controle: molde de recuperação já posto pelo operador não é sobrescrito" \
  grep -qxF 'GOTRUE_MAILER_TEMPLATES_RECOVERY=https://molde.do.operador.br/recupera' "$ENV_C"
check "controle: a chave que faltava é gravada ao lado da pré-existente" \
  grep -qxF "$CONFIRMACAO" "$ENV_C"

# (6) `.env` only changes the container if compose maps the key: the
#     official compose doesn't map GOTRUE_MAILER_TEMPLATES_*, so the override is
#     part of the fix — and the empty default preserves the GoTrue default template.
check "override entrega o molde de confirmação ao serviço auth (default vazio)" \
  grep -qxF '      GOTRUE_MAILER_TEMPLATES_CONFIRMATION: "${GOTRUE_MAILER_TEMPLATES_CONFIRMATION:-}"' "$OVERRIDE"
check "override entrega o molde de recuperação ao serviço auth (default vazio)" \
  grep -qxF '      GOTRUE_MAILER_TEMPLATES_RECOVERY: "${GOTRUE_MAILER_TEMPLATES_RECOVERY:-}"' "$OVERRIDE"
# The auth block is CUT (from ` auth:` to the next service),
# not a window of N lines: the fixed window would leak to the
# next service and miss the end of the auth when `environment` grew.
bloco_auth() { awk '/^  auth:$/{d=1;next} d&&/^  [^ #]/{exit} d' "$OVERRIDE"; }
check "auth permanece na rede padrão do Supabase" \
  bash -c 'grep -qxF "      default: {}" <<<"$1"' _ "$(bloco_auth)"
check "auth alcança o app pela rede privada" \
  bash -c 'grep -qxF "      deskcomm_private: {}" <<<"$1"' _ "$(bloco_auth)"
check "a rede privada que o auth usa é a declarada no topo do override" \
  bash -c 'awk "/^networks:\$/{d=1;next} d" "$1" | grep -qxF "  deskcomm_private:"' _ "$OVERRIDE"

# (7) WHO HAS ALREADY INSTALLED IT: update.sh calls
#     `atualizar_supabase_single_server` (_common.sh), and it is in her BODY that the
#     recording has to take place — in an update, the OLD update.sh performs it, who
#     rereads the new _common.sh (#1653). The starting .env is from an installation prior
#     to this fix: it has the SITE_URL that the installer saved and none of the keys. The
#     ref is already the pinned one, so the official update.sh of the Supabase is not called.
ANTIGA="$WORK/antiga"
SB_A="$ANTIGA/.runtime/supabase"
mkdir -p "$SB_A"
ref_pinada="$(bash -c 'KIT_DIR="$1"; . "$KIT_DIR/_common.sh"; printf %s "$SUPABASE_REF"' _ "$KIT")"
printf 'ref=%s\n' "$ref_pinada" > "$SB_A/.supabase-version"
instalacao_antiga() {  # instalacao_antiga [<extra line from .env>]
  { printf 'SITE_URL=https://%s\n' "$DOMINIO"; printf 'DISABLE_SIGNUP=false\n'
    [ $# -gt 0 ] && printf '%s\n' "$1"; } > "$SB_A/.env"
}
# Supabase's compose runs under `env -i` (dc_supabase): the log path
# is WRITTEN in the double, because DOCKER_LOG doesn't survive until it.
mkdir -p "$WORK/bin-update"
{ printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> %q\nexit 0\n' "$WORK/docker-update.log"; } \
  > "$WORK/bin-update/docker"
chmod +x "$WORK/bin-update/docker"
atualizar_antiga() {
  PATH="$WORK/bin-update:$PATH" PROJECT_DIR="$ANTIGA" \
    bash -c 'KIT_DIR="$1"; . "$KIT_DIR/_common.sh"; atualizar_supabase_single_server' _ "$KIT" \
    > "$WORK/update.log" 2>&1
}
instalacao_antiga
check "update: atualizar_supabase_single_server termina bem numa instalação antiga" atualizar_antiga
check "update: quem já instalou recebe o molde de recuperação" grep -qxF "$RECOVERY" "$SB_A/.env"
check "update: quem já instalou recebe o molde de confirmação" grep -qxF "$CONFIRMACAO" "$SB_A/.env"
check "update: o Supabase sobe depois da gravação (o compose recria o auth)" \
  grep -qF 'compose up -d --wait' "$WORK/docker-update.log"
instalacao_antiga 'GOTRUE_MAILER_TEMPLATES_RECOVERY=https://molde.do.operador.br/recupera'
atualizar_antiga
check "update: molde que o operador já apontou não é sobrescrito" \
  grep -qxF 'GOTRUE_MAILER_TEMPLATES_RECOVERY=https://molde.do.operador.br/recupera' "$SB_A/.env"
check "update: e a chave que faltava é completada" grep -qxF "$CONFIRMACAO" "$SB_A/.env"
# (8) #2587 — THOSE WHO ALREADY INSTALLED with the old standard (the public domain,
#     which the kit itself recorded) are migrated to the internal base. What the
#     operator pointed to elsewhere remains — including another template in the same domain.
instalacao_antiga "$RECOVERY_ANTIGO"
printf '%s\n' "$CONFIRMACAO_ANTIGA" >> "$SB_A/.env"
atualizar_antiga
check "update: o molde de recuperação no padrão antigo do kit vai para a rede privada" \
  grep -qxF "$RECOVERY" "$SB_A/.env"
check "update: o molde de confirmação no padrão antigo do kit vai para a rede privada" \
  grep -qxF "$CONFIRMACAO" "$SB_A/.env"
check "update: a migração não deixa a linha antiga para trás" \
  bash -c '! grep -q "^GOTRUE_MAILER_TEMPLATES_.*=https://" "$1"' _ "$SB_A/.env"
instalacao_antiga "GOTRUE_MAILER_TEMPLATES_RECOVERY=https://$DOMINIO/meu-molde/recovery"
atualizar_antiga
check "update: molde do operador no MESMO domínio, fora do padrão do kit, fica" \
  grep -qxF "GOTRUE_MAILER_TEMPLATES_RECOVERY=https://$DOMINIO/meu-molde/recovery" "$SB_A/.env"

# (9) THE GUARD is narrow: it accepts https:// and EXACTLY the internal base of the app.
#     Another http (localhost, mainly) does not record anything
#     — inside the auth container, localhost is the auth itself.
printf 'DISABLE_SIGNUP=false\n' > "$SB_A/.env"
bash -c 'KIT_DIR="$1"; . "$KIT_DIR/_common.sh"; gravar_modelos_do_gotrue "$2" "http://localhost:3000"' \
  _ "$KIT" "$SB_A/.env" > /dev/null 2>&1
check "guarda: base http que não é a interna do app (localhost) não grava molde" \
  bash -c '! grep -q "^GOTRUE_MAILER_TEMPLATES_" "$1"' _ "$SB_A/.env"
atualizar_antiga
check "update: sem SITE_URL, o molde interno é gravado (não depende do domínio)" \
  grep -qxF "$RECOVERY" "$SB_A/.env"

# (10) THE SUBJECT. GoTrue reads it from its own configuration, never from
#      the template: without `GOTRUE_MAILER_SUBJECTS_*` it sends its pattern, in
#      English, over the body in Portuguese. Recorded using the same path as the
#      templates — during installation and updating —, without the brand (the
#      dealer's brand lives in the database), and what the operator wrote remains.
ASSUNTO_CONFIRMACAO="GOTRUE_MAILER_SUBJECTS_CONFIRMATION=Confirm your email"
ASSUNTO_RECOVERY="GOTRUE_MAILER_SUBJECTS_RECOVERY=Reset your password"
check "assunto: a instalação grava o da confirmação" grep -qxF "$ASSUNTO_CONFIRMACAO" "$ENV_SB"
check "assunto: a instalação grava o da recuperação" grep -qxF "$ASSUNTO_RECOVERY" "$ENV_SB"
check "assunto: uma linha por chave, também depois da segunda execução" \
  test "$(conta GOTRUE_MAILER_SUBJECTS_CONFIRMATION)" = 1 -a \
       "$(conta GOTRUE_MAILER_SUBJECTS_RECOVERY)" = 1
check "assunto: sem o nome do produto (a marca do revendedor mora no banco)" \
  bash -c '! grep -qi "^GOTRUE_MAILER_SUBJECTS_.*deskcomm" "$1"' _ "$ENV_SB"
check "assunto: override entrega o da confirmação ao serviço auth (default vazio)" \
  grep -qxF '      GOTRUE_MAILER_SUBJECTS_CONFIRMATION: "${GOTRUE_MAILER_SUBJECTS_CONFIRMATION:-}"' "$OVERRIDE"
check "assunto: override entrega o da recuperação ao serviço auth (default vazio)" \
  grep -qxF '      GOTRUE_MAILER_SUBJECTS_RECOVERY: "${GOTRUE_MAILER_SUBJECTS_RECOVERY:-}"' "$OVERRIDE"
check "assunto: as duas chaves estão no bloco do auth, e não em outro serviço" \
  bash -c 'grep -qF "GOTRUE_MAILER_SUBJECTS_CONFIRMATION" <<<"$1" && grep -qF "GOTRUE_MAILER_SUBJECTS_RECOVERY" <<<"$1"' _ "$(bloco_auth)"
instalacao_antiga
atualizar_antiga
check "assunto: quem já instalou recebe os dois pela atualização" \
  bash -c 'grep -qxF "$1" "$3" && grep -qxF "$2" "$3"' _ "$ASSUNTO_CONFIRMACAO" "$ASSUNTO_RECOVERY" "$SB_A/.env"
instalacao_antiga 'GOTRUE_MAILER_SUBJECTS_RECOVERY=Sua senha nova na Loja'
atualizar_antiga
check "assunto: o que o operador escreveu não é sobrescrito" \
  grep -qxF 'GOTRUE_MAILER_SUBJECTS_RECOVERY=Sua senha nova na Loja' "$SB_A/.env"
check "assunto: e o que faltava é completado" grep -qxF "$ASSUNTO_CONFIRMACAO" "$SB_A/.env"

if [[ "$FAILS" -ne 0 ]]; then
  printf '\n%d teste(s) falharam.\n' "$FAILS"
  printf -- '--- saída do instalador (últimas 20 linhas) ---\n'
  tail -20 "$WORK/saida.log" 2>/dev/null || true
  exit 1
fi

printf '\nTodos os testes dos modelos de recuperação passaram.\n'
