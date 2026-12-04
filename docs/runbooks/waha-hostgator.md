---
title: Runbook — WAHA in production (VPS Hostgator)
status: canonical
last_review: 2026-09-17
owner: Rafael Melgaço
---

# Runbook — WAHA in production (VPS Hostgator)

> Step-by-step guide to upload, operate and recover the WAHA Plus instance in production on VPS Hostgator. Hostgator is a business partner; this runbook supersedes any historical docs that mentioned Hetzner.

---

## 1. Target specifications

| Item | Recommended value | Notes |
|---|---|---|
| Plan Hostgator | **VPS Turing** (or higher) | Cartesius (1 vCPU/2GB) is insufficient — puppeteer/baileys + 5+ sessions saturate. |
| OS | Ubuntu 22.04 LTS or 24.04 LTS | NOWEB engine tested on both. CentOS works but compose docs assume Debian-family. |
| CPU/RAM | min. 2 vCPU / 4 GB RAM | NOWEB uses ~150 MB per session; +Node overhead ~300 MB. |
| Disc | min. 80GB SSD | Minimal inline media (goes to Supabase Storage), but `.sessions` grows with WhatsApp Web history. |
| Datacenter | São Paulo (default Hostgator BR) | Latency <30ms for Meta SP — relevant for anti-ban and QR UX. |
| Public IP | Static (included in the plan) | Required for DNS A record + egress allowlist. |

> **No partnership with Hostgator?** Replace with Hetzner CX22 (~$5/month, EU datacenter) or DigitalOcean Droplet 4GB (~$24/month). Everything in this runbook works identically — you just won't have the BR latency advantage.

---

## 2. Prerequisites

1. Acesso SSH ao VPS (Hostgator entrega via cPanel ou root SSH; preferir SSH-only).
2. Domain with DNS managed at Cloudflare (or another provider) — e.g.: `waha.deskcomm.com.br`.
3. Backblaze B2 account with bucket `deskcomm-waha-backup` (R$0.06/GB/month ≈ $0.005/GB).
4. Active license **WAHA Plus** (`https://waha.devlike.pro` — ~$30/month).
5. A CRM installation already standing, with `WAHA_API_BASE_URL`, `WAHA_API_KEY`, `WAHA_WEBHOOK_BASE_URL` and `WAHA_HMAC_SECRET` in its `.env` (still pointing to dev — we update at the end).

---

## 3. VPS Starter Bootstrap

### 3.1 Access and harden SSH

```bash
ssh -p 22022 root@<IP_DO_VPS>

# usuário não-root
adduser deskcomm
usermod -aG sudo deskcomm
mkdir -p /home/deskcomm/.ssh
cp ~/.ssh/authorized_keys /home/deskcomm/.ssh/
chown -R deskcomm:deskcomm /home/deskcomm/.ssh
chmod 700 /home/deskcomm/.ssh && chmod 600 /home/deskcomm/.ssh/authorized_keys

# desabilitar password auth + root login
sed -i 's/#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl reload sshd
```

From here on: `ssh -p 22022 deskcomm@<IP>` + `sudo` for everything.

### 3.2 Install dependencies

```bash
sudo apt-get update && sudo apt-get upgrade -y
sudo apt-get install -y \
  docker.io docker-compose-plugin \
  nginx certbot python3-certbot-nginx \
  ufw fail2ban restic curl jq

sudo usermod -aG docker deskcomm
# logout + login pra grupo aplicar
```

### 3.3 Firewall

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22022/tcp  # SSH da HostGator escuta na 22022
sudo ufw allow 80/tcp     # certbot challenge
sudo ufw allow 443/tcp
sudo ufw enable
```

### 3.4 Fail2ban (SSH + Nginx 401)

```bash
sudo tee /etc/fail2ban/jail.d/deskcomm.conf > /dev/null <<'EOF'
[sshd]
enabled = true
maxretry = 3
bantime = 1h

[nginx-http-auth]
enabled = true
maxretry = 5
bantime = 1h
EOF
sudo systemctl restart fail2ban
```

---

## 4. DNS + TLS

On Cloudflare (or your DNS provider):

- `waha.deskcomm.com.br` → A record → VPS IP Hostgator
- Proxy = **DNS only** (gray). Cloudflare Proxy (orange) interferes with the SSE/WebSocket connections WAHA uses.

```bash
sudo certbot --nginx -d waha.deskcomm.com.br \
  --non-interactive --agree-tos -m ops@deskcomm.com.br
```

Certbot already injects SSL into `/etc/nginx/sites-available/default`.

---

## 5. WAHA Deploy

### 5.1 Structure

```bash
sudo mkdir -p /opt/deskcomm-waha
sudo chown deskcomm:deskcomm /opt/deskcomm-waha
cd /opt/deskcomm-waha
```

Copy (via `scp` or `git clone`) the `docker-compose.yml` of the repo (root of DeskcommCRM). Mandatory adjustments for the product:

```yaml
services:
  waha:
    image: devlikeapro/waha-plus@sha256:<DIGEST_PINADO>   # NÃO usar :latest
    ports:
      - "127.0.0.1:3000:3000"                             # bind localhost; Nginx termina TLS
    environment:
      WAHA_API_KEY: ${WAHA_API_KEY}                       # plaintext rotacionado
      WHATSAPP_HOOK_URL: ${WAHA_WEBHOOK_URL}              # rota COM token — ver 5.2
      WHATSAPP_HOOK_HMAC_KEY: ${WAHA_HMAC_SECRET}   # nome EXATO da doc do WAHA; sem o _KEY ele nunca assina
      WAHA_DEFAULT_ENGINE: NOWEB
      WAHA_DASHBOARD_ENABLED: "false"                     # sem dashboard em prod
```

> **Digest Pin**: run `docker pull devlikeapro/waha-plus:latest && docker inspect ... | jq -r '.[0].RepoDigests[0]'` and paste. Each upgrade becomes an explicit PR (we have already done a silent env var migration in this repo).

### 5.2 production .env

`/opt/deskcomm-waha/.env` (chmod 600):

```bash
WAHA_API_KEY=<plaintext gerado novo, 64 chars hex>
WAHA_WEBHOOK_URL=https://<dominio-da-sua-instalacao-do-crm>/api/v1/webhooks/waha/<token-do-canal>
WAHA_HMAC_SECRET=<32 bytes random distinto da api key>
```

> **Tokened route, not the global one.** The global route (`/api/v1/webhooks/waha`, no token)
> only serves the CRM stack's internal network and responds 404 to anyone arriving via the domain.
> WAHA on another server delivers via the channel route: the `<token-do-canal>` is the column
> `webhook_path_token` of the channel line at `channel_sessions`. It's one URL per channel —
> with more than one number in the same WAHA, each session needs its own webhook.

```bash
chmod 600 /opt/deskcomm-waha/.env
```

### 5.3 Subir

```bash
cd /opt/deskcomm-waha
docker compose up -d
docker compose logs -f waha       # confere "Nest application successfully started"
```

Healthcheck:

```bash
PLAIN=$(grep WAHA_API_KEY .env | cut -d= -f2-)
curl -s -H "X-Api-Key: $PLAIN" http://127.0.0.1:3000/api/sessions
# → [] (array vazio inicial)
```

---

## 6. Nginx reverse proxy

`/etc/nginx/sites-available/waha`:

```nginx
server {
    listen 443 ssl http2;
    server_name waha.deskcomm.com.br;

    ssl_certificate     /etc/letsencrypt/live/waha.deskcomm.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/waha.deskcomm.com.br/privkey.pem;

    # Egress allowlist — só o servidor onde o CRM roda pode chamar.
    include /etc/nginx/conf.d/crm-egress-allowlist.conf;
    deny all;

    proxy_buffering off;        # SSE / streaming WAHA
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
    client_max_body_size 50M;   # uploads de mídia

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name waha.deskcomm.com.br;
    return 301 https://$host$request_uri;
}
```

`/etc/nginx/conf.d/crm-egress-allowlist.conf` — the public IP of the server where the CRM runs:

```bash
echo "allow <IP_DO_SERVIDOR_DO_CRM>;" | sudo tee /etc/nginx/conf.d/crm-egress-allowlist.conf
sudo nginx -t && sudo systemctl reload nginx
```

> It's a single address, written by hand: there is no list to synchronize or cron to maintain. You are the one who changes it, when moving the CRM server — when this happens, rewrite this file and reload Nginx. To find out the outgoing IP, run it from within the CRM server itself: `curl -s https://ifconfig.me`.

```bash
sudo ln -s /etc/nginx/sites-available/waha /etc/nginx/sites-enabled/waha
sudo nginx -t && sudo systemctl reload nginx
curl -I https://waha.deskcomm.com.br/api/health    # 401 esperado sem header
```

---

## 7. Backup with restic + Backblaze B2

### 7.1 Setup

```bash
sudo tee /opt/deskcomm-waha/backup.env > /dev/null <<EOF
B2_ACCOUNT_ID=<key id>
B2_ACCOUNT_KEY=<key>
RESTIC_REPOSITORY=b2:deskcomm-waha-backup:/waha
RESTIC_PASSWORD=<senha forte armazenada no 1Password>
EOF
sudo chmod 600 /opt/deskcomm-waha/backup.env

source /opt/deskcomm-waha/backup.env
restic init    # uma vez só
```

### 7.2 Daily Cron (3am)

`/etc/cron.d/waha-backup`:

```cron
0 3 * * * deskcomm . /opt/deskcomm-waha/backup.env && restic backup /var/lib/docker/volumes/deskcomm-waha_waha-data --tag daily && restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
```

### 7.3 Restore drill (run monthly)

```bash
# em VPS de teste:
docker compose down
sudo rm -rf /var/lib/docker/volumes/deskcomm-waha_waha-data/*
. /opt/deskcomm-waha/backup.env
restic restore latest --target /
docker compose up -d
# verificar que sessões voltaram sem precisar re-parear
```

Never trust a backup that you haven't tested restoring.

---

## 8. Monitoramento

### 8.1 Healthcheck externo

UptimeRobot (free tier, 5min) pointing to `https://waha.deskcomm.com.br/ping` (public route without auth). Alert → email + WhatsApp via the app's own webhook.

### 8.2 Watchdog local

```bash
sudo tee /usr/local/bin/waha-watchdog.sh > /dev/null <<'EOF'
#!/bin/bash
FAILS=$(cat /tmp/waha-fails 2>/dev/null || echo 0)
if curl -s -f http://127.0.0.1:3000/ping > /dev/null; then
  echo 0 > /tmp/waha-fails
else
  FAILS=$((FAILS+1))
  echo $FAILS > /tmp/waha-fails
  if [ "$FAILS" -ge 3 ]; then
    cd /opt/deskcomm-waha && docker compose restart waha
    curl -s -X POST "https://hooks.sentry.io/..." -d "WAHA restarted após $FAILS falhas"
    echo 0 > /tmp/waha-fails
  fi
fi
EOF
sudo chmod +x /usr/local/bin/waha-watchdog.sh
echo "*/1 * * * * deskcomm /usr/local/bin/waha-watchdog.sh" | sudo tee /etc/cron.d/waha-watchdog
```

### 8.3 Log shipping (optional Phase 2)

Better Stack or Datadog Agent → `docker logs deskcomm-waha`. Without this, logs remain local and disappear in rotation.

---

## 9. Point the CRM to this WAHA

CRM variables live in the `.env` of your CRM installation — not in a dashboard. Edit there:

```
WAHA_API_BASE_URL=https://waha.deskcomm.com.br
WAHA_API_KEY=<mesmo plaintext do .env do VPS>
WAHA_WEBHOOK_BASE_URL=http://app:3000
WAHA_HMAC_SECRET=<mesmo do VPS>
```

Env var is read at boot: editing `.env` doesn't change anything until the containers are recreated.

Don't try to find out what they are with `grep env_file`: this grep doesn't see the
compose service `waha`, which receives `WAHA_HMAC_SECRET` for
interpolation (`${...}` within the block `environment:`), without `env_file` none — the
The answer appears incomplete and appears complete.

In a real installation, the one who recreates everything is `bash hostgator-setup-kit/update.sh`: it runs
o `up -d` without naming service. Going up by hand, the command is in [`deploy.md`](deploy.md) —
on a VPS with its own reverse proxy, `up -d` needs **two** compose files,
otherwise the domain will respond 404.

---

## 10. Final pre-go-live checklist

- [ ] Digest pinado em `docker-compose.yml` (zero `:latest`)
- [ ] `WAHA_DASHBOARD_ENABLED=false`
- [ ] UFW active, only 22/80/443
- [ ] SSH password disabled, root login disabled
- [ ] fail2ban with SSH jails + nginx-http-auth
- [ ] Egress allowlist Nginx with CRM server IP
- [ ] Valid TLS (test `https://www.ssllabs.com/ssltest/` ≥ A)
- [ ] Backup `restic` running + restore drill run once
- [ ] UptimeRobot configurado
- [ ] 1min watchdog cron active
- [ ] Sentry release tagging do app capturando erros do `lib/waha/client`
- [ ] `.env` from the CRM pointing to the public domain from WAHA
- [ ] Incoming Webhook working (test message WhatsApp → appears in Inbox)
- [ ] API key WAHA documented in 1Password with rotation date +90d

---

## 11. Operational differences Hostgator vs cloud-native (Hetzner/DO)

| Appearance | Hostgator | Hetzner / DO |
|---|---|---|
| Native volume snapshots | ❌ doesn't have | ✅ has |
| Latency for Meta BR | ✅ <30ms (SP) | ⚠️ 150-200ms (EU) or 80ms (NYC) |
| Cost (min. 2 vCPU/4GB) | R$140/month (~$28) | $5-10/month |
| Panel | cPanel/WHM (web GUI) | Console + API |
| Provisioning via API | ❌ limited | ✅ Terraform-friendly |
| 24x7 PT-BR Support | ✅ included | ⚠️ EN-only, slow ticket |

**Conclusion**: Hostgator pays premium for partnership + BR support + SP datacenter. For MVP/scale-out up to ~50 tenants is OK; Above that, consider diversification (Hetzner secondary instance as cross-region DR).

---

## 12. Quick troubleshooting

| Symptom | Diagnosis | Fix |
|---|---|---|
| App receives 401 from WAHA | Env var `WAHA_API_KEY` misaligned (`.env` from CRM vs `.env` from WAHA) | Confirm identical plaintext on both sides |
| WAHA creates session but does not start | `start: true` ignored in some versions | Call `POST /api/sessions/:name/start` explicitly |
| Webhook not enough | Nginx allowlist blocking, or Cloudflare Proxy ON | `tail -f /var/log/nginx/access.log` + turn off CF proxy |
| QR always expires | High RTT, or clock drift on the VPS | `timedatectl set-ntp true`, check RTT to `web.whatsapp.com` |
| Container OOMKilled | Too many sessions for the plan | Upgrade Hostgator to a higher plan, or partition tenants on secondary VPS |
| Session WORKING but messages don't go out | Daily limit reached, or hourly window | Check `channel_sessions.daily_message_limit` + `lib/waha/throttle` |

---

## 13. Decision history

- **2026-09-17** — Step 9 no longer requires editing env var in the hosting panel: the CRM is self-hosted, and its variables live in `.env` of the installation. The Nginx egress allowlist started to release the IP of the server where the CRM runs, instead of the platform's ranges — which were updated by daily cron and would override any manual adjustments.
- **2026-05-04** — We exchanged Hetzner→Hostgator references in the docs for existing business partnership. Cost went up (~$5 → ~$28) but BR latency improves pairing and ticketing support stays in PT-BR. Hetzner maintained as plan B documented in §1.
