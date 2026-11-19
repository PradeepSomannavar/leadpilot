#!/usr/bin/env bash
# diagnostico.sh — "esta instalação foi afetada pelo worker que nunca era atualizado?"
#
# READ-ONLY ABSOLUTO. Não escreve arquivo, não puxa imagem, não sobe nem reinicia
# nada, não toca no .env. Só lê o estado e explica. É seguro rodar em produção,
# a qualquer hora, quantas vezes quiser — que é exatamente o que vai acontecer.
#
# ── Por que ele NÃO consulta o /api/v1/health ────────────────────────────────
# Seria o caminho óbvio, e é o errado: até a versão que conserta isto, o health
# lia `process.env.npm_package_version`, que é `undefined` sob `CMD ["node",
# "server.js"]`. TODA instalação — afetada ou não — responde `0.1.0`. Um detector
# que perguntasse a ele daria a mesma resposta para os dois casos, que é o mesmo
# que não perguntar. Medido em produção: `version: "0.1.0"` numa instalação
# comprovadamente afetada.
#
# ── Por que ele é AUTOCONTIDO (não sourceia o _common.sh) ────────────────────
# Duas razões, e as duas são o mesmo problema: ele roda em máquinas ANTIGAS. O
# `_common.sh` do disco de uma instalação legada é o de dois meses atrás, e
# depender dele seria diagnosticar o passado com a ferramenta do passado. E
# precisa poder ser baixado avulso, sem clonar nada:
#
#   curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/diagnostico.sh | bash
#
# ── O que ele pode assumir que existe ────────────────────────────────────────
# Medido numa VPS real: bash 5.1, docker, docker compose, curl, sed/awk/grep.
# NÃO assume `jq` nem `node` (node não existe fora dos contêineres).
set -uo pipefail   # sem `-e`: um comando que falha é DADO, não motivo de abortar

COMPOSE_FILE="docker-compose.prod.yml"

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  R=$'\033[31m'; G=$'\033[32m'; Y=$'\033[33m'; B=$'\033[1m'; D=$'\033[2m'; Z=$'\033[0m'
else
  R=''; G=''; Y=''; B=''; D=''; Z=''
fi

titulo() { printf '\n%s%s%s\n' "$B" "$*" "$Z"; }
item()   { printf '  %s\n' "$*"; }

# ── 0. Achar a instalação ────────────────────────────────────────────────────
# O install.sh clona em ./deskcommcrm por padrão, mas o operador pode ter posto
# em qualquer lugar. Procuramos no cwd, no caminho padrão, e por último varremos
# — em profundidade limitada, para não passear pelo disco inteiro.
achar_projeto() {
  local c
  for c in . ./deskcommcrm /root/DeskcommCRM /root/deskcommcrm /opt/deskcommcrm /var/www/crm; do
    [ -f "$c/$COMPOSE_FILE" ] && { (cd "$c" && pwd); return 0; }
  done
  c="$(find /root /opt /home /var/www -maxdepth 4 -name "$COMPOSE_FILE" 2>/dev/null | head -1)"
  [ -n "$c" ] && { dirname "$c"; return 0; }
  return 1
}

PROJETO="$(achar_projeto)" || {
  printf '%s✖ No CRM installation was found on this machine.%s\n' "$R" "$Z"
  printf '  Run this script from the project directory (the one containing %s).\n' "$COMPOSE_FILE"
  exit 2
}
cd "$PROJETO" || exit 2

printf '%s══ CRM diagnostics ══%s\n' "$B" "$Z"
item "${D}directory: $PROJETO${Z}"
item "${D}date:      $(date -u '+%Y-%m-%d %H:%M UTC')${Z}"

if ! docker info >/dev/null 2>&1; then
  printf '\n%s✖ Docker did not respond.%s This check cannot run without it.\n' "$R" "$Z"
  printf '  Try: sudo systemctl start docker\n'
  exit 2
fi

# ── 1. Coletar os sinais ─────────────────────────────────────────────────────
# Cada um foi medido numa instalação afetada de verdade antes de virar regra.

# (a) O .env conhece as imagens novas? Instalação legada não tem essas chaves —
#     elas passaram a existir junto com a correção.
ENV_TEM_WORKER=nao
[ -f .env ] && grep -qE '^WORKER_IMAGE=' .env 2>/dev/null && ENV_TEM_WORKER=sim

# (b) Qual imagem cada serviço está usando AGORA.
#     `compose ps --format` funciona nas versões que o kit instala; se falhar,
#     caímos no `docker inspect` do contêiner pelo nome do projeto.
PROJ_NOME="$(basename "$PROJETO" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
PROJ_NOME="${PROJ_NOME#"${PROJ_NOME%%[!_-]*}"}"

imagem_do_servico() {  # imagem_do_servico <serviço>
  local svc="$1" img
  img="$(docker compose -f "$COMPOSE_FILE" ps --format '{{.Service}}|{{.Image}}' 2>/dev/null \
        | awk -F'|' -v s="$svc" '$1==s{print $2; exit}')"
  [ -z "$img" ] && img="$(docker inspect "${PROJ_NOME}-${svc}-1" --format '{{.Config.Image}}' 2>/dev/null)"
  printf '%s' "$img"
}

IMG_WORKER="$(imagem_do_servico worker)"
IMG_APP="$(imagem_do_servico app)"

# (c) A imagem do worker veio do NOSSO CI, ou foi construída nesta máquina?
#
#     O sinal é `org.opencontainers.image.revision`, e a escolha dele não é
#     arbitrária: ele é o ÚNICO label que só o CI produz. Medido nas duas
#     imagens lado a lado —
#
#       publicada pelo CI : created, description, licenses, revision, source,
#                           title, url, version
#       construída aqui   : licenses, source, title
#
#     `source`, `licenses` e `title` vêm do `LABEL` do Dockerfile, então uma
#     imagem local os carrega também; `revision` (e `version`) vêm do
#     docker/metadata-action, que só roda no CI.
#
#     A primeira versão deste detector decidia pelo NOME da imagem ("tem host,
#     logo veio de registro") e só consultava os labels quando o nome não tinha
#     host. Uma sabotagem derrubou isso em um comando: construí local, taguei
#     como `<namespace>/deskcomm-worker:falsificado`, e o diagnóstico
#     deu "NÃO afetada" numa instalação afetada. Pior: o comentário ao lado do
#     código afirmava que os labels pegariam esse caso — a prosa descrevia uma
#     proteção que o código não implementava.
LABEL_SOURCE=""
LABEL_REVISION=""
CRIADA_WORKER=""
CRIADA_APP=""
if [ -n "$IMG_WORKER" ]; then
  LABEL_SOURCE="$(docker image inspect "$IMG_WORKER" \
                  --format '{{index .Config.Labels "org.opencontainers.image.source"}}' 2>/dev/null)"
  [ "$LABEL_SOURCE" = "<no value>" ] && LABEL_SOURCE=""
  LABEL_REVISION="$(docker image inspect "$IMG_WORKER" \
                    --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' 2>/dev/null)"
  [ "$LABEL_REVISION" = "<no value>" ] && LABEL_REVISION=""
  # ATENÇÃO ao usar `docker image inspect`, e não `docker inspect <contêiner>`:
  # o `.Created` do CONTÊINER é a hora em que ele foi recriado, e um `up -d`
  # recria todos juntos — na produção os dois batiam no mesmo segundo enquanto
  # as IMAGENS estavam a 13 dias de distância. Perguntar ao contêiner daria
  # falso negativo justamente no caso real.
  CRIADA_WORKER="$(docker image inspect "$IMG_WORKER" --format '{{.Created}}' 2>/dev/null | cut -c1-10)"
fi
[ -n "$IMG_APP" ] && CRIADA_APP="$(docker image inspect "$IMG_APP" --format '{{.Created}}' 2>/dev/null | cut -c1-10)"

# A decisão é do `revision`, sozinho. O nome da imagem entra depois, só na
# explicação — ele é sugestivo e falsificável, o label não.
WORKER_DO_CI=nao
[ -n "$LABEL_REVISION" ] && WORKER_DO_CI=sim

# Dois sabores de "construída aqui", com consequências diferentes para o texto:
#   legado      → sem label nenhum: Dockerfile.worker antigo, anterior à correção
#   build local → tem `source` mas não `revision`: Dockerfile atual, compilado
#                 nesta máquina (docker-compose.build.yml). Pode ser deliberado.
SABOR_LOCAL=legado
[ -n "$LABEL_SOURCE" ] && SABOR_LOCAL=build_local

# ── 2. O veredito ────────────────────────────────────────────────────────────
# Afetado = o worker NÃO veio de um registro. Os outros sinais entram como
# corroboração e como explicação, não como critério — um deles sozinho pode
# variar por instalação, a origem da imagem não.
AFETADO=nao
[ "$WORKER_DO_CI" = "nao" ] && AFETADO=sim

titulo "What's running"
item "app     : ${IMG_APP:-(not found)}${CRIADA_APP:+   ${D}image from $CRIADA_APP${Z}}"
item "worker  : ${IMG_WORKER:-(not found)}${CRIADA_WORKER:+   ${D}image from $CRIADA_WORKER${Z}}"

if [ -z "$IMG_WORKER" ]; then
  printf '\n%s⚠ The worker container was not found.%s\n' "$Y" "$Z"
  printf '  Either the stack is stopped or this installation does not have the AI agent.\n'
  printf '  Start it with: docker compose -f %s up -d   Then run this check again.\n' "$COMPOSE_FILE"
  exit 2
fi

if [ "$AFETADO" = "nao" ]; then
  titulo "${G}✓ This installation is NOT affected.${Z}"
  item "The worker runs a published image (${IMG_WORKER})."
  item "It receives each version's fixes, like the rest of the system."
  # Não é o incidente do worker congelado — por isso o exit continua 0 —, mas é
  # um estado que a doutrina proíbe (invariante 3: instalação de cliente não
  # aponta para tag móvel) e que o U6-c mediu acontecer de verdade: a primeira
  # execução do update.sh numa instalação legada traz o worker publicado e o
  # deixa seguindo `stable`. Na release seguinte esse canal se move, e um
  # `up -d` levaria o worker sozinho para a versão nova enquanto o app fica na
  # antiga. Um aviso em cinza-claro era pouco para isso.
  if [ "$ENV_TEM_WORKER" = "nao" ]; then
    tag_do_worker="${IMG_WORKER##*:}"
    case "$tag_do_worker" in
      latest|main|stable)
        printf '\n'
        item "${Y}⚠ But the agent's version is LOOSE.${Z}"
        item "  It's following the channel '${tag_do_worker}', not a fixed version — so it can"
        item "  jump to the next version on its own on a restart, while the rest of the"
        item "  server stays where it is."
        item "  ${B}Run 'bash hostgator-setup-kit/update.sh' once more${Z} to pin everything to the"
        item "  same version. It's quick: there's nothing to download again."
        ;;
      *)
        item "${D}(.env doesn't pin WORKER_IMAGE, but the image isn't on a moving channel)${Z}"
        ;;
    esac
  fi
  exit 0
fi

titulo "${R}✗ This installation IS affected.${Z}"
item "The worker — the process that makes the AI agent serve customers — is running an"
item "image ${B}built inside this server${Z}, not the one published by the project."
printf '\n'
item "${B}How we know:${Z}"
item "  • the image '${IMG_WORKER}' doesn't have the revision mark our CI"
item "    adds to every published image (org.opencontainers.image.revision)"
if [ "$SABOR_LOCAL" = "build_local" ]; then
  item "  • it has the project's other labels, so it was built from"
  item "    the current code — it may have been your choice (local build)"
fi
[ "$ENV_TEM_WORKER" = "nao" ] && item "  • this installation's .env doesn't pin the worker's version"

if [ -n "$CRIADA_WORKER" ] && [ -n "$CRIADA_APP" ] && [ "$CRIADA_WORKER" != "$CRIADA_APP" ]; then
  printf '\n'
  item "${B}How far behind it is:${Z}"
  item "  the app is from ${CRIADA_APP} and the worker is from ${CRIADA_WORKER}."
  # `date -d` é GNU; numa VPS Ubuntu existe. Se não existir, o texto acima já
  # entregou as duas datas — a conta é conforto, não o dado.
  if command -v date >/dev/null 2>&1 && date -d "$CRIADA_APP" +%s >/dev/null 2>&1; then
    DIAS=$(( ( $(date -d "$CRIADA_APP" +%s) - $(date -d "$CRIADA_WORKER" +%s) ) / 86400 ))
    [ "$DIAS" -gt 0 ] && item "  that's ${B}${DIAS} days${Z} of fixes the agent didn't receive."
  fi
fi

cat <<TEXTO

  ${B}What this means${Z}
  The rest of the system updated normally. Only the AI agent stayed on the
  version you first installed. It missed fixes for issues customers can notice:
  duplicate replies, audio and images not reaching the AI, and silent failures
  in sentiment classification.

  No data was lost: conversations, contacts, and the WhatsApp connection are
  intact. The agent simply missed the updates.

  ${B}What to do${Z}
  A normal update fixes this, and ${B}you decide when to run it${Z}:

      cd $PROJETO
      bash hostgator-setup-kit/update.sh

  The updater backs up the database first. See
  docs/runbooks/remediar-worker-congelado.md for the steps, including rollback.

  ${D}This check did not change your installation.${Z}
TEXTO
exit 1
