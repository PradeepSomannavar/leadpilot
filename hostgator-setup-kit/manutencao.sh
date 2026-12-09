#!/usr/bin/env bash
# The notice that takes over the door while the CRM is stopped to work on the database.
#
# ## Why a separate container, and not a "modo manutencao" within the app
#
# Because the app is precisely those who need to STOP. Measured in the
# actual installation: with it standing up, 60 crashes when applying the
# baseline; with it stopped and three more pieces from Supabase, zero. A mode
# within it would require keeping it in the air, which is the opposite of repair.
#
# And there is no `middleware.ts` in the project (measured in
# 2026-09-12). Creating one for this would put a piece in the way of
# EVERY product request to resolve a window of a few minutes per update.
#
# ## The TWO accommodations, and why the path is different in each one
#
# The kit serves two proxy arrangements, and they don't look alike:
#
#   traefik → the hosting proxy READS container LABELS. The warning starts
#              with the same routing rules as the app and higher priority, and the
#              proxy starts delivering the warning without anyone editing anything.
#
#   caddy → the proxy is OUR, and its rule lives in a file
#              within the container (`reverse_proxy app:3000` in Caddyfile).
#              Editing this file in the middle of an update is changing
#              configurations that the owner may have customized. The way
#              here is another: the notice enters the internal network with the
#              NAME `app` while the CRM is stopped, and responds to 3000.
#              Caddy looks in the same place as always and finds someone to answer.
#
# ⚠️ The nickname is the reason why `manutencao_desce` comes BEFORE `dc up -d
# app`, and not after. With both of them standing at the same time, Docker
# rotates between them: half of the people would watch "estamos atualizando" with
# the CRM already on air. The window that opens next lasts `docker rm` — and, in it,
# what appears is the same 502 that appeared all the time before this page existed.
#
# ## What was MEASURED in the compose, against what the plan said
#
# The plan of this wave wrote `${APP_DOMAIN}` and `tls=true`. The two are
# wrong and both would break the installation:
#
#   - the domain variable is `DOMAIN` (docker-compose.traefik.yml). `APP_DOMAIN`
#     it doesn't exist anywhere in the kit, and under `set -u` the
#     update would die on the line — with the CRM already stopped;
#   - `tls=true` without `certresolver` makes Traefik serve the internal certificate
#     from him. Anyone who opened the CRM during the update would see a warning
#     about an insecure site, which is worse than the connection error they already
# saw. ## THE THIRD ARRANGEMENT — measured on our VPS, after the page DOES NOT appear
#
# The first version of this covered two arrangements and failed on the only
# one we have. The update to v1.17.21 ran, the page went up, the labels were
# correct, the network was correct — and whoever opened the CRM saw the
# browser error in the same way, for 87 seconds. Measured with 3 probe in 3 seconds.
#
# The reason: THERE IS NO TRAEFIK on this VPS. `.env` says
# `REVERSE_PROXY=traefik`, but whoever serves 80/443 is nginx FROM THE HOST
# (/etc/nginx/sites-enabled/thoth-crm.conf), with `proxy_pass 127.0.0.1:3000`; and
# whoever answers there is a `socat tcp-listen:3000,fork tcp-connect:app:3000` bridge.
# Nobody reads the container label. The .env's `REVERSE_PROXY` describes which compose
# to go with, NOT who routes it from outside — and I treated the two as the same thing.
#
# The fix is the nickname, and it serves the THREE arrangements: whoever routes by label
# ignores the nickname; Whoever searches by NAME (the kit Caddy, the socat bridge, any
# proxy_pass for a container name) finds the warning where they were already looking. And
# socat's `fork` resolves the name EVERY CONNECTION, so the change is worth it instantly.
#
set -euo pipefail

NOME_DA_MANUTENCAO="deskcomm-manutencao"

manutencao_sobe() {
  local html="$KIT_DIR/maintenance"
  [ -d "$html" ] || return 0
  docker rm -f "$NOME_DA_MANUTENCAO" >/dev/null 2>&1 || true

  # ⚠️ THE NAME `app` ALWAYS COMES, in any arrangement — and it was a
  # medication in the real VPS that taught this. See "O TERCEIRO ARRANJO", in the header.
  local args=(
    -d --name "$NOME_DA_MANUTENCAO"
    --network-alias app
    -v "$html/index.html:/usr/share/nginx/html/index.html:ro"
    -v "$html/nginx.conf:/etc/nginx/conf.d/default.conf:ro"
  )

  if [ "${REVERSE_PROXY:-caddy}" = "traefik" ]; then
    local rede="${TRAEFIK_NETWORK:-traefik}"
    local ep="${TRAEFIK_ENTRYPOINT:-websecure}"
    local ep_http="${TRAEFIK_ENTRYPOINT_HTTP:-web}"
    local cr="${TRAEFIK_CERTRESOLVER:-letsencrypt}"
    local dom="${DOMAIN:-}"
    # Without domain there is no possible route. Keeping quiet here is better than climbing
    # a container that will never be reached and that someone will have to clean their hands.
    [ -n "$dom" ] || return 0
    args+=(
      --network "$rede"
      --label "traefik.enable=true"
      --label "traefik.docker.network=$rede"
      # Priority 500: above any rule `Host(...)` (Traefik's default
      # priority is the SIZE of the rule) and below the 1000 of the WAHA
      # global webhook blocking, which continues to be blocked during the update.
      --label "traefik.http.routers.deskcomm-manutencao.rule=Host(\`$dom\`)"
      --label "traefik.http.routers.deskcomm-manutencao.entrypoints=$ep"
      --label "traefik.http.routers.deskcomm-manutencao.tls.certresolver=$cr"
      --label "traefik.http.routers.deskcomm-manutencao.priority=500"
      --label "traefik.http.routers.deskcomm-manutencao.service=deskcomm-manutencao"
      # The http→https redirect lives in the APP labels, and the app is stopped
      # — Traefik only sees the running container, so that rule disappears with
      # it. That's why the warning listens on both ports instead of redirecting.
      --label "traefik.http.routers.deskcomm-manutencao-http.rule=Host(\`$dom\`)"
      --label "traefik.http.routers.deskcomm-manutencao-http.entrypoints=$ep_http"
      --label "traefik.http.routers.deskcomm-manutencao-http.priority=500"
      --label "traefik.http.routers.deskcomm-manutencao-http.service=deskcomm-manutencao"
      --label "traefik.http.services.deskcomm-manutencao.loadbalancer.server.port=3000"
    )
  else
    args+=(--network "$(nome_do_projeto_atual)_internal")
  fi

  docker run "${args[@]}" nginx:alpine >/dev/null 2>&1 || true
}

manutencao_desce() {
  docker rm -f "$NOME_DA_MANUTENCAO" >/dev/null 2>&1 || true
}
