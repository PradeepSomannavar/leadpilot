# Domain, DNS, and an existing proxy

## What must exist

An **A** record linking the name the person chose (e.g. `crm.suaempresa.com.br`) to the VPS IP.
That is all. The certificate (the padlock) is issued automatically by the kit's Caddy — or by the hosting
proxy, when it already has one — as soon as the name points to the server.

Find out the VPS IP from inside it: `curl -s https://api.ipify.org`.

## Step by step per registrar (in the words of someone who has never done it)

Open the panel where the domain was purchased and look for "DNS", "DNS Zone", or "Manage DNS".

| registrar | where to click | what to fill in |
|---|---|---|
| **Registro.br** | Panel → domain → *Editar zona* (if the domain uses Registro.br's DNS servers) | *Tipo* `A`, *Nome* `crm` (the subdomain; empty or `@` for the root domain), *Dados* the VPS IP |
| **GoDaddy** | *Meus produtos* → domain → *DNS* → *Adicionar registro* | *Tipo* `A`, *Nome* `crm`, *Valor* the IP, *TTL* default |
| **Cloudflare** | *DNS* → *Records* → *Add record* | *Type* `A`, *Name* `crm`, *IPv4* the IP, **Proxy status: DNS only (gray cloud)** — the orange one hides the IP and the installer says the domain does not point here; switch back to orange only after the padlock appears, if you want |
| **Hostinger / HostGator (domain panel)** | *Domínios* → domain → *DNS / Zona DNS* | same thing: `A`, `crm`, IP |
| **Google Domains / Squarespace** | *DNS* → *Registros personalizados* | same thing |

If the domain was purchased in one place and the DNS servers point to another (e.g. bought at
GoDaddy, DNS at Cloudflare), the record is created **where the DNS servers are**.

## Checking whether it has taken effect

```bash
getent ahosts crm.suaempresa.com.br | awk '{print $1}' | sort -u
```

If the VPS IP appears, it has taken effect. It usually takes minutes; it can take a few hours at
slow registrars. The installer **waits along with you**: Enter re-queries, `c` continues without a padlock
(the site comes up over HTTP and the certificate is issued once DNS takes effect), `s` exits while saving the answers.

A domain may also have an **AAAA** record (IPv6) pointing elsewhere; the installer
accepts it as long as **one** of the addresses is the VPS's. If the padlock still does not appear even with the right A record,
delete the old AAAA.

## An existing proxy (before running the installer)

Some hostings deliver the VPS with a proxy occupying ports 80/443. Find out first:

```bash
docker ps --format '{{.Names}}|{{.Image}}|{{.Ports}}'
ss -ltnp | grep -E ':80 |:443 '
```

| what you see | what to do |
|---|---|
| nothing on the ports **and the VPS has a reachable public IP** | proceed normally — the kit's Caddy handles the certificate |
| nothing on the ports, but the VPS is **behind NAT/CGNAT** (the domain cannot reach the machine) | declare `REVERSE_PROXY=cloudflared` in `.env` and use Cloudflare Tunnel — see `problemas-e-armadilhas.md` |
| a `traefik` container **publishing** 80/443 (Coolify, Dokploy, CapRover) | let the installer detect it: it writes `REVERSE_PROXY=traefik` and publishes the CRM through labels on the hosting's Traefik |
| Traefik in `--network host` (Hostinger) — the ports column comes out empty | the installer **asks** whether it is the one serving the domain; answer `s`. With `--yes`, write `REVERSE_PROXY=traefik` in `.env` beforehand |
| the system's own `nginx`/`apache` (CloudPanel, cPanel) | not detected. Prepare `.env` following `docs/runbooks/cloudpanel.md` (`REVERSE_PROXY=traefik` plus network and entrypoints) **before** running |

Never disable the hosting proxy to "free the ports": it is what provides HTTPS to whatever the panel
installs, and disabling it breaks its automations.

On those VPSs, every `docker compose ... up -d` takes **both** compose files (see
`scripts-do-kit.md`); forgetting the second leaves the entire domain returning 404.

## Changing the domain later

Run `bash hostgator-setup-kit/install.sh` again, fix `DOMAIN` using the number on the
review screen, and point the new domain's A record. The access e-mail links must
follow: with the Supabase token, `bash hostgator-setup-kit/marca-emails.sh` rewrites Site URL and
Redirect URLs.
