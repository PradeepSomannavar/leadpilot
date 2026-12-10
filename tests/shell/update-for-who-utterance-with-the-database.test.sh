#!/usr/bin/env bash
# Proof that the update knows WHO to stop before moving the
# database — with `docker` replaced by a test double. Nothing here
# touches the wheeler's machine: no container goes up, no container stops.
#
#   bash tests/shell/update-for-who-utterance-with-the-database.test.sh
#
# ## Why does this file exist
#
# `baseline.sql` applies each isolation rule as DELETE then CREATE — it's
# the only portable way, because Postgres doesn't have `create or replace
# policy`. With live traffic this becomes a lock dispute, and when CREATE
# locks, DELETE is already valid: the rule disappears, the database starts to
# deny the reading in silence, and the screen is EMPTY without a single error.
#
# Measured in a real installation, on the same day and with the
#   same file: everything standing
#   ................................ 113 CRM crashes stopped
#   ................................ 60 CRM + rest + realtime + studio crashes stopped .... 0 crashes
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
falhas=0
ok()  { printf '  \342\234\223 %s\n' "$1"; }
nao() { printf '  \342\234\227 %s\n     esperava: %s\n     veio:     %s\n' "$1" "$2" "$3"; falhas=$((falhas + 1)); }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"

# `docker` double: returns the list of containers that the REAL installation
# has (measured in 2026-09-12), including those from OTHER systems on the
# same VPS — it is precisely against them that the list needs to be explicit.
cat > "$tmp/bin/docker" <<'DUBLE'
#!/usr/bin/env bash
if [ "$1" = "ps" ]; then
  cat <<'LISTA'
deskcomm-app-1
deskcomm-worker-1
deskcomm-scheduler-1
realtime-dev.supabase-realtime
supabase-auth
supabase-db
supabase-rest
supabase-studio
imobplus-server-app-1
wordpress_app_pljr
LISTA
  exit 0
fi
exit 0
DUBLE
chmod +x "$tmp/bin/docker"
export PATH="$tmp/bin:$PATH"

# `_common.sh` opens with `set -euo pipefail`; Without disarming `-e`
# after loading it, the first unmarried `grep` would knock the entire
# suite silent — and a test file that dies early passes for "verde".
# shellcheck disable=SC1090
. "$RAIZ/hostgator-setup-kit/_common.sh"
set +e

echo "caso 0 — GUARDA DE VACUIDADE: a função existe"
# Without this case, the ones at the bottom pass by accident while the
# function does not exist: "a saída vazia não contém imobplus" is true, and so
# is "hospedado devolve vazio" — an entire green file measuring nothingness.
# Measured: Running this test before implementation, 3 of 4 cases turned green.
if declare -F supabase_local_containers >/dev/null 2>&1; then
  ok "supabase_local_containers está declarada"
else
  nao "supabase_local_containers existe" "declarada em _common.sh" "ausente — os casos abaixo medem o nada"
fi

echo "caso 1 — acha as três peças do Supabase local"
saida="$(supabase_local_containers | sort | tr '\n' ' ')"
esperado="realtime-dev.supabase-realtime supabase-rest supabase-studio "
[ "$saida" = "$esperado" ] && ok "achou as três, e só elas" \
  || nao "as três peças" "$esperado" "$saida"

echo "caso 2 — NÃO leva sistema de terceiro junto"
case "$saida" in
  *imobplus*|*wordpress*) nao "não toca em outro sistema" "sem imobplus/wordpress" "$saida" ;;
  *) ok "imobplus e wordpress ficam de fora" ;;
esac

echo "caso 3 — NÃO leva o banco nem o auth"
# Stopping the database would be absurd (that's where DDL runs) and
# taking down the auth would log out whoever is on the screen without any need.
case "$saida" in
  *supabase-db*|*supabase-auth*) nao "poupa o banco e o auth" "sem supabase-db/auth" "$saida" ;;
  *) ok "supabase-db e supabase-auth ficam de pé" ;;
esac

echo "caso 4 — CONTROLE: Supabase hospedado devolve vazio"
# Without this control, a function that returns the entire list would pass the three
# cases above by accident. And it measures the decision that makes the fix portable:
# where Supabase is hosted there is nothing to stop, and the check is the one who protects it.
cat > "$tmp/bin/docker" <<'DUBLE'
#!/usr/bin/env bash
if [ "$1" = "ps" ]; then printf 'deskcomm-app-1\ndeskcomm-worker-1\n'; exit 0; fi
exit 0
DUBLE
chmod +x "$tmp/bin/docker"
vazio="$(supabase_local_containers | tr -d '[:space:]')"
[ -z "$vazio" ] && ok "hospedado: nada a parar" || nao "hospedado devolve vazio" "(vazio)" "$vazio"

# ── THE WHOLE CYCLE, with `docker` recording everything that was called ──────────────
#
# From here on out, the test doubles writes down each invocation in
# a diary, and the cases read the diary. It's the only way to prove
# WHO was stopped and WHO returned without actually stopping anything.
diario="$tmp/chamadas.txt"
cat > "$tmp/bin/docker" <<DUBLE
#!/usr/bin/env bash
echo "\$*" >> "$diario"
if [ "\$1" = "ps" ]; then
  printf 'deskcomm-app-1\nrealtime-dev.supabase-realtime\nsupabase-rest\nsupabase-studio\nimobplus-server-app-1\n'
  exit 0
fi
exit 0
DUBLE
chmod +x "$tmp/bin/docker"

echo "caso 5 — GUARDA DE VACUIDADE: as funções do ciclo existem"
for f in pausar_o_que_fala_com_o_banco restaurar_servicos; do
  declare -F "$f" >/dev/null 2>&1 && ok "$f está declarada" \
    || nao "$f existe" "declarada em _common.sh" "ausente — os casos abaixo medem o nada"
done

echo "caso 6 — para as três peças do Supabase pelo nome exato"
: > "$diario"; REGRAS_FALTANDO=""
pausar_o_que_fala_com_o_banco >/dev/null 2>&1
grep -q 'stop realtime-dev.supabase-realtime supabase-rest supabase-studio' "$diario" \
  && ok "parou as três num comando só" \
  || nao "parar as três" "stop realtime-dev... supabase-rest supabase-studio" "$(tr '\n' ';' < "$diario")"
grep -q 'stop app worker scheduler' "$diario" \
  && ok "e parou o CRM, o worker e o agendador" \
  || nao "parar o CRM" "stop app worker scheduler" "$(tr '\n' ';' < "$diario")"

echo "caso 7 — com regra faltando, o CRM NÃO volta ao ar"
# A CRM down is a visible problem that someone solves. An on-air CRM
# without isolation rules shows an empty screen to everyone and no one
# knows why — that's exactly what an entire day in this facility cost.
: > "$diario"; REGRAS_FALTANDO="crm_leads_select|crm_leads"
restaurar_servicos >/dev/null 2>&1
grep -q 'start realtime-dev' "$diario" \
  && ok "as peças do Supabase voltam (elas não são o risco)" \
  || nao "peças do Supabase voltam" "start realtime-dev..." "$(tr '\n' ';' < "$diario")"
grep -q 'up -d app' "$diario" \
  && nao "o CRM fica parado" "sem 'up -d app'" "$(tr '\n' ';' < "$diario")" \
  || ok "o CRM fica parado de propósito"

echo "caso 8 — CONTROLE: sem regra faltando, o CRM volta"
# Without this control, an implementation that NEVER updated the CRM would pass in
# the 7 case — and would leave every installation in the world offline after updating.
: > "$diario"; REGRAS_FALTANDO=""
pausar_o_que_fala_com_o_banco >/dev/null 2>&1
: > "$diario"
restaurar_servicos >/dev/null 2>&1
grep -q 'up -d app' "$diario" && ok "tudo certo: o CRM volta" \
  || nao "o CRM volta" "up -d app" "$(tr '\n' ';' < "$diario")"


# ── THE BUTTON DOES NOT LIT BEFORE THE IMAGE EXISTS ─────────────────────────────
#
# MEASURED in 2026-09-13, and the person who saw it was the owner of the
# installation: the screen offered "Nova versão · 1.17.16" while its image
# was still being built. The agent decided by ONLY looking at the label in
# Git — he never asked if there was anything to download. The window
# between publishing the label and the image being ready is about six minutes.
#
# Before, this was a scare: the update warned "a versão ainda está
# publicando, rode de novo em alguns minutos" and the system
# continued to run with the old version, because nothing had been stopped.
#
# After the break in services, it was no longer a scare. The app is STOPPED before
# the database, and the return uses the address of the NEW image — recorded before
# trying to download it. Without an image, he won't come back. A scare turned into a fall.
diario_img="$tmp/imagens.txt"
duble_registro() {  # duble_registro <tags that exist, separated by space>
  cat > "$tmp/bin/docker" <<DUBLE
#!/usr/bin/env bash
echo "\$*" >> "$diario_img"
if [ "\$1" = "buildx" ] && [ "\$2" = "imagetools" ]; then
  for t in $1; do case "\$4" in *:\$t) exit 0 ;; esac; done
  exit 1
fi
if [ "\$1" = "ps" ]; then exit 0; fi
exit 0
DUBLE
  chmod +x "$tmp/bin/docker"
}

echo "caso 9 — GUARDA DE VACUIDADE: a função existe"
declare -F veredito_da_imagem_do_app >/dev/null 2>&1 \
  && ok "veredito_da_imagem_do_app está declarada" \
  || nao "veredito_da_imagem_do_app existe" "declarada em _common.sh" "ausente — os casos abaixo medem o nada"

echo "caso 10 — imagem publicada: pode anunciar"
duble_registro "1.17.16 1.17.15"
v="$(veredito_da_imagem_do_app 1.17.16 1.17.15)"
[ "$v" = "publicada" ] && ok "publicada" || nao "publicada" "publicada" "$v"

echo "caso 11 — imagem AINDA NÃO existe: não anuncia"
duble_registro "1.17.15"
v="$(veredito_da_imagem_do_app 1.17.16 1.17.15)"
[ "$v" = "ausente" ] && ok "ausente — a etiqueta saiu na frente da imagem" || nao "ausente" "ausente" "$v"

echo "caso 12 — CONTROLE: registro fora do ar NÃO apaga o botão"
# This is the case that prevents the repair from becoming a worse defect. Without
# the second probe, a VPS with no output to the registry would stop offering
# updates FOREVER, in silence — and no one links screen silence to a network
# problem. The control probe is the INSTALLED version: it exists, of course, because
# it is running. If it doesn't even respond, the problem is the network, not the image.
duble_registro ""
v="$(veredito_da_imagem_do_app 1.17.16 1.17.15)"
[ "$v" = "indisponivel" ] && ok "indisponível — na dúvida, anuncia" || nao "indisponivel" "indisponivel" "$v"

echo "caso 13 — instalação fora de release: sem controle possível, não silencia"
# Those who follow main do not have a version installed to serve as a control
# probe. Without it, you can't separate "imagem faltando" from "registro fora",
# and the right answer is the one that doesn't take anything away from anyone.
duble_registro ""
v="$(veredito_da_imagem_do_app 1.17.16 "")"
[ "$v" = "indisponivel" ] && ok "sem sonda de controle: indisponível" || nao "sem controle" "indisponivel" "$v"

echo "caso 14 — o agente CONSULTA o veredito antes de anunciar"
AGENTE="$(cat "$RAIZ/hostgator-setup-kit/agent.sh")"
case "$AGENTE" in
  *veredito_da_imagem_do_app*) ok "agent.sh consulta o veredito" ;;
  *) nao "agent.sh consulta o veredito" "chamada a veredito_da_imagem_do_app" "ausente" ;;
esac
case "$AGENTE" in
  *'"$VEREDITO_IMAGEM" = "ausente"'*) ok "e só cala quando a imagem está AUSENTE" ;;
  *) nao "só cala em ausente" 'teste contra "ausente"' "ausente" ;;
esac


# -- THE TURN IS NO LONGER CHANGED -----------------------------------------------
#
# MEASURED in 2026-09-13, in a real update: the pause worked, the check ran with
# everything stopped (92 of 92), and the three pieces of Supabase DID NOT COME
# BACK. They stood still until someone noticed — and the update said "concluida".
#
# The cause of that failure has not been determined: the entire chain, played on the
# same VPS with doubles, works. And the evidence was lost when the pieces were uploaded,
# which was the right thing to do with the system offline. What cannot be repeated and what
# silence: `docker start ... >/dev/null 2>&1 || true` leaves no trace
# when it fails.
echo "caso 15 — a volta CONFERE se cada peca subiu"
: > "$diario"
cat > "$tmp/bin/docker" <<DUBLE
#!/usr/bin/env bash
echo "\$*" >> "$diario"
# ATENCAO: heredoc NAO citado — crase aqui dentro vira execucao de comando.
# Este comentario ja travou a suite por conter crases. Sem elas:
# start nao faz nada, e ps devolve vazio, ou seja, a peca NAO voltou.
exit 0
DUBLE
chmod +x "$tmp/bin/docker"
PARADOS="peca-fantasma"; REGRAS_FALTANDO=""
saida_volta="$(restaurar_servicos 2>&1)"
case "$saida_volta" in
  *peca-fantasma*) ok "grita nomeando quem nao voltou" ;;
  *) nao "grita nomeando a peca" "menciona peca-fantasma" "$saida_volta" ;;
esac
case "$saida_volta" in
  *"DATABASE PARTS DIDN'T COME BACK after the update"*) ok "e diz que elas nao voltaram" ;;
  *) nao "diz que nao voltaram" "texto de alarme" "$saida_volta" ;;
esac
grep -qE "^start peca-fantasma$" "$diario" && grep -c "^start peca-fantasma$" "$diario" >/dev/null   && [ "$(grep -c "^start peca-fantasma$" "$diario")" -ge 2 ]   && ok "tenta de novo antes de desistir"   || nao "tenta de novo" "2 tentativas de start" "$(grep -c "^start peca-fantasma$" "$diario") tentativa(s)"

echo "caso 16 — CONTROLE: peca que VOLTA nao gera alarme"
# Without this control, an implementation that screamed would always pass in the 15
# case — and an alarm that rings for nothing teaches the operator to ignore the real alarm.
: > "$diario"
cat > "$tmp/bin/docker" <<DUBLE
#!/usr/bin/env bash
echo "\$*" >> "$diario"
if [ "\$1" = "ps" ]; then printf 'peca-boa
'; fi
exit 0
DUBLE
chmod +x "$tmp/bin/docker"
PARADOS="peca-boa"; REGRAS_FALTANDO=""
saida_volta="$(restaurar_servicos 2>&1)"
case "$saida_volta" in
  *peca-boa*) nao "silencio quando tudo volta" "(sem alarme)" "$saida_volta" ;;
  *) ok "silencio quando tudo volta" ;;
esac

echo "caso 17 — o gatilho cobre INTERRUPCAO, nao so saida normal"
# If the process is interrupted (Ctrl+C, cron kill, restart of the
# machine), a `trap ... EXIT` alone does not trigger in all cases — and
# the installation ends up with parts stopped, exactly the outcome measured.
UP="$(cat "$RAIZ/hostgator-setup-kit/update.sh")"
case "$UP" in
  *"trap restaurar_servicos EXIT INT TERM HUP"*) ok "cobre EXIT, INT, TERM e HUP" ;;
  *) nao "gatilho cobre sinais" "trap ... EXIT INT TERM HUP" "so EXIT" ;;
esac


echo "caso 18 — o banco RELIGA logo depois do banco, nao no fim do script"
# MEASURED in the actual installation, 2026-09-13: the parts stopped at 03:10:18 and the
# script only finished at 03:13:09. Almost THREE MINUTES without Supabase — not by fault,
# by DESIGN: the pause happened at the database stage and the return only at the exit
# trigger, after downloading the image, recreating the container and waiting for healthcheck.
#
# These three minutes exist even when everything goes right, and no one measured
# them because the target was different. The return has to happen as soon as the
# database finishes; the trigger continues to exist, but as a safety net, not as a path.
UP="$(cat "$RAIZ/hostgator-setup-kit/update.sh")"
declare -F religar_o_supabase >/dev/null 2>&1   && ok "religar_o_supabase esta declarada"   || nao "religar_o_supabase existe" "declarada em _common.sh" "ausente"

pos_religa="$(grep -nm1 -E '^[[:space:]]*religar_o_supabase[[:space:]]*$' <<<"$UP" | cut -d: -f1)"
pos_app="$(grep -nm1 -F "step \"Downloading the app's new version and restarting\"" <<<"$UP" | cut -d: -f1)"
if [ -n "$pos_religa" ] && [ -n "$pos_app" ] && [ "$pos_religa" -lt "$pos_app" ]; then
  ok "religa ANTES de baixar a imagem nova"
else
  nao "religa antes da etapa do app" "religar_o_supabase antes da etapa 5" "religa=$pos_religa app=$pos_app"
fi

echo "caso 19 — CONTROLE: religar duas vezes nao reclama nem repete"
# The exit trigger continues to call the return. If it weren't
# idempotent, every successful update would end in a false alarm.
: > "$diario"
cat > "$tmp/bin/docker" <<DUBLE
#!/usr/bin/env bash
echo "\$*" >> "$diario"
if [ "\$1" = "ps" ]; then printf 'peca-boa
'; fi
exit 0
DUBLE
chmod +x "$tmp/bin/docker"
PARADOS="peca-boa"; REGRAS_FALTANDO=""
# ATTENTION: NO `$( )` here. Command substitution runs in SUBSHELL, and
# the cleaning of `PARADOS` that the function does would not return to
# this shell — the test would measure the artifact itself and report
# "repetiu o start" in a correct code. It already happened when writing this case.
religar_o_supabase > "$tmp/religa1.txt" 2>&1
religar_o_supabase > "$tmp/religa2.txt" 2>&1
[ ! -s "$tmp/religa1.txt" ] && [ ! -s "$tmp/religa2.txt" ] && ok "duas chamadas, nenhum alarme"   || nao "idempotente e calada" "(vazio)" "$(cat "$tmp/religa1.txt" "$tmp/religa2.txt")"
[ "$(grep -c "^start " "$diario")" -le 1 ] && ok "a segunda chamada nao repete o start"   || nao "nao repete o start" "no maximo 1" "$(grep -c "^start " "$diario")"


# -- THE MAINTENANCE NOTICE -------------------------------------------------------
#
# Until now, anyone who had the CRM open during the update would see the
# connection error in the browser itself — a screen that doesn't say
# who the problem is or how long it lasts. The pause dropped from ~171s
# to 7s, which shrunk the window but didn't change what you see inside it.
#
# ⚠️ There are TWO hosts with different paths, and the cases cover
# both: with external proxy the routing comes from LABELS; with the
# Caddy from the kit itself, the rule lives in a file within the
# container, and the warning takes on the nickname `app` on the internal network.
export KIT_DIR="$RAIZ/hostgator-setup-kit"
# shellcheck disable=SC1090
. "$KIT_DIR/maintenance.sh"
set +e

duble_diario() {
  cat > "$tmp/bin/docker" <<DUBLE
#!/usr/bin/env bash
echo "\$*" >> "$diario"
exit 0
DUBLE
  chmod +x "$tmp/bin/docker"
}

echo "caso 20 — GUARDA DE VACUIDADE: as duas funcoes existem"
# Without this case, those at the bottom pass by accident: "a
# saida nao contem tls=true" is true when there is no way out.
if declare -F manutencao_sobe >/dev/null 2>&1 && declare -F manutencao_desce >/dev/null 2>&1; then
  ok "manutencao_sobe e manutencao_desce estao declaradas"
else
  nao "as duas funcoes existem" "declaradas em maintenance.sh" "ausente — os casos abaixo medem o nada"
fi

echo "caso 21 — com proxy externo, o aviso sobe roteado pelo dominio REAL"
: > "$diario"; duble_diario
REVERSE_PROXY=traefik DOMAIN="crm.exemplo.com.br" TRAEFIK_NETWORK=traefik manutencao_sobe >/dev/null 2>&1
linha="$(cat "$diario")"
case "$linha" in
  *"deskcomm-manutencao"*) ok "o aviso subiu" ;;
  *) nao "o aviso sobe" "run ... deskcomm-manutencao" "$linha" ;;
esac
case "$linha" in
  *"crm.exemplo.com.br"*) ok "com o dominio da instalacao na regra" ;;
  *) nao "dominio na regra" "Host(crm.exemplo.com.br)" "$linha" ;;
esac

echo "caso 22 — ⛔ REGRESSAO: certificado do Let's Encrypt, nao o interno do proxy"
# The plan of this wave wrote `tls=true` without a resolver. Traefik then serves its
# internal certificate, and anyone who opened the CRM during the update would see an
# UNSAFE SITE warning — worse than the connection error that this page came to remove.
case "$linha" in
  *"tls.certresolver="*) ok "pede o certificado ao resolvedor de verdade" ;;
  *) nao "tls.certresolver" "tls.certresolver=<nome>" "$linha" ;;
esac
case "$linha" in
  *"tls=true"*) nao "sem tls=true pelado" "(ausente)" "$linha" ;;
  *) ok "e nao usa o tls=true pelado" ;;
esac

echo "caso 23 — ⛔ REGRESSAO: a variavel do dominio e DOMAIN, nao APP_DOMAIN"
# `APP_DOMAIN` does not exist anywhere in the kit (measurement: docker-compose.traefik.yml
# uses `${DOMAIN}`). Under `set -u` the update would die on this line — with the CRM
# ALREADY STOPPED, which is the worst possible time for the script to die.
#
# ⚠️ The probe reads the CODE, not the file: comment lines are removed
# first. The first version looked at the entire file and turned red because
# from the comment above, which CITES `${APP_DOMAIN}` to explain the error. Guard
# who disapproves of the documentation of his own error teaches us to delete the documentation.
codigo_manutencao="$(grep -v '^[[:space:]]*#' "$KIT_DIR/maintenance.sh")"
case "$codigo_manutencao" in
  *'${APP_DOMAIN'*) nao "nao usa APP_DOMAIN" "(ausente)" "maintenance.sh usa APP_DOMAIN no codigo" ;;
  *) ok "usa a variavel que o compose realmente define" ;;
esac
case "$codigo_manutencao" in
  *'${DOMAIN'*) ok "e a variavel usada e DOMAIN" ;;
  *) nao "usa DOMAIN" 'leitura de ${DOMAIN}' "ausente — a rota nasceria sem host" ;;
esac

echo "caso 24 — com o Caddy do kit, o aviso atende onde o Caddy procura"
: > "$diario"; duble_diario
REVERSE_PROXY=caddy PROJECT_DIR="/root/DeskcommCRM" manutencao_sobe >/dev/null 2>&1
linha_caddy="$(cat "$diario")"
case "$linha_caddy" in
  *"--network-alias app"*) ok "assume o apelido 'app' na rede interna" ;;
  *) nao "apelido app" "--network-alias app" "$linha_caddy" ;;
esac

echo "caso 24b — ⛔ o apelido vale TAMBEM com proxy externo (o terceiro arranjo)"
# MEASURED on our VPS: `.env` says `REVERSE_PROXY=traefik` and THERE IS NO TRAEFIK.
# Who serves 80/443 and the HOST's nginx, with `proxy_pass 127.0.0.1:3000`, and
# there lives a `socat ... tcp-connect:app:3000` bridge. Nobody labels it. Without the
# nickname in both branches, the page goes up correctly and no one sees it — that's
# what happened in v1.17.21, 87 seconds of browser error with the correct foot warning.
case "$linha" in
  *"--network-alias app"*) ok "o apelido vem sempre, nao so no ramo do Caddy" ;;
  *) nao "apelido no ramo do proxy externo" "--network-alias app" "$linha" ;;
esac
case "$linha_caddy" in
  *"_internal"*) ok "na rede interna do projeto" ;;
  *) nao "rede interna" "<projeto>_internal" "$linha_caddy" ;;
esac

echo "caso 25 — o aviso desce quando o CRM volta"
: > "$diario"; duble_diario
REGRAS_FALTANDO="" PARADOS="" restaurar_servicos >/dev/null 2>&1
grep -q 'rm -f deskcomm-manutencao' "$diario" && ok "o aviso desceu" \
  || nao "aviso desce" "rm -f deskcomm-manutencao" "$(tr '\n' ';' < "$diario")"

echo "caso 26 — ⛔ CONTROLE: com regra faltando, o aviso FICA de pe"
# The CRM does not return to the air with a missing isolation rule. In this case, the page is
# the ONLY thing that explains to anyone who tries to open it why the system is not responding.
: > "$diario"; duble_diario
REGRAS_FALTANDO="crm_leads_select|crm_leads" PARADOS="" restaurar_servicos >/dev/null 2>&1
grep -q 'rm -f deskcomm-manutencao' "$diario" \
  && nao "o aviso fica" "sem 'rm -f deskcomm-manutencao'" "$(tr '\n' ';' < "$diario")" \
  || ok "o aviso fica de pe explicando por que o CRM nao voltou"

echo "caso 27 — o aviso desce ANTES de o CRM subir, nunca depois"
# With Caddy, the two compete for the nickname `app`: Docker rotates, and half
# of the people would see "estamos atualizando" with the CRM already on the air.
COMUM="$(cat "$RAIZ/hostgator-setup-kit/_common.sh")"
p_desce="$(printf '%s' "$COMUM" | grep -n "manutencao_desce" | head -1 | cut -d: -f1)"
p_up="$(printf '%s' "$COMUM" | grep -n "dc up -d app worker scheduler" | head -1 | cut -d: -f1)"
if [ -n "$p_desce" ] && [ -n "$p_up" ] && [ "$p_desce" -lt "$p_up" ]; then
  ok "desce antes do 'up -d app'"
else
  nao "ordem da descida" "manutencao_desce antes de 'dc up -d app'" "desce=$p_desce up=$p_up"
fi

echo "caso 28 — o aviso sobe ANTES de o CRM parar"
# Between stopping and announcing, anyone with the screen open
# would see exactly the browser error that this wave exists to remove.
UP="$(cat "$RAIZ/hostgator-setup-kit/update.sh")"
q_sobe="$(printf '%s' "$UP" | grep -n "manutencao_sobe" | head -1 | cut -d: -f1)"
q_para="$(printf '%s' "$UP" | grep -n "pausar_o_que_fala_com_o_banco" | head -1 | cut -d: -f1)"
if [ -n "$q_sobe" ] && [ -n "$q_para" ] && [ "$q_sobe" -lt "$q_para" ]; then
  ok "sobe antes da pausa"
else
  nao "ordem da subida" "manutencao_sobe antes de pausar" "sobe=$q_sobe para=$q_para"
fi

echo "caso 29 — a pagina responde 503, e nao 200"
# A monitoring robot that receives 200 does not notify anyone, and a search
# engine would index "estamos atualizando" as if it were the CRM home screen.
case "$(cat "$KIT_DIR/maintenance/nginx.conf")" in
  *"return 503"*) ok "diz 503 a quem pergunta por maquina" ;;
  *) nao "503" "return 503" "ausente" ;;
esac

echo "caso 30 — ⛔ o aviso desce no PROPRIO update.sh, antes do 'up -d' que traz o CRM"
# MEASURED in the actual update to v1.17.21: hanging the descent just on
# the exit trigger is not enough. The trigger runs after four more steps,
# and the warning routing has priority ABOVE the app's rule — then the CRM
# would go back online and whoever opened it would continue to see
# "estamos atualizando" for minutes. Warning that lies is worse than no warning.
#
# ⚠️ THE `up -d` PROBE IS NOT ANCHORED TO `^dc up -d$`. In `main` this
# line is inside a guard — `if ! dc up -d; then ...
# construir_aqui_e_subir`, which is how a VPS of another architecture recovers
# on its own (issue 1060). A probe attached to the bare line would turn red
# against a CORRECT update.sh, and the red didn't say any maintenance: it said
# empty "up=". Who is in charge is the command, whether he is naked or under
# guard. Since #2724, update.sh's `up -d` lives in `subir_o_parque` (which leaves
# Caddy out when its configuration was rejected), and the probe accepts both names.
q_desce="$(printf '%s' "$UP" | grep -n "^manutencao_desce$" | head -1 | cut -d: -f1)"
q_up="$(printf '%s' "$UP" | grep -nE "^(if ! )?(dc up -d|subir_o_parque)(; then)?$" | head -1 | cut -d: -f1)"
if [ -n "$q_desce" ] && [ -n "$q_up" ] && [ "$q_desce" -lt "$q_up" ]; then
  ok "desce antes do 'dc up -d' do proprio script"
else
  nao "descida no update.sh" "manutencao_desce antes de 'dc up -d'" "desce=$q_desce up=$q_up"
fi

echo "caso 31 — ⛔ a pagina NAO responde pela API do agente"
# MEASURED in the actual installation: the agent reports its own progress in
# `POST /api/v1/system/agent`, via the SAME public address that the browser
# uses. With the pe warning he received the ENTIRE PAGE back — 18 KB of HTML
# in his error log — and was left blind precisely during the window that
# needs to narrate. Tested with real nginx on VPS: browser 503+page, API 503+JSON.
CONF="$(cat "$KIT_DIR/maintenance/nginx.conf")"
case "$CONF" in
  *"location ^~ /api/"*) ok "a API tem rota propria" ;;
  *) nao "rota propria para a API" "location ^~ /api/" "ausente" ;;
esac
# The order of `error_page` is what separates the fix from the defect: in `server`
# it would also apply to the 503 of the API, and the API would receive HTML again.
if printf '%s' "$CONF" | grep -qE "^  location / \{" && printf '%s' "$CONF" | grep -qE "^    error_page 503"; then
  ok "o error_page mora DENTRO do location /, nao no server"
else
  nao "error_page escopado" "error_page 503 indentado dentro de location /" "fora de escopo"
fi

echo "caso 32 — o aviso e RELIDO depois da troca de versao, como o resto do kit"
# This case is not from the original PR: it exists because `main` solved "quem
# roda a atualizacao e a versao nova" by REREADING (`source _common.sh` after
# `git checkout`), and not by `exec`. Under this design, every kit file that
# `update.sh` loads on top needs to be reread at the same point — otherwise
# the paragraph that promises "o conserto vale JA nesta passada" is true for
# `_common.sh` and false for the maintenance warning, which is loaded next to it.
#
# The probe is STATIC (read the text of the script), and this is said on
# purpose: the end-to-end proof of the same mechanism lives in the 11 case of
# update-guard, which mounts two versions of the kit in a fake repository. Here
# it is enough to prove that the warning travels with `_common.sh` at BOTH points.
n_checkout="$(printf '%s' "$UP" | grep -n 'git checkout --quiet "\$TARGET_TAG"' | head -1 | cut -d: -f1)"
n_antes="$(printf '%s' "$UP" | grep -n 'source "\$KIT_DIR/maintenance.sh"' | head -1 | cut -d: -f1)"
n_depois="$(printf '%s' "$UP" | grep -n 'source "\$KIT_DIR/maintenance.sh"' | tail -1 | cut -d: -f1)"
# Positive CONTROL, measured in the SAME command and against the SAME target:
# the `_common.sh` — which the `main` already reread before this wave — must
# appear twice. If only one appears, it was the probe that broke, not the warning.
n_common="$(printf '%s' "$UP" | grep -c 'source "\$KIT_DIR/_common.sh"')"
if [ "$n_common" -ge 2 ]; then
  ok "CONTROLE: o _common.sh e carregado nos dois pontos (achei $n_common)"
else
  nao "controle do _common.sh" "2 ocorrencias de source _common.sh" "$n_common — a sonda esta cega"
fi
if [ -n "$n_checkout" ] && [ -n "$n_antes" ] && [ -n "$n_depois" ] \
   && [ "$n_antes" -lt "$n_checkout" ] && [ "$n_depois" -gt "$n_checkout" ]; then
  ok "o aviso e carregado antes E relido depois da troca de versao"
else
  nao "releitura do aviso" "source maintenance.sh dos dois lados do git checkout" \
      "antes=$n_antes checkout=$n_checkout depois=$n_depois"
fi

if [ "$falhas" -eq 0 ]; then
  echo "TUDO VERDE"
  exit 0
else
  echo "$falhas caso(s) vermelho(s)"
  exit 1
fi
