#!/usr/bin/env bash
# diagnostico.sh — "esta instalação foi afetada pelo worker que nunca era atualizado?"
#
# ABSOLUTE READ-ONLY. It doesn't write files, it doesn't pull images, it doesn't upload or
# restart anything, it doesn't touch the .env. Just read the status and explain. It's safe
# to run in production, anytime, as often as you want — which is exactly what will happen.
#
# ── Why doesn't it consult /api/v1/health ────────────────────────────────
# It would be the obvious way, and it is the wrong one: until the
# version that fixes this, health read
# `process.env.npm_package_version`, which is `undefined` under `CMD ["node",
# "server.js"]`. EVERY facility — affected or not — responds `0.1.0`. A detector
# that asked it would give the same answer in both cases, which is the same as not
# asking. Measured in production: `version: "0.1.0"` in a proven affected facility.
#
# ── Because it is SELF-CONTAINED (does not source _common.sh) ────────────────────
# Two reasons, and they are both the same problem: it runs on OLD machines. The
# `_common.sh` on the disk of a legacy installation is the one from two months
# ago, and relying on it would be diagnosing the past with the tool of the past.
# And it needs to be able to be downloaded separately, without cloning anything:
#
#   curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/diagnostico.sh | bash
#
# ── What can he assume exists ──────────────────── ────────────────────
# Measured on a real VPS: bash 5.1, docker, docker compose, curl,
# sed/awk/grep. DOES NOT assume `jq` or `node` (node does not exist outside of containers).
set -uo pipefail   # without `-e`: a command that fails is GIVEN, not a reason to abort

COMPOSE_FILE="docker-compose.prod.yml"

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  R=$'\033[31m'; G=$'\033[32m'; Y=$'\033[33m'; B=$'\033[1m'; D=$'\033[2m'; Z=$'\033[0m'
else
  R=''; G=''; Y=''; B=''; D=''; Z=''
fi

titulo() { printf '\n%s%s%s\n' "$B" "$*" "$Z"; }
item()   { printf '  %s\n' "$*"; }

# ── 0. Find the installation ────────────────────────── ──────────────────────────
# install.sh clones to ./deskcommcrm by default, but the operator could
# have put it anywhere. We search in cwd, in the standard path, and finally
# we scan — in limited depth, so as not to wander through the entire disk.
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

# ── 1. Collect the signals ────────────────────────── ───────────────────────────
# Each was measured in an actual affected facility before it became the rule.

# (a) Does .env know new images? Legacy installation does
#     not have these keys — they came into existence with the fix.
ENV_TEM_WORKER=nao
[ -f .env ] && grep -qE '^WORKER_IMAGE=' .env 2>/dev/null && ENV_TEM_WORKER=sim

# (b) Which image each service is using NOW. `compose ps
#     --format` works in the versions that the kit installs; if it
#     fails, we fall into the container's `docker inspect` by project name.
PROJ_NOME="$(basename "$PROJETO" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
PROJ_NOME="${PROJ_NOME#"${PROJ_NOME%%[!_-]*}"}"

imagem_do_servico() {  # imagem_do_servico <service>
  local svc="$1" img
  img="$(docker compose -f "$COMPOSE_FILE" ps --format '{{.Service}}|{{.Image}}' 2>/dev/null \
        | awk -F'|' -v s="$svc" '$1==s{print $2; exit}')"
  [ -z "$img" ] && img="$(docker inspect "${PROJ_NOME}-${svc}-1" --format '{{.Config.Image}}' 2>/dev/null)"
  printf '%s' "$img"
}

IMG_WORKER="$(imagem_do_servico worker)"
IMG_APP="$(imagem_do_servico app)"

# (c) Did the worker image come from OUR IC, or was it built on this machine?
#
#     The signal is `org.opencontainers.image.revision`, and
#     its choice is not arbitrary: it is the ONLY label that only
#     the CI produces. Measured on the two images side by side —
#
#       published by CI: created, description,
#                           licenses, revision, source, title, url,
#       version built here: licenses, source, title
#
#     `source`, `licenses` and `title` come from the Dockerfile's `LABEL`,
#     so a local image loads them too; `revision` (and `version`) come from
#     docker/metadata-action, which only runs on CI.
#
#     The first version of this detector decided on the NAME of the image
#     ("tem host, logo veio de registro") and only consulted the labels when
#     the name did not have a host. A sabotage brought this down in a command:
#     I built it locally, tagged it as
#     `<namespace>/deskcomm-worker:falsificado`, and the diagnosis showed "NÃO afetada" in
#     an affected installation. Worse: the comment next to the code stated that the labels
#     would catch this case — the prose described a protection that the code did not implement.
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
  # ATTENTION when using `docker image inspect`, and not `docker inspect
  # <contêiner>`: the `.Created` of the CONTAINER is the time in which it
  # was recreated, and a `up -d` recreates them all together — in production
  # the two hit in the same second while the IMAGES were 13 days away.
  # Asking the container would give a false negative precisely in the real case.
  CRIADA_WORKER="$(docker image inspect "$IMG_WORKER" --format '{{.Created}}' 2>/dev/null | cut -c1-10)"
fi
[ -n "$IMG_APP" ] && CRIADA_APP="$(docker image inspect "$IMG_APP" --format '{{.Created}}' 2>/dev/null | cut -c1-10)"

# The decision is up to `revision`, alone. The name of the image comes later,
# only in the explanation — it is suggestive and falsifiable, the label is not.
WORKER_DO_CI=nao
[ -n "$LABEL_REVISION" ] && WORKER_DO_CI=sim

# Two flavors of "construída aqui", with different consequences for the
#   text: legacy → no label at all: old Dockerfile.worker, before the
#   local build fix → has `source` but not `revision`: Current Dockerfile,
#                 compiled on this machine (docker-compose.build.yml). It may be deliberate.
SABOR_LOCAL=legado
[ -n "$LABEL_SOURCE" ] && SABOR_LOCAL=build_local

# ── 2. O veredito ────────────────────────────────────────────────────────────
# Affected = worker did NOT come from a registry. The other signs come
# in as corroboration and as an explanation, not as a criterion — one of
# them alone may vary by installation, the origin of the image does not.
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
  # It is not the incident of the frozen worker — that's why the exit continues
  # 0 —, but it is a state that the doctrine prohibits (invariant 3: client
  # installation does not point to mobile tag) and that U6-c measured to actually
  # happen: the first execution of update.sh on a legacy installation brings the
  # published worker and leaves it following `stable`. In the next release this
  # channel moves, and a `up -d` would take the worker alone to the new version
  # while the app stays on the old one. A light gray warning was not enough for that.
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
  # `date -d` is GNU; on an Ubuntu VPS there is. If it doesn't exist, the text
  # above has already given both dates — the calculation is comfort, not data.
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
