# Install DeskcommCRM on a VPS with Coolify

This guide is for anyone who has a VPS (tested on HostGator) and wants to use **Coolify** on it. No
Ultimately, the CRM **and its database** will be running on the same VPS, behind the server's proxy.
Coolify, with your domain and the HTTPS padlock.

The person who installs the CRM and the database is the **kit installer**, using a command on the VPS terminal,
and not the Coolify dashboard. Coolify takes on the role of gatekeeper: it is his proxy that
receives visits to your domain and delivers them to the CRM.

Without Coolify, use the guide [Deploy at HostGator](../deploy-hostgator/README.md): it's shorter.

Everything this guide states was measured on a test VPS from HostGator on 06 and 07/10/2026,
with Coolify 4.3.23. On 10/14/2026, Steps 2 to 5, entering the CRM (Step 6) and updating via the
screen were measured again, with Coolify 4.4.6 and CRM 1.79.0 → 1.80.0; where 4.4.6 changed something, the
text says. The proofs are in [`evidence/2026-10-07-coolify-usage/`](../../evidence/2026-10-07-coolify-usage/README.md)
and [`evidence/2026-10-14-coolify-446-and-button/`](../../evidence/2026-10-14-coolify-446-and-button/README.md).
What was not measured is written as "not measured in this version".

## When to use Coolify

Use Coolify when the VPS **will also host other systems** (a website, a
automation, another app) and you want to manage them through a dashboard.

If the VPS is CRM-only, the installer alone (the guide without Coolify, above) is lighter: the
Coolify and its proxy take up about **506 MiB of memory** at rest (MiB and GiB are the memory units that Linux uses;
1 GiB ≈ 1.07 GB) (measured; see
[How much VPS needs](#quanto-a-vps-precisa-medido)).

## Before you start

Check out this list. Each item tells you where to get it.

- **A computer with a terminal.** Mac: The Terminal app. Windows: PowerShell.
- **The VPS data**, on the HostGator panel: the IP, the SSH port `22022` and the root password
  (or your public key registered there).
- **Your domain**, with access to the DNS panel. If the DNS is at Cloudflare, the server cloud
  record needs to be **gray**.
- **Memory (RAM): 8 GB.** This is the size that the measurement supports for the CRM, the database and the
  Coolify together (account is at [How Much VPS Needs](#quanto-a-vps-precisa-medido)).
  In measurement, the entire machine used a maximum of about 2.7 GiB (2815 MiB) during the run.
  test conversation; **a 4 GB VPS was not measured**. On a VPS with well under 4 GB the
  installer doesn't even start: it stops with "Single-server mode requires at least 4 GB of RAM and recommends 8 GB."
- **Disk:** the 11 stock images take up around 9.1 GB once downloaded. On the VPS of
  test, all Docker images totaled 19.84 GB, but this account includes Coolify and
  other tests that ran on the same machine. The database, with attachments, after creating the
  account and a test conversation, took up 105 MiB. Also leave space for backups (the kit stores the 14 most recent).
- **Time:** Coolify installation took less than 1 minute on the measured VPS (41 s on 4.4.6); that of CRM with the database, 2 min 44 s in
  first time (downloading everything). Add about 15 minutes of clicking and waiting (estimate, not
  timed) and the time it takes DNS to propagate.
- **No need for an account at Supabase.** The database is installed on the VPS itself.

**Does your VPS already come with Coolify?** Run `docker inspect -f '{{.Config.Image}}' coolify` on
VPS. If the answer does not end in `:4.4.6`, the screens may be different from this
guide. Turn off Coolify's automatic update in its settings (the path in
screen was not checked in this version) and skip to [Step 3](#passo-3--criar-o-admin-e-fechar-o-painel).

**Alternative: database on Supabase Cloud (not measured with Coolify in this version).** Instead of
Step 5, you can run `TRAEFIK_NETWORK=coolify bash hostgator-setup-kit/install.sh` and
respond with the keys of a Supabase Cloud project (the
[KIT README](../../hostgator-setup-kit/README.md) teaches you how to pick them up; use the connection
**Session pooler**, never Direct). This uses less memory on the VPS and takes away the database,
but it depends on one more account. This path was **not measured with Coolify** in this release.

## Step 0 — Login to your VPS

From your computer terminal:

```bash
ssh -p 22022 root@SEU-IP
```

Replace `SEU-IP` with your VPS IP. All commands for the next steps run **inside
of VPS**, in this window, unless the step says otherwise. This also applies to
conferences with `curl`: Windows' `curl` PowerShell is another program and responds
diferente.

**You will see:** the first time, the terminal may ask "Are you sure you want to
continue connecting" (type `yes` and Enter). Then it may ask for the password. While you are typing the password, nothing
appears on the screen: that's how it is.

**If it goes wrong:**

- "Connection timed out" ou "Connection refused" → faltou o `-p 22022`. Na VPS medida, a
  porta 22 estava fechada.
- `Permission denied (publickey,password).` → password was not accepted. Reset your password
root on the HostGator panel, or create a key on your computer (`ssh-keygen -t ed25519`,
then `cat ~/.ssh/id_ed25519.pub`) and paste the result into the panel.
- "REMOTE HOST IDENTIFICATION HAS CHANGED" after reinstalling the VPS → run it on your
computer `ssh-keygen -R "[SEU-IP]:22022"`, with the square brackets and quotation marks (without them the
command does not find the entry), or the command that the message itself shows.

## Step 1 — Point out the domain

Do this **before** installing, because propagation takes time and the padlock (the certificate of the
HTTPS) only comes out when the domain already points to the VPS.

In your domain's DNS panel, create an **A** record with the name `crm` pointing to the
VPS IP. At Cloudflare, leave the cloud **gray**.

To check, in the terminal:

```bash
nslookup crm.SEUDOMINIO.com.br
```

**You will see:** your VPS IP in the response.

**If it goes wrong:**

- Different IP or "can't find" → wait a few minutes and check again.
- With the **orange** cloud on Cloudflare, the IP never matches that of the VPS → change it to gray.

## Step 2 — Install Coolify

```bash
curl -fsSL https://cdn.coollabs.io/coolify/install.sh -o coolify-install.sh && AUTOUPDATE=false bash coolify-install.sh
```

The command installs the current version of Coolify; the last measurement in this guide is **4.4.6**. THE
`AUTOUPDATE=false` prevents Coolify from updating itself later (if it changes version,
the screens in this guide may change accordingly). It only fixes Coolify, not its auxiliaries: the
Sentinel, a factory-connected metrics agent, appeared in two versions on disk
of measured VPS (how he switched versions was not measured).

**Do not put a version number at the end of the command.** The installer that the Coolify website
delivery is always the newest, and it downloads the configuration files from the newest version.
Measured on 10/14/2026: `bash coolify-install.sh 4.3.23` (the command this guide taught)
ended with `ERROR: Coolify container is not healthy after 60s`, because it joined the image
4.3.23 with the configuration of 4.4. The panel ran out of the real-time piece and the server did not
connected.

**You will see:** at the end, `Coolify is ready!  Installed in …` and the address
`http://SEU-IP:8000` (in 4.3.23 the phrase was "Your instance is ready to use!"). On VPS
Measured, installation took 41 s.

**Create the admin NOW, in Step 3, before doing anything else.** In measured VPS, the
address `http://SEU-IP:8000` opened **to the entire internet**, and whoever opens this screen
First you become the owner of the panel. In other providers this port may be blocked; the
tunnel from Step 3 works in both cases.

**If it goes wrong:**

- The connection dropped in the middle → enter again (Step 0) and run the same command (not measured
in this version).

## Step 3 — Create the admin and close the panel

**1. Open the tunnel.** In a **second** terminal on your computer (leave the first one open):

```bash
ssh -p 22022 -N -L 8000:localhost:8000 -L 6001:localhost:6001 -L 6002:localhost:6002 root@SEU-IP
```

Then open `http://localhost:8000` in the browser. The tunnel takes the Coolify panel to the
your computer without exposing it to the internet.

**2. Create admin.** On the registration screen, fill in name, email and password (twice) and
click **Create Account**. In 4.4.6 the password needs at least 8 characters, with
uppercase, lowercase, number and symbol. Store your password in a password manager.

![Coolify registration screen: Create the root account for this instance](coolify-01-record.png)

**3. Start the wizard.** Click **Continue** and, when choosing a server, click **This
machine** (the server itself where Coolify runs).

![Coolify Assistant: This machine option](coolify-02-good-coming-this-machine.png)

Leave the browser as it is; return to it in Step 4.

**4. Close the panel out permanently.** Back to the first terminal (the one on the
VPS), paste the entire block below. It creates a rule that bars outside access to the ports
of the panel (8000, 6001 and 6002) and reapplies it every time the VPS turns on. The panel continues
opening through the tunnel. (The `ufw` firewall is useless here: it does not filter the ports that the
Docker publica.)

```bash
cat > /usr/local/sbin/deskcomm-fecha-painel.sh <<"FIM"
#!/bin/sh
# Fecha para fora as portas do painel do Coolify (8000, 6001, 6002). O painel
# continua acessível pelo túnel SSH. DOCKER-USER, e não ufw: o ufw não filtra
# porta publicada pelo Docker.
IF=$(ip -o route get 1.1.1.1 | sed -n "s/.* dev \([^ ]*\).*/\1/p")
for p in 8000 6001 6002; do
  iptables -C DOCKER-USER -i "$IF" -p tcp -m conntrack --ctorigdstport "$p" --ctdir ORIGINAL -j DROP 2>/dev/null \
    || iptables -I DOCKER-USER -i "$IF" -p tcp -m conntrack --ctorigdstport "$p" --ctdir ORIGINAL -j DROP
done
# IPv6: a rede coolify nasce com IPv6 ligado e o Docker publica [::]:8000.
# Sem estas, numa VPS com IPv6 global o painel ficaria aberto por ele.
for p in 8000 6001 6002; do
  ip6tables -C DOCKER-USER -i "$IF" -p tcp -m conntrack --ctorigdstport "$p" --ctdir ORIGINAL -j DROP 2>/dev/null \
    || ip6tables -I DOCKER-USER -i "$IF" -p tcp -m conntrack --ctorigdstport "$p" --ctdir ORIGINAL -j DROP
done
FIM
chmod 755 /usr/local/sbin/deskcomm-fecha-painel.sh
cat > /etc/systemd/system/deskcomm-fecha-painel.service <<"FIM"
[Unit]
Description=Fecha para fora o painel do Coolify (8000, 6001, 6002)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/deskcomm-fecha-painel.sh

[Install]
WantedBy=multi-user.target
FIM
systemctl daemon-reload && systemctl enable --now deskcomm-fecha-painel.service && iptables -S DOCKER-USER | grep -c ctorigdstport; ip6tables -S DOCKER-USER | grep -c ctorigdstport
```

**You will see:** the tunnel window remains still, without showing anything: that's how it is, leave it
open while using the panel. In the browser, the registration screen and then the wizard.
After the closing block, two numbers: `3` and `3` (three closed doors at IPv4 and three
at IPv6, both types of internet addresses).
To check, open `http://SEU-IP:8000` in your computer's browser, without the tunnel:
page no longer loads. Through the tunnel (`http://localhost:8000`), open. In measured VPS, this
block gave `3` and `3`; From the outside, doors 8000, 6001 and 6002 were closed, and through the tunnel the
panel opened.
The rule continues to apply after restarting the VPS (measured: after the reboot, the six rules
they returned alone and the panel doors remained closed from the outside). Closing by IPv6 has been applied,
but **was not measured from outside** (test VPS did not have public IPv6).

**If it goes wrong:**

- `bind: Address already in use` in the tunnel → your computer already uses port 8000. Change
`-L 8000:` by `-L 8080:` and open `http://localhost:8080`.
- The page does not load through the tunnel → the tunnel is down. Run the tunnel control again.
- `http://SEU-IP:8000` still opens from the outside after the block → turn the block again and check
both numbers.

## Step 4 — Enable the Coolify proxy

The wizard tries to talk to the VPS itself via the default SSH port, 22. On HostGator the
port is 22022, so it shows the **"Server is not reachable"** box with **Port** `22`,
and an error warning with "Connection refused".

![Caixa Server is not reachable with port 22](coolify-03-server-not-reachable.png)

In the box itself, change **Port** to `22022` and click **Check Again**.

![The same box with port 22022 before Check Again](coolify-04-entry-point-22022-check-again.png)

The wizard marks **Server** and **Connection** as complete and reaches **Complete** at
"Project Setup" screen. Click on **Skip setup**, below, and **not** on Create "My First
Project": This guide does not use Coolify projects. Measured in 4.4.6: Skip setup on this screen
takes you to the panel. In the corner a warning appears "No notifications enabled"; you can close it in X.

![Wizard completed: Server and Connection marked, Project Setup screen with Skip setup button below](coolify-05-server-validated.png)

You don't need to click on anything to turn on the proxy: on the measured VPS it **went up on its own**, around
1 min 30 s after Check Again in 4.4.6 (3 to 4 minutes in 4.3.23). To check, on VPS:

```bash
docker ps --filter name=coolify-proxy --format '{{.Names}} {{.Status}}'
```

**You will see:** `coolify-proxy Up …` (with `(healthy)` at the end). Until it appears
Nothing, wait a little longer and run again.

**Do not run the installer (Step 5) with the proxy stopped.**

**If it goes wrong:**

- After Check Again the box remains "Server is not reachable" → check if you entered
`22022` same and click Check Again again.
- 10 minutes have passed and the command does not show `coolify-proxy` → not measured in this version
(on the test VPS it always went up alone). Open Servers › localhost › Proxy in the dashboard and
see what he says.

## Step 5 — Install CRM and database

On the VPS, download the CRM and enter the folder:

```bash
cd ~ && git clone --depth 1 https://github.com/melgarafael/DeskcommCRM.git deskcommcrm && cd deskcommcrm
```

Now run the installer **with all variables**, only changing the domain at the end. Copy the
bloco inteiro:

```bash
REVERSE_PROXY=traefik \
TRAEFIK_NETWORK=coolify \
TRAEFIK_ENTRYPOINT=https \
TRAEFIK_ENTRYPOINT_HTTP=http \
API_GW_HTTP_PORT=8001 \
bash hostgator-setup-kit/install-single-server.sh --domain crm.SEUDOMINIO.com.br
```

What each line tells the installer:

- `REVERSE_PROXY=traefik`: the person publishing the site is the Coolify proxy (a Traefik), not the
kit's own proxy.
- `TRAEFIK_NETWORK=coolify`: The name of the network where the Coolify proxy lives. Without it, on a VPS
with other apps, the installer can choose another app's (metered) network.
- `TRAEFIK_ENTRYPOINT=https` and `TRAEFIK_ENTRYPOINT_HTTP=http`: the names that the proxy
Coolify gives ports 443 and 80.
- `API_GW_HTTP_PORT=8001`: the database uses port 8001 on the VPS, because 8000 is on the VPS panel
  Coolify.

The installer doesn't ask any questions: the domain is already in charge.

**You will see**, in this order (excerpt):

```
▶ Preparando o Supabase self-hosted self-hosted/v0.8.1
===> Setup starting in /root/deskcommcrm
===> Generating secrets and legacy API keys
===> Generating asymmetric key pair and opaque API keys
===> Pulling Docker images
▶ Subindo o Supabase local
▶ Configurando o CRM sem perguntas adicionais
✓ Supabase desta VPS: os e-mails de acesso já usam os moldes do app (gravados no GoTrue).
✓ dono criado e promovido a super-admin
✓ containers no ar
✓ app no ar e saudável

Credenciais iniciais (arquivo protegido com permissao 600):
  usuario: admin@crm.SEUDOMINIO.com.br
  senha:   (uma senha longa, gerada agora)
  arquivo: /root/deskcommcrm/.runtime/admin-credentials
```

The database keys **do not appear on the screen**: the installer keeps them in
`.runtime/supabase-setup.log`, a file that only root reads. Do not share this file.

The access email line is that of the current kit (#2574, proven by testing). At installation
measure, prior to this repair, a warning `⚠ sem SUPABASE_ACCESS_TOKEN` appeared in its place,
which did not apply to banking on the VPS itself. The warning with `⚠` over the `&` tab appeared in
all installations measured and did not impede anything. At the end there is also a warning that, without
SMTP (the server that sends emails), "forgot password" does not send emails: you can configure it later, in the CRM.

On the measured VPS, the installation took **2 min 44 s the first time** (downloading the images) and
**1 min 23 s in a reinstallation** (with the images already downloaded).

**At the end, the CRM admin username and password appear: write it down in a password manager.
Do not take a print or record the screen.** They are also stored in
`~/deskcommcrm/.runtime/admin-credentials`.

**If it goes wrong:**

- After `▶ Subindo o Supabase local`, appears
`Bind for 0.0.0.0:8000 failed: port is already allocated` → you ran the installer
**without variables**. Run the entire block again, **in the same folder, without deleting
nothing**. Measured: recovery finished correctly in 1 min 12 s, and the keys generated in
previous attempt were maintained.
- `A rede Docker 'coolify' (TRAEFIK_NETWORK) não existe.` → Coolify proxy is not
connected. Return to Step 4.
- `O modo single-server exige pelo menos 4 GB de RAM e recomenda 8 GB.` → the VPS is small
too much (see [Before you start](#antes-de-começar)).
- The installer ends with `⚠ os contêineres subiram, mas o app não respondeu que está
  saudável.`, and the last response contains `tls_recusado` → the domain's lock icon (certificate)
was not available yet. Measured on 10/14/2026: the first request to Let's Encrypt failed and
the certificate came out about 3 minutes later (there was a restart of the proxy in the middle, and it didn't work
know if it was necessary). With the current kit, the end reads "Almost there — missing padlock
(HTTPS) from your domain" (proven by testing); the 1.80.0 kit shows "Almost there — missing the
app respond" and tells `.env` to look, but in this case `.env` is right. In both cases,
  wait a few minutes, check with `curl -sSI https://crm.SEUDOMINIO.com.br/app | head -1`
(you have to give `HTTP/2 307`) and run the block from Step 5 again, in the same folder: measured, it
finished in 21 s with "✓ app live and healthy" and showed the "Initial Credentials", without
  duplicar o dono.
- The installer finishes, but the CRM login keeps spinning and the pages don't load → the proxy
does not reach the database. In the measurement, when the database left the proxy network, the pages
they crashed (no error message) and the entire CRM stopped together. To check, on VPS:

  ```bash
  docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' $(docker ps -qf label=com.docker.compose.service=api-gw -f label=com.docker.compose.project=deskcommcrm-supabase)
  ```

The response must include `coolify`. If `coolify` does not appear, do not try to fix it yourself.
hand: note the output and ask for help (fixing this case was not measured in this version).
- The SSH connection dropped in the middle → enter again (Step 0), `cd deskcommcrm` and run the same
block (not measured in this version).

## Step 6 — Check that it is on air

Open `https://crm.SEUDOMINIO.com.br/login` in your browser and enter your username and password.
Step 5. At the first entry, the "Welcome to DeskcommCRM" wizard appears, with six
steps; You can skip the ones you don't want to do now (measured on 10/14/2026). The address
without `/login` opens the system's public home page.

![CRM login screen live](coolify-08-login-in-air.png)

To connect WhatsApp, use **Connections › Connect new WhatsApp** in CRM: the QR appears
Code to read with your cell phone. Reading the QR with a real number **was not measured in this
version**.

![Connect new WhatsApp window with QR Code (blurred in this image)](coolify-09-qr-waiting.png)

**Technical conference (optional), on VPS.** Each command shows what you should respond to.

```bash
curl -sSI https://crm.SEUDOMINIO.com.br/app | head -1
```

Reply `HTTP/2 307`: CRM is live and sends you to login. Use `/app`: since 10/07/2026
the domain root is a public page and responds `HTTP/2 200`, which would also appear if
something else responds in your domain.

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://crm.SEUDOMINIO.com.br/api/v1/webhooks/waha
```

Answer `403`, on purpose: the global address of WhatsApp is closed. Any other
`/api/v1/webhooks/…` that is not exactly `/api/v1/webhooks/waha` arrives in CRM
normalmente.

```bash
cd ~/deskcommcrm && printf 'apikey: %s\n' "$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' .env | cut -d= -f2- | tr -d '"')" | curl -s -o /dev/null -w '%{http_code}\n' -H @- https://crm.SEUDOMINIO.com.br/auth/v1/settings
```

Reply `200`: the database responds for your domain. (The key used here is the public one, the
same as goes to the browser.)

**You will see:** the login screen in the browser and, in conferences, `HTTP/2 307`, `403` and
`200`.

**If it goes wrong:**

- Browser shows `no available server` → CRM is not published to the proxy. Look
  [Problemas comuns](#problemas-comuns).
- No padlock or certificate warning → the domain does not yet point to the VPS
(Step 1). Wait for the spread.

## VPS resource requirements (measured)

*Measured on 10/07/2026, version v1.76.0 (commit 3101682), Supabase self-hosted v0.8.1, Coolify
4.3.23, on a 4 vCPU and 8 GB swap-free VPS. It's a photo: on your VPS the number will be different.*

The installer used was that of this version of the kit (commit `44c5df5`, which brings the fix to
run behind Coolify). "Conversation" is a test conversation: 5 messages coming in via
real path of WhatsApp, without a real number and with the AI turned off.

![The test conversation in the CRM inbox (capture of the measurement with swap; the version in the footer is that of the kit at that moment)](coolify-10-inbox-test-conversation.png)

Memory in MiB (the highest value seen in each phase). CPU: the peak during the conversation, where
100% is a whole core (VPS has 4). Ceiling: the memory limit that the kit gives to the service.

**CRM**

| Service | Home | Conversation | Peak CPU | Ceiling |
|---|---|---|---|---|
| app | 243 | 264 | 8.3% | 768 |
| worker | 227 | 229 | 2.2% | 512 |
| scheduler | 6 | 6 | 2.9% | homeless |
| waha (WhatsApp) | 249 | 293 | 1.7% | 1280 |
| redis | 3 | 3 | 2.3% | homeless |
| srh (Redis HTTP bridge) | 65 | 68 | 0.1% | homeless |
| **CRM Total** | **793** | **862** | | |

**Database (Supabase, 11 services)**

| Service | Home | Conversation | Peak CPU |
|---|---|---|---|
| **db (the Postgres)** | **223** | **331** | **10.9%** |
| realtime | 206 | 207 | 3.2% |
| studio | 214 | 216 | 7.9% |
| supavisor | 183 | 184 | 3.5% |
| storage | 113 | 118 | 2.1% |
| meta | 111 | 111 | 8.8% |
| rest | 45 | 50 | 5.8% |
| imgproxy | 34 | 37 | 5.7% |
| api-gw | 30 | 32 | 3.3% |
| functions | 27 | 27 | 2.3% |
| auth | 19 | 23 | 1.9% |
| **Database total** | **1203** | **1331** | |

The memory ceiling for database services was not measured in this version.

**Coolify, with proxy**

| Service | Home | Conversation | Peak CPU |
|---|---|---|---|
| coolify | 346 | 403 | 121,6% |
| coolify-proxy | 43 | 67 | 2,7% |
| coolify-realtime | 64 | 64 | 2,4% |
| coolify-db | 36 | 37 | 3,8% |
| coolify-redis | 10 | 11 | 2,4% |
| coolify-sentinel | 9 | 10 | 2,2% |
| **Coolify Total** | **506** | **590** | |

**Entire machine** (the "used" part of the system, which includes Docker itself): **2615 MiB** in
rest and **2815 MiB** at peak conversation; the minimum free memory was 4430 MiB. You
totals above are the largest sum at the same instant and do not add up exactly to the machine: the
The difference is the time of each reading and what the system itself and Docker use.

**Why 8 GB.** The calculation starts from the machine's peak in conversation (2815 MiB), adds the slack
up to the ceiling of CRM services (1774 MiB) and how much the database and Coolify can still
grow to the highest memory peak each has had since rising (784 and 488 MiB).
It gives **5861 MiB**, down from 6348 MiB (about 80% of the 7940 MiB that an 8 GB VPS delivers). The account goes up
purpose: uses CRM ceiling, not expected usage. And it pulls down on one point: the conversation
it was simulated, without real numbers and without AI.

**Measured with swap on (note).** Previously, the same measurement was made with a swap file
of 4 GiB connected to the test VPS (from another testing session). With swap turned on, the numbers
they came out smaller; how much of this is from the swap has not been measured. Machine: 1531 MiB at rest and
1688 MiB at peak conversation, versus 2615 and 2815 without swap: **+1084 MiB** at rest and
**+1127 MiB** at the peak (against the 1st sample, which coincided with a command from himself
meter; against the 2nd, 1496 MiB, the difference is +1319). Resting totals of 203 (Coolify),
629 (database) and 364 (CRM) MiB. The difference also mixes other changes between the two
measurements (another installation, the WhatsApp in another state). The number that counts is the one without swap.

**Coolify 4.4.6 (note dated 10/14/2026).** In a single read at rest, the containers of the
Coolify somaram cerca de 216 MiB (coolify 134, coolify-proxy 46, coolify-db 20,
coolify-sentinel 12, coolify-redis 5). 4.4.6 no longer has `coolify-realtime`: time
real runs inside the container `coolify`. It's a photo, not the greatest value of a phase as in
table above; the 8 GB account remains the same as 07/10.

**Not measured in this version:** rest with WhatsApp connected (no swap), a VPS of
4GB, WhatsApp with real number and AI agent responding.

**Check on your VPS:**

```bash
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}'
free -m
docker ps --format '{{.Names}} {{.Status}}'
```

In `free -m`, look at the `available` column (true free memory). At `docker ps`, a
service at `Restarting` is a sign of a lack of memory.

All the numbers, the rulers and what was left out are in
[`evidence/2026-10-07-coolify-usage/README.md`](../../evidence/2026-10-07-coolify-usage/README.md).

## Atualizar

On VPS:

```bash
cd ~/deskcommcrm && bash hostgator-setup-kit/update.sh
```

It updates the CRM **and** the database. The database port (8001) and the proxy network are as
they were. Measured on 10/14/2026, from 1.79.0 to 1.80.0 by the on-screen button (which turns this
same `update.sh`, below): the three images went to 1.80.0, the port remained 8001, the
database remained on the `coolify` network and the domain continued to respond.

**You will see**, until a newer version than the one you installed comes out:

```
✖ A versão v1.76.0 é ANTERIOR à que já está instalada neste servidor.
     Instalar ela seria voltar no tempo e desligar coisas que você já tem.
     Não mexi em nada: nem no banco, nem na versão do app — está tudo como estava.
```

(with the version number of the day). Everything is fine: the command updates again when exiting
the next version. The SMTP warning ("⚠ No SMTP on
CRM…”), which doesn’t prevent anything.

### By screen button

When a new version comes out, the CRM menu footer shows **New version · X.Y.Z**. It leads to
update screen, with "Version X.Y.Z available" and the **Update now** button. Only the
Installation administrator sees this screen.

What happened in the measurement (10/14/2026, Coolify 4.4.6, 1.79.0 → 1.80.0):

1. After clicking, the screen showed "Order sent — waiting for server to pick up". Who
performs the update is the kit agent, which runs every 5 minutes: the request has been picked up
3 min 26 s after the click.
2. The screen started showing the steps ("Saving a backup copy of your data",
"Downloading the new version", "Updating the database", "Restarting the system").
3. The site was down (replying `503`) for about **30 seconds** and came back
alone, in the new version. From click to system back: approximately 4 min 30 s.
4. The screen said "Upgrading to version 1.80.0 has finished" and in the next round of
agent (4 minutes later), "You are on version 1.80.0."

The backup is made first (when measuring, a new copy appeared at `backups/`). The data was
how they were. You can close the page in the middle: the order is registered.

**Never update from the Coolify dashboard** (its "Docker Compose" feature): it doesn't run
`update.sh` and does not update the database.

If one day you need to upload the CRM by hand, always use the **three** `-f`:

```bash
cd ~/deskcommcrm && docker compose -f docker-compose.prod.yml -f docker-compose.single-server.yml -f docker-compose.traefik.yml --env-file .env up -d app
```

More details at [`docs/runbooks/deploy.md`](../runbooks/deploy.md).

## Backup (the database now lives on this VPS)

The WhatsApp database, attachments and connection live **inside the `deskcommcrm`** folder. If the
VPS is lost without a copy outside of it, **everything is lost**.

**1. Back up and keep a protected copy**, on the VPS:

```bash
cd ~/deskcommcrm && (umask 077 && bash hostgator-setup-kit/backup.sh)
D=~/deskcomm-guardado-$(date +%F-%H%M); mkdir -p -m 700 $D && cp -p .env $D/env && cp -p .runtime/supabase/.env $D/env-supabase && cp -p .runtime/admin-credentials $D/ && cp -rp backups $D/
```

The parentheses make the protection only valid for the backup.

**You will see:** "✓ bank: … (checked)", "✓ WhatsApp sessions saved", "✓ attachments" and
"✓ backup completed". The backup stores the 14 most recent ones at `~/deskcommcrm/backups/`.

The `deskcomm-guardado-…` folder is closed (only root enters). Keep it like this: it keeps
the WhatsApp session (`waha-*.tgz`) and the attachments (`storage-*.tgz`). With the current kit (#2565,
proven by test), these files and the database are already backed up only for the owner (permission `600`)
and the folder `backups/` becomes `700`. In the measured installation, prior to this repair, they came out with
the open reading (`644`), and the one who protected them was the closed folder.

**2. Take two things out of the VPS, via different routes:**

- the **data** (the `backups` folder, with the database and attachments). For example, in the terminal
**your computer**:

  ```bash
  scp -P 22022 -r root@SEU-IP:deskcomm-guardado-AAAA-MM-DD-HHMM/backups .
  ```

- as **keys** (`env`, `env-supabase` and `admin-credentials`, in the same saved folder).
Without them, the backup will not be restored; With them, anyone can open a database. Save in a
password manager or in an encrypted file. Never via email, chat or cloud folder
  aberta.

Taking the copy outside was not measured in this version.

**Restore:** the kit includes `restore.sh`
([`hostgator-setup-kit/restore.sh`](../../hostgator-setup-kit/restore.sh)), which only
restores to an empty database. Restore was not measured in this release.

## Problemas comuns

Each item: what you see → how to check → what to do. The commands run on the VPS.

- **The Coolify panel opens for anyone, or does not open through the tunnel** → redo the
[Step 3](#passo-3--criar-o-admin-e-fechar-o-painel).
- **"Server is not reachable"** → the SSH port. See [Step 4](#passo-4--ligar-o-proxy-do-coolify).
- **`port is already allocated` on port 8000** → the installer ran without the variables.
See "If it goes wrong" in [Step 5](#passo-5--instalar-o-crm-e-o-banco).
- **The domain shows `no available server`** (in `https`; in `http` a `404` appears) →
the Coolify proxy is up, but it can't find the CRM. Behind Coolify this is what appears, and
not the CRM page. Two measured cases:
  1. the CRM was manually uploaded with the wrong list from `-f`. Climb with all three:

     ```bash
     cd ~/deskcommcrm && docker compose -f docker-compose.prod.yml -f docker-compose.single-server.yml -f docker-compose.traefik.yml --env-file .env up -d app
     curl -sSI https://crm.SEUDOMINIO.com.br/app | head -1
     ```

You should respond again `HTTP/2 307`. To check if the CRM is marked for proxy
     certo:

     ```bash
     docker inspect -f '{{index .Config.Labels "traefik.docker.network"}}' $(docker ps -qf label=com.docker.compose.service=app -f label=com.docker.compose.project=deskcommcrm)
     ```

You must answer `coolify`. With the wrong list of `-f`, the answer is empty.
  2. the CRM has been removed or is stopped (for example, after the section
[Remove CRM](#remover-o-crm-sem-tocar-no-coolify)).
- **You opened by IP** (`http://SEU-IP`) and came `404` → open by domain. By IP the
proxy doesn't know which site to show.
- **The login keeps spinning and the pages don't load** → the proxy doesn't reach the database. See the
item "the CRM login keeps spinning" from "If it goes wrong" in [Step 5](#passo-5--instalar-o-crm-e-o-banco).
- **The padlock does not appear** → the domain does not yet point to the VPS
([Step 1](#passo-1--apontar-o-domínio)). Test domains like sslip.io are fine
**just for testing**: Let's Encrypt certificate limit is shared with everyone
who uses them, and therefore the padlock may not come off. This can happen (not
happened during the measurement).
- **After restarting the VPS** → Coolify, the CRM and the database returned by themselves, and the dashboard
remained closed to the outside (measured once, on a newly assembled VPS: the VPS responded in
about 1 minute, with all `Up` services and database data intact). To check:
  `docker ps --format '{{.Names}} {{.Status}}'` (all `Up`) and
  `curl -sSI https://crm.SEUDOMINIO.com.br/app | head -1` (`HTTP/2 307`).
- **You clicked "Restart Proxy" in the Coolify dashboard, or it recreated the proxy** → nothing to do
to do. During restart the panel shows "Waiting for the process to start…" and a warning
red, "Cannot connect to real-time service": are expected, because the panel loses
connection for a moment. During the measurement, CRM and the database responded alone again, without
  any command.
- **The panel shows "Attention required" on the server and "Update available"** → appeared on the
VPS measured and CRM worked normally; were not investigated in this version. No
update Coolify by this button: This guide was measured on 4.4.6.

## What NOT to do

- **Do not install CRM via the "Docker Compose" feature in the Coolify dashboard.** It does not run
kit installer.
- **Do not delete the `deskcommcrm` folder.** The database lives there (in
`.runtime/supabase/volumes`). Deleting the folder means deleting your clients and conversations.
To remove on purpose, follow [Remove CRM](#remover-o-crm-sem-tocar-no-coolify).
- **When cleaning Coolify (Docker Cleanup), do not check "Unused volumes" or "Unused
  networks".**
Not measured in this version: during an update some services stop for seconds, and
a cleaning with these options turned on could erase their volumes (`db-config`, where
is the database's private configuration, and `waha-data`, WhatsApp's session).
Leave both options at **Keep**. When measuring, cleaning with both in Keep maintained the
volumes, the database (with the same data) and the live website, and only deleted still images, which the
`update.sh` and `backup.sh` download again when needed. Coolify already does this cleaning
alone, every day at midnight (field **Cleanup frequency**, `0 0 * * *`), with the options
that are chosen on this screen: that is why they must remain in Keep.

![Docker Coolify cleanup with Unused volumes and Unused networks in Keep](coolify-07-cleanup-without-volumes.png)
- **Do not run the installer without the variables** from Step 5.
- **Do not stop or change the Coolify proxy.** It is the one that publishes the CRM.
- **Do not connect the network by hand** (`docker network connect`/`disconnect`) to "fix" the
  proxy: in measurement, this was not always enough for the site to come back.
- **Do not open door 8001** (the seat door) or the seat panel.
- **Do not change the database panel password** (`DASHBOARD_PASSWORD`, which the installer generates)
for a weak one. Behind Coolify, any app it publishes can reach this
panel over the internal network (metered), and the password is the only barrier.
- **Do not upload the CRM by hand with less than three `-f`.**
- **Do not paste password or key outside the terminal** (chat, WhatsApp, email).
- **Do not take a screenshot or record the screen** with the "Initial credentials" block.

## Remove CRM (without touching Coolify)

**This deletes this VPS's CRM AND DATABASE (clients, conversations, attachments), the
WhatsApp and the configuration. There's no going back.** Back it up and take it out first.

**1. Backup and protected copy** (same as section [Backup](#backup-o-banco-agora-mora-nesta-vps)):

```bash
cd ~/deskcommcrm && (umask 077 && bash hostgator-setup-kit/backup.sh)
D=~/deskcomm-guardado-$(date +%F-%H%M); mkdir -p -m 700 $D && cp -p .env $D/env && cp -p .runtime/supabase/.env $D/env-supabase && cp -p .runtime/admin-credentials $D/ && cp -rp backups $D/
```

The parentheses make the protection only valid for the backup.

Then, take the data and keys out of the VPS, via separate paths, as in the section
Backup.

**2. Do you really want it? There is no turning back from this.** If so, on VPS:

```bash
(
  cd ~/deskcommcrm && [ -d .runtime ] || { echo "Não achei a instalação em ~/deskcommcrm aqui: nada foi apagado."; exit 1; }
  docker compose -f docker-compose.prod.yml -f docker-compose.single-server.yml -f docker-compose.traefik.yml --env-file .env down -v --remove-orphans
  NET=$(grep "^SINGLE_SERVER_NETWORK=" .env | cut -d\" -f2)
  (cd .runtime/supabase && env -i PATH="$PATH" HOME=/root docker compose down -v --remove-orphans)
  docker network rm "$NET"
  ( crontab -l 2>/dev/null | grep -v "# deskcomm:/root/deskcommcrm:" ) | crontab -
  cd ~ && rm -rf ~/deskcommcrm
)
```

The parentheses cause the entire block to be read before running: if the folder is not there (e.g.
For example, if you pasted the block into your computer's terminal, not the VPS's), nothing is deleted
and the terminal remains open.

**You will see:** services being stopped and removed. After that, the domain responds
`no available server` on `https` (and `404` on `http`): this is the Coolify proxy, which continues on
air, without the CRM behind. Coolify and its other apps are not touched.

**Reinstall:** do [Step 5](#passo-5--instalar-o-crm-e-o-banco) again. The database is born
new and empty (measured: 1 min 23 s, with images already downloaded). Returning the old data is
restoration, which was not measured in this version.

## For those who came from the course booklet

This guide replaces the Coolify chapter in the booklet and follows the same order: enter the VPS,
point the domain, install Coolify, turn on the proxy and install the CRM.
The difference is that the database is now located on the VPS itself: there is no need to create a project on Supabase.
The titles of this guide do not change names, so the booklet links remain valid.
