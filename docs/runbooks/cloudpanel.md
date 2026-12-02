# Runbook — DeskcommCRM on VPS with CloudPanel (Nginx)

> Scenario: VPS with **CloudPanel** already installed, with its Nginx occupying the
> ports 80 and 443. The CRM installer uploads a Caddy to these same ports, then
> the two don't fit — this runbook puts CRM **behind CloudPanel**'s Nginx.
>
> Tested on: Ubuntu 22.04, CloudPanel v2, Docker 27, 8 GB RAM.

---

## Prerequisites

| Item | Detail |
|---|---|
| VPS | Ubuntu 20.04+ with CloudPanel v2 installed |
| Docker | Instalado (`docker compose version` ≥ 2.x) |
| Domain | DNS pointing to the VPS IP (A record, Cloudflare proxy **off**) |
| Supabase | Project created at supabase.com (free tier serves) |
| IA | Chave OpenRouter (gratuita) ou Anthropic/OpenAI |

---

## What changes when there is already a proxy in front

The kit has a mode for exactly this — call it **external proxy**. He is
connected by a line at `.env`:

```dotenv
REVERSE_PROXY=traefik
```

The variable name says `traefik` because it was the first case that appeared
(Hostinger, Coolify, Dokploy), but what it calls has nothing specific:
every `docker compose` in the kit goes through function `dc()`
(`hostgator-setup-kit/_common.sh`), and with this line it stops raising the
Caddy** and publishes the app on a Docker network that the outside proxy reaches. An Nginx
host is an outside proxy like any other.

**Connect the line BEFORE running the installer.** Without it, the installer scans the
ports 80/443, finds Nginx from CloudPanel and **stops there** — and "there" is early:

| Royal order of `install.sh` | |
|---|---|
| §766 | scan ports 80/443 ← **goes here without the line** |
| §1168 | generates the secrets |
| §1188 | escreve o `.env` |
| §1532 | applies the schema to Supabase |
| §1617 | create the first admin |
| §1675 | lift the containers |

In other words: stopping the scan doesn't leave it "almost ready" — it leaves no secret, no
schema and no account to log in. Lifting the containers by hand after that produces a
CRM that opens the login screen and doesn't let anyone in.

---

## Passo 1 — Clonar e preparar o `.env`

```bash
cd /var/www
git clone https://github.com/melgarafael/DeskcommCRM.git DeskcommCRM
cd /var/www/DeskcommCRM
cp .env.hostgator.example .env
nano .env
```

Fill in the required fields:

```dotenv
DOMAIN=cloud.seudominio.com.br
ACME_EMAIL=voce@seudominio.com.br
NEXT_PUBLIC_SUPABASE_URL=https://SEU-PROJETO.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
SUPABASE_DB_URL=postgresql://postgres...
NEXT_PUBLIC_APP_URL=https://cloud.seudominio.com.br
NEXT_PUBLIC_ADMIN_URL=https://cloud.seudominio.com.br
OPENROUTER_API_KEY=sk-or-v1-...
OWNER_EMAIL=voce@seudominio.com.br
OWNER_PASSWORD=senha-forte-aqui
```

And **uncomment these two** (they are already in the example file, commented):

```dotenv
REVERSE_PROXY=traefik
TRAEFIK_NETWORK=deskcommcrm_proxy
```

`deskcommcrm_proxy` is not a free name: it is `<nome do projeto compose>_proxy`, and
the project name is the folder name in lowercase. Cloning to `/var/www/DeskcommCRM`
as above, it is `deskcommcrm` — therefore, `deskcommcrm_proxy`. Did you clone it to another folder?
Rode `basename "$PWD" | tr '[:upper:]' '[:lower:]'` e acrescente `_proxy`.

> **Why the second line is mandatory.** With `REVERSE_PROXY=traefik` the
> installer tries to discover the network alone by searching for a Traefik container. Here
> there is none — he doesn't think so, and stops asking for just this variable. Say the
> name in advance avoids the trip: `deskcommcrm_proxy` is the name that the kit itself
> reserves for this project, and it **creates the network** when it doesn't exist.

---

## Step 2 — Run the installer (until the end, without Ctrl+C)

```bash
cd /var/www/DeskcommCRM
bash hostgator-setup-kit/install.sh --yes
```

With the external proxy line in place, the installer goes all the way: it generates the
segredos, escreve o `.env`, cria a rede `deskcommcrm_proxy`, aplica o schema,
create the first admin and upload the containers — **without** Caddy and **without** touching the
portas 80/443.

Two normal things that can seem alarming:

- **"the A-record doesn't point here yet"** — at `--yes` this is just a warning; the
CloudPanel issues the certificate here, in step 5.
- **the schema takes 3–5 minutes with nothing on the screen** — that's latency with Supabase.
If you want to check that you are walking, open the Supabase dashboard and see the
tables appearing. Don't cancel.

At the end, check that the stack has increased (the `caddy` **should not** appear):

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml \
  --env-file .env ps
```

---

## Step 3 — Give Nginx a fixed address for the app

CloudPanel's Nginx runs on the host, and the host doesn't speak Docker's DNS: it doesn't
can solve `app`. That leaves the container IP — which **changes** every time the
container is recreated, which happens every update. An `proxy_pass` with IP
fixed on vhost brings down the site at the next `update.sh`, without any errors on the screen.

The output is a 4 MB bridge that listens on a stable host address and
forwards it to the container **resolving the name with each connection**:

```bash
docker run -d --name deskcomm-nginx-bridge --restart unless-stopped \
  --network deskcommcrm_proxy -p 127.0.0.1:3000:3000 \
  alpine/socat tcp-listen:3000,fork,reuseaddr tcp-connect:app:3000
```

Confirm that the app responds to the fixed address:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/v1/health
```

`200` (or `503`, if an optional service has not yet been configured) means
that the bridge is standing. `000` means it didn't go up - see
`docker logs deskcomm-nginx-bridge`.

> **Measured** (Docker 28.3.2): with the app container recreated and given an IP
> different (`172.21.0.2` → `172.21.0.4`), the answer by the same
> `127.0.0.1:3000` kept coming, without touching anything. That's why the
> `proxy_pass` below points to the loopback and not a container IP.

The bridge publishes **only at `127.0.0.1`**: anyone outside the VPS cannot reach this
port, and the only inbound path remains Nginx with HTTPS.

---

## Step 4 — Create the website on CloudPanel and issue the SSL

1. Go to `https://SEU-IP:8443`
2. **Sites → Add Site** → Domain: `cloud.seudominio.com.br`
3. **SSL/TLS → Actions → New Let's Encrypt Certificate** → **Create and Install**

Issuing the certificate before changing the vhost is on purpose: validating the
Let's Encrypt uses CloudPanel's default vhost, which is already ready for it.

---

## Step 5 — Point the vhost to the app

In **Sites → cloud.yourdomain.com.br → Vhost**, replace the content with:

```nginx
server {
  listen 80;
  listen [::]:80;
  listen 443 quic;
  listen 443 ssl;
  listen [::]:443 quic;
  listen [::]:443 ssl;
  http2 on;
  http3 off;
  {{ssl_certificate_key}}
  {{ssl_certificate}}
  server_name cloud.seudominio.com.br;
  {{root}}
  {{nginx_access_log}}
  {{nginx_error_log}}
  if ($scheme != "https") {
    rewrite ^ https://$host$request_uri permanent;
  }
  location ~ /.well-known {
    auth_basic off;
    allow all;
  }
  {{settings}}
  include /etc/nginx/global_settings;
  index index.html;

  # O webhook GLOBAL do WAHA não pode ser alcançável da internet.
  #
  # Nesta topologia o WAHA fala com o app pela rede do Docker
  # (WAHA_WEBHOOK_BASE_URL=http://app:3000), então essa rota nunca precisa
  # atender de fora. Aberta, ela deixa qualquer pessoa que saiba o endereço
  # injetar mensagem falsa no CRM, escolher o remetente e fazer o WhatsApp do
  # dono responder para um número arbitrário — queimando o orçamento de IA e
  # arriscando o banimento do número.
  #
  # Os dois proxies que o kit já suporta bloqueiam esta rota: o Caddy com
  # `respond @waha_global 403` (Caddyfile) e o Traefik com o router
  # `deskcomm-waha-block` (docker-compose.traefik.yml). Aqui é o mesmo bloqueio.
  # Quem roda o WAHA em OUTRO servidor usa a rota por tenant,
  # /api/v1/webhooks/waha/<token>, que leva um token imprevisível na URL e
  # continua pública — ela NÃO é afetada por este bloco, que é de rota exata.
  location = /api/v1/webhooks/waha {
    return 403;
  }

  location / {
    proxy_pass http://127.0.0.1:3000/;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Server $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "Upgrade";
    proxy_pass_request_headers on;
    proxy_max_temp_file_size 0;
    # O runner de agente de IA pode levar até ~5 min numa requisição. Abaixo de
    # 320s o Nginx corta a resposta no meio e o atendimento morre calado.
    proxy_connect_timeout 900;
    proxy_send_timeout 900;
    proxy_read_timeout 900;
    proxy_buffer_size 128k;
    proxy_buffers 4 256k;
    proxy_busy_buffers_size 256k;
    proxy_temp_file_write_size 256k;
  }
}
```

> Keep the variables `{{ssl_certificate_key}}`, `{{ssl_certificate}}`,
> `{{root}}`, `{{nginx_access_log}}`, `{{nginx_error_log}}` e `{{settings}}` —
> are CloudPanel templates.

---

## Final check

These three responses, in this order, are what prove that the installation is standing.
These are commands and not screenshots on purpose: the form of the
`/api/v1/health` has already changed once, and a pasted example ages silently.

```bash
# 1. o domínio chega ao app (esperado: 200; 503 = serviço opcional faltando)
curl -s -o /dev/null -w 'health: %{http_code}\n' \
  https://cloud.seudominio.com.br/api/v1/health

# 2. o estado que o próprio app declara (esperado: healthy ou degraded)
curl -s https://cloud.seudominio.com.br/api/v1/health \
  | python3 -c 'import json,sys; print("status:", json.load(sys.stdin)["data"]["status"])'

# 3. o webhook global está fechado para a internet (esperado: 403)
curl -s -o /dev/null -w 'webhook global: %{http_code}\n' \
  -X POST https://cloud.seudominio.com.br/api/v1/webhooks/waha
```

`degraded` in item 2 is normal as long as WhatsApp is not paired — open
**Settings → WhatsApp** and connect the number.

---

## Future updates

```bash
cd /var/www/DeskcommCRM
bash hostgator-setup-kit/update.sh
```

It works without any extra steps **because `.env` has `REVERSE_PROXY=traefik`**:
`update.sh` reads this line and does not attempt to recreate the Caddy. And like `proxy_pass`
points to `127.0.0.1:3000`, the new IP of the recreated container doesn't break anything.

> Do not edit `docker-compose.prod.yml` or other versioned files. THE
> `update.sh` version swap with `git checkout`, and a local change in these
> arquivos makes the command refuse: *"I couldn't change to the version... it seems
> there are local changes"*. Everything this runbook asks for is **outside** of the
> versioned: the `.env`, the CloudPanel vhost and the bridge container.

---

## Troubleshooting

| Symptom | Cause | What to do |
|---|---|---|
| Installer for port scanning | missing `REVERSE_PROXY=traefik` `.env` | Step 1 — and run the installer again from scratch |
| *"I couldn't discover your Traefik's network Docker"* | `REVERSE_PROXY=traefik` without `TRAEFIK_NETWORK` | add `TRAEFIK_NETWORK=deskcommcrm_proxy` |
| *"network deskcommcrm_proxy declared as external, but could not be found"* | a rede sumiu (`docker network prune`) | `docker network create deskcommcrm_proxy` |
| Schema hangs without output for minutes | latency with Supabase | wait 5 minutes; check the tables on the dashboard |
| Let's Encrypt fails validation | DNS has not yet propagated | wait 1–2 min and try again |
| `502` no navegador | a ponte caiu | `docker start deskcomm-nginx-bridge` e veja `docker logs` |
| `status: degraded` no health | WhatsApp no paired session | normal — connect to Settings → WhatsApp |
| `curl` of item 3 returns something ≠ 403 | `location = ...` did not enter the vhost | review Step 5; is **exact** route block (`=`) |
