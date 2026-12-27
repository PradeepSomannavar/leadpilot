# Runbook — Deploy in production (VPS)

The normal deployment path **does not build anything on the VPS**: CI publishes the image to
GHCR and VPS just pull. Building locally is an emergency exception, and has a cost —
It is documented at the end.

For LeadPilot deployments, follow [Manual Docker updates](manual-docker-updates.md). The
in-app version screen no longer starts an update or rollback.

---

## 1. O comando

```bash
cd /var/www/crm
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d app
```

### Both `-f` are mandatory. Always.

This is the prank that already took the entire site down in production (2026-08-05).

The VPS (Hostinger) comes with its own **Traefik** occupying ports 80/443.
`docker-compose.traefik.yml` is the ONLY place that:

- places the routing labels in the container `app`
  (`traefik.http.routers.deskcomm.rule=Host(...)`);
- associates the container with the network that Traefik sees (`TRAEFIK_DOCKER_NETWORK`);
- turns off `caddy` from compose base per profile (otherwise two processes fight
through the same port).

Running with just `-f docker-compose.prod.yml` recreates the container **without labels
none**. Traefik stops seeing it and the entire domain starts responding
`404 page not found` — it's not a Next error, it's Traefik's generic 404. The app
it is in the air, healthy, and unreachable.

**Behind the Coolify proxy, the same defect has another face:** on `https` the domain
responds **`503`** with the body `no available server` (it's the "catchall" route of
Coolify), and `http`, `404`. Measured on 10/07/2026
([`evidence/2026-10-07-coolify-usage/`](../../evidence/2026-10-07-coolify-usage/README.md),
`21b-coolify-503-catchall.txt` brings the codes, `47-g3-remocao.txt` the body); whoever looks only for `404` concludes that the routing
it is good.

---

## 2. Post-deploy verification (don't skip)

`healthy` on `docker ps` **does not prove that the site is accessible** — healthcheck
It is an internal TCP probe and passes even with broken routing. Check the
duas coisas:

```bash
# 1) as labels do Traefik existem?
#    O nome do contêiner é <pasta-do-projeto>-app-1, então pergunte ao compose
#    em vez de chutar. Aqui um -f só basta: o `ps -q` resolve pelo nome do
#    projeto + serviço, não pelo conteúdo do arquivo (medido: com um -f ou com
#    os dois, devolve o MESMO contêiner). Quem precisa dos dois é o `up -d`.
docker inspect "$(docker compose -f docker-compose.prod.yml ps -q app)" \
  --format '{{.Config.Labels}}' | grep -o 'traefik.enable:[^ ]*'
# esperado: traefik.enable:true   (vazio = roteamento quebrado)

# 2) o domínio responde?
curl -s -o /dev/null -w "%{http_code}\n" https://<DOMAIN>/
# esperado: 200 (a página inicial pública; 307 para quem já tem sessão)
# 404      = labels perdidas, refaça o deploy com os dois -f
#            (atrás do Coolify: 503 "no available server"; lá são TRÊS -f, ver docs/saas/coolify.md)
curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/app
# esperado: 307 (para /login) — o sinal de que quem responde é o app, e não
#           outra coisa no domínio que também daria 200 em /
```

---

## 3. Complete flow (from code to production)

```
commit → push → PR → merge na main → CI publica imagem → VPS puxa
```

1. **Commit + push** to a feature branch. Work that remains only on the disk
VPS does not exist: the CI does not see it, it disappears if the VPS is rebuilt, and it is invisible
for anyone else.
2. **PR and merges at `main`.** `publish-image.yml` triggers a push at `main` (or
tag `v*`) and publishes **four** images — `deskcommcrm`, `deskcomm-worker`,
`deskcomm-scheduler` and `deskcomm-voice-agent` — always in the same version. The heavy build runs on
GitHub runners, never on the user's VPS.
3. **Deploy on VPS.** In a real installation this is `bash hostgator-setup-kit/update.sh`,
not a `up -d` in hand: he pulls the published tag, re-applies the `baseline.sql`,
make a backup beforehand and save the four images to `.env`.

For a fresh installation on Oracle Ampere A1/Ubuntu (`linux/arm64`), follow
[`oracle-arm64.md`](oracle-arm64.md). The workflow publishes the indexes AMD64/ARM64;
on a VPS ARM64 `install.sh` and `update.sh` check the release platform
numeric and the effective WAHA **before** persistent effects (at AMD64 the path
follow as before). Single-server mode also
checks each image from Supabase's pinned ref. Push to branch or update
from GitHub **does not update the VPS automatically**: the update is explicit.

### First upgrade of an installation with old kit (ARM64)

An old `update.sh` can sync Supabase and write cron **before**
download the new kit. For the first transition, make the probe read-only
from a separate clone of the **same origin/fork** and the **same version
numeric** that will be installed. Replace `vX.Y.Z` with the published release and
`/var/www/crm` for the actual installation folder; do not use `stable` or `latest`:

```bash
CHECK_DIR="$(mktemp -d)"
git clone --depth 1 --branch vX.Y.Z https://github.com/melgarafael/DeskcommCRM.git "$CHECK_DIR"
bash "$CHECK_DIR/hostgator-setup-kit/preflight-upgrade.sh" \
  --installation /var/www/crm --to vX.Y.Z
cd /var/www/crm
bash hostgator-setup-kit/update.sh --to vX.Y.Z
```

If the probe fails, **do not run** the old updater. She checks the four images
of CRM and the effective `WAHA_IMAGE` for the VPS architecture without changing `.env`,
volumes, containers or database. An incompatible custom/Plus WAHA needs
of an appropriate image chosen by the operator; the kit does not replace it. After
of the first transition, the new `update.sh` does this pre-flight before backup,
checkout and Supabase update (the agent's cron and the agent's registration mode
GoTrue follow before the version decision, as always). The updater backup is still necessary;
a green probe does not equate to a backup nor does it guarantee automatic rollback of the database.

> **`latest` is not the latest release.** It is published from the default branch, so
> follows the **top of `main`** — code not yet released. Anyone who wants the latest release uses
> `stable`; Whoever operates a client uses the version number. See
> [`../doctrine/packaging.md`](../doctrine/packaging.md).

---

## 4. Exception: image built on VPS

Only when it is necessary to validate something in production **before** the official image
exist (e.g. CI still running and a bug blocking the user).

```bash
APP_IMAGE=deskcomm-app:local docker compose \
  -f docker-compose.prod.yml -f docker-compose.build.yml --env-file .env build app

APP_IMAGE=deskcomm-app:local APP_PULL_POLICY=never docker compose \
  -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d app
```

`docker-compose.build.yml` also covers `worker` and `scheduler` — switch
`app` for the service you need to build. They have `build:` on their own
production compose (it is the escape that makes the installation survive a registry
out of the air), but it is the override that brings the `pull_policy: never`; without him the
`up -d` volta a buscar a imagem publicada.

**This is debt, not a parallel path.** The image exists only on the disk of that
VPS: is not in the registry, is not in git, and any `docker compose up -d`
without `APP_PULL_POLICY=never` replaces it with the GHCR one — silently, without error
none, reversing what you just climbed.

Requisitos: >= 4 GB RAM **or** swap (measured: ~4min on a 3.8 GB VPS with 4 GB
swap) — and this is the requirement **of this exception path**, not of the operation
normal. The operating rule is different, and has not changed. It has three installments, and **two
are measured and one is inherited** — the distinction matters because the inherited one is the one that
is often cited as if it were our own:

| installment | status | how to check |
| ------------------------------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------- |
| 7 containers | **measured** | `docker compose -f docker-compose.prod.yml config --services \| wc -l` |
| `mem_limit` somando 2560m (app 768 + worker 512 + waha 1280) | **medido**                                               | `grep -n 'mem_limit' docker-compose.prod.yml`                          |
| ~150 MB per number of WhatsApp | **inherited from upstream WAHA**, never measured in this project | `docker stats --no-stream` on your VPS |

The third number comes from `docs/research/reference-synthesis.md` (course summary
WAHA, 2026-05), not from our measurement — and circulates in seven documents that
quote each other. A point measurement in project production (2026-08-14, **one**
paired session, VPS shared with other stacks) gave **304.5 MiB in the container
`waha` integer**, against `mem_limit` of 1280 MiB. A point does not decompose baseline
and session: for this two paired numbers would be necessary, and it is not a rehearsal that
be carried out in a live installation.

**None of this affects the recommended tier.** The ruler that supports the 4 GB is the sum of
stack in operation, not the isolated WAHA — and the slack exists precisely because the
portion per session is not precisely known.

When finished, close the cycle — merge into `main` and return the VPS to the official image.

---

## 5. Behind NAT — Cloudflare Tunnel

When the VPS is behind NAT (or CGNAT, or on a network that prohibits entry), **nothing
publishes 80/443** and Caddy never obtains Let's Encrypt certificate. The output is Cloudflare
Tunnel: the container `cloudflared` opens an outgoing connection to the edge of Cloudflare, and
it is the one that serves the domain. No gateway is required.

The command overrides the tunnel (Caddy is turned off per profile):

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.cloudflared.yml --env-file .env up -d
```

The kit does this on its own when `.env` says `REVERSE_PROXY=cloudflared` — even in the
`update.sh`. The tunnel configuration **does not live in the repo**: it is managed in the dashboard
(Zero Trust > Networks > Tunnels). `.env` only stores the token:

```env
REVERSE_PROXY=cloudflared
CLOUDFLARE_TUNNEL_TOKEN=<token do túnel>
```

Steps on the dashboard:

1. create the tunnel and copy the token to `CLOUDFLARE_TUNNEL_TOKEN`;
2. in **Public Hostnames**, point the domain to the service `http://app:3000` (name
`app`, **not** `https` and **not** the host IP — TLS ends at Cloudflare);
3. point `DOMAIN`, `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_ADMIN_URL` to the same
hostname (`https://…`) and list it in the Supabase Auth redirects;
4. (optional) block `/api/v1/webhooks/waha` also in WAF (`Security > WAF > Custom
rules`). In this mode the 403 that the Caddy gave does not exist; who refuses what comes over the edge
it's the app itself — see `docs/threat-model.md` §1.1.

Notas:

- **Single-server (Supabase self-hosted) is not supported.** Installer refuses
`REVERSE_PROXY=cloudflared` in this mode: the APIs of Supabase depend on the Caddy.
- The Cloudflare edge cuts off HTTP above ~100s (504/524). The WAHA webhook is internal and
does not go through the tunnel.
- Check: `docker compose -f docker-compose.prod.yml -f docker-compose.cloudflared.yml
--env-file .env config --services` must list `cloudflared` and **not** list `caddy`.

## Recall an attempt via the screen

The power button is only offered after a failure when the running agent
announces support and confirms a recent official installation. He registers an order
restricted, not a browser command. The intention arrives at the next heartbeat and
makes the kit reapply the version derived from the attempt, even when the tag is already
on disk, with backup and conferences preserved.

Version confirmation is not equivalent to a verified voice call. THE
voice healthcheck measures only the internal AudioSocket listener. Old container
Without this definition, you need to receive the new published image via the normal path
update; he doesn't gain health by just changing the monitor. Who already uses voice
preserves profile `telefonia`; voiceless installations do not activate it to satisfy the
confirmation. Absence, divergence or personalization maintain the explanation and ask for
conference, without promising an execution that the host will refuse.

The flow and limits of proof are in
[`forca-atualizacao-host.md`](../testing/force-update-host.md).
