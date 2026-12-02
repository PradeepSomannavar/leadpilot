# How to upgrade your DeskcommCRM to HostGator (step by step, no messing around)

This guide takes you from scratch — without a server, without anything — to having your CRM live, with
WhatsApp connected and AI responding. **You don't need to know how to program.** If you get stuck
Some step, Claude Code's assistant does it for you (see [Easy way](#caminho-fácil-o-claude-code-faz-por-você)).

> ⏱️ Estimated time: **20 to 40 minutes**, most of it waiting for the domain to "propagate".
> 💰 Cost: the software is **free**. You only pay for hosting (VPS) and, if you want, AI per use.

---

## Overview (what we are going to assemble)

```
Seu domínio  →  Servidor VPS (HostGator)  →  DeskcommCRM rodando
                        │
                        ├─ o CRM (site + painel)
                        ├─ o WhatsApp (conectado por QR)
                        └─ os robôs de IA
Banco de dados: Supabase (grátis)   ·   IA: Anthropic (paga por uso)
```

---

## Before you start, you will need 3 accounts

| What | Where | Cost |
|---|---|---|
| **Servidor VPS** | HostGator (links abaixo) | pago (mensal) |
| **Database** | [supabase.com](https://supabase.com) | free |
| **AI** | [console.anthropic.com](https://console.anthropic.com) | pay per use |

Create Supabase and Anthropic accounts now (takes 2 minutes each). VPS us
hire in step 1.

---

## Step 1 — Rent the server (VPS) from HostGator

DeskcommCRM runs on a **VPS with Docker**. The easiest option is a VPS that **already comes with
with Docker installed**:

- 👉 **[VPS with GatorClaw](https://www.hostgator.com.br/52708-142-3-53.html)** — recommended, Docker ready
- 👉 **[VPS with OpenClaw](https://www.hostgator.com.br/52708-141-3-52.html)** — Docker ready
- 👉 **[VPS with n8n](https://www.hostgator.com.br/52708-137-3-46.html)** — Docker ready
- 👉 **[standard VPS](https://www.hostgator.com.br/52708-13-3-12.html)** — works too (we install Docker)
- 👉 **[Dedicated Server](https://www.hostgator.com.br/52708-2-3-11.html)** — only if you handle a LOT of volume

**Recommended plan: VPS NVMe 4** (2 vCPU / 4 GB / 100 GB NVMe) — exactly the minimum
that the production runbook declares. The stack goes up by NVMe 2, but operates at the limit.
(No need for plans
large — the CRM comes "pre-assembled", the server is not compiling anything).

When hiring, HostGator sends you the **server IP**, a **user** by email
(usually `root`) and a **password**. Keep that.

> Don't have a domain yet? You can register one with HostGator upon hiring.

---

## Step 2 — Join the server

On your computer, open **Terminal** (on Windows: "PowerShell"; on Mac: "Terminal")
and type, changing it to the IP that HostGator sent you:

```bash
ssh -p 22022 root@SEU-IP-AQUI
```

`-p 22022` is the port: HostGator's VPS SSH listens on **22022**, not the default 22 —
without it, the connection is "closed" or stops until it gives up.

It will ask for the password (when typing, nothing appears on the screen — this is normal). It worked out?
You are "inside" the server.

> If "Docker not found" appears later on, install with:
> `curl -fsSL https://get.docker.com | sh`

**Now release the website ports** (without this the security/SSL padlock will not work).

⚠️ **The firewall needs to release the port through which you entered via SSH**, otherwise it will
**locks out of the server**. The command below already releases **22022** from HostGator (and the
22 standard). If you entered through another door (e.g. `2222`), add it to the list.

```bash
ufw allow 22,22022,80,443/tcp && ufw --force enable
```

> If HostGator has a **firewall on her panel**, release ports **80** and **443**
> there too. This is the #1 reason your website won't open after installing.

---

## Step 3 — Create the database (Supabase, free)

1. Enter [supabase.com](https://supabase.com) → **New project**.
2. Choose the region **closest to the VPS where the CRM runs**: with the VPS in Brazil (that of HostGator), it is **South America (São Paulo)**; If your VPS is in the USA or Europe, choose the Supabase region closest to it (`us-east-1`, `eu-central-1`) — **not** São Paulo. Each screen, each message and each agent's turn makes several queries to the database, and each round trip crosses the distance between the two: database on one continent and app on another add up to tens of milliseconds per query. **The region is not changed after the project is created** — changing requires creating another project and migrating the data. Also set a strong password for the database (keep it).
   - Installing using the kit with the Supabase token exported before (`export SUPABASE_ACCESS_TOKEN=sbp_...`), the installer creates the database and the region becomes a variable: `SUPABASE_REGION=us-east-1 bash hostgator-setup-kit/install.sh`. To create just the database, the script's second argument does the same: `bash hostgator-setup-kit/supabase-provision.sh "Nome do Projeto" us-east-1` (without it, the default is `sa-east-1`).
3. Espere o projeto ficar pronto (~2 min).
4. In the **Settings → API** menu, copy and save 3 things:
   - **Project URL** (algo como `https://xxxx.supabase.co`)
   - **anon public** key
   - **service_role** key (secreta!)
5. In **Settings → Database**, in the **Connection string** section, click **Session pooler**
(⚠️ **DO NOT** use "Direct connection") and copy the URL in **URI** mode.

> **Why Session pooler, and not direct connection?** Supabase's "direct" connection is
> **only IPv6** — and almost every VPS (including those from HostGator) only has IPv4, so it
> **does not connect** and the installation hangs. **Session pooler** accepts IPv4 and is **free**
> (you **do not** need the dedicated "IPv4 paid add-on"). The correct URL looks like:
> `postgresql://postgres.SEUPROJETO:SUASENHA@aws-1-<região>.pooler.supabase.com:5432/postgres`
>
> If the database password has special characters (`@`, `#`, etc.), Supabase shows a
> warning for "percent-encode" — the installer already handles this; copy the URL as the panel shows.

That's it — you have the 4 database information.

---

## Step 4 — Point your domain to the server

> ⏳ **Do this step first, preferably 1 day in advance.** The domain takes
> minutes to hours to "propagate", and the SSL is only issued after it points here.
> Leaving this until the last minute is what delays the installation the most.

In the panel where you purchased the domain (HostGator or other), create an **A** record:

| Field | Value |
|---|---|
| Type | A |
| Name/Host | `crm` (or `@` to use the root domain) |
| Points to | o **Server IP** (step 1) |

This makes `crm.seudominio.com.br` lead to your server. It may take a few minutes
a few hours to "realize" (propagate) — the installer checks this and lets you know.

---

## Step 5 — Install the CRM

Now choose one of two paths:

### Easy way: Claude Code does it for you

1. Connect to the server via SSH and **open Claude Code inside** (on the VPS, not on your PC).
2. Write him exactly this:

   > *"Clone https://github.com/melgarafael/DeskcommCRM and install DeskcommCRM for me
   > following `hostgator-setup-kit/install.sh`. Ask me the keys one by one and
   > resolve the errors yourself."*

3. He **downloads the project alone**, reads the installation instructions and walks through everything —
asking for the domain, the Supabase and Anthropic keys, and the admin email/password
**one at a time**, and resolving any stumbles.

> No need to download or send any files `.zip`: the project is public and Claude
> Code downloads directly from GitHub, always in the latest version.

### Manual path: one command

On the server, download the project and run the installer:

```bash
git clone https://github.com/melgarafael/DeskcommCRM.git
cd DeskcommCRM
bash hostgator-setup-kit/install.sh
```

The installer asks what it needs and assembles everything: generates the technical passwords, creates the
database, create your admin user, upload the CRM and check if it is live.

---

## Step 6 — First access

1. Open **`https://crm.seudominio.com.br`** in your browser. The **security padlock**
(SSL) takes about 1 minute to appear on the first access — if there is an error
safety, wait a while and reload.
2. Enter the **email and password** you defined during installation.
3. **Done — you're in.** There are no other required steps before use
the system.

> **2-step security (optional, and recommended).** CRM **doesn't** ask for this at first
> login — you can log in whenever you want, in **Settings › Security**. You will need an app
> like **Google Authenticator** or **Authy** on your cell phone: scan the QR and enter the code
> 6 digits. Once connected, the code will be requested at every login.
>
> This guide already said that the CRM asked for this on first access. Don't ask - and who
> If you waited for the screen to appear, you would conclude that the installation went wrong. **The QR you will
> see below is another:** is the one from WhatsApp, in Step 7.

---

## Step 7 — Connect WhatsApp

During onboarding, the CRM shows a **QR code**. On mobile:

1. Abra o WhatsApp → **Aparelhos conectados** → **Conectar um aparelho**.
2. Point the camera at the QR on the screen.

That's it — messages from your number start arriving in the CRM.

> Use the number you want to answer through the CRM. We recommend a number dedicated to
> service (not your staff).

---

## Step 8 — Put AI to work (optional)

In the **AI Agents** area, paste your **Anthropic** key and configure the robot
(name, tone of voice, knowledge base). The AI starts to suggest and respond within the
rules you define.

---

## Did everything go ok? Take care of your CRM

| I want... | Command (on the server, inside the project folder) |
|---|---|
| See if everything is up in the air | `bash hostgator-setup-kit/healthcheck.sh` |
| Update to new version | `bash hostgator-setup-kit/update.sh` |
| Make a backup (always do it!) | `bash hostgator-setup-kit/backup.sh` |
| Forgot password | `bash hostgator-setup-kit/reset-password.sh seu@email.com` |
| I lost the authenticator app | `bash hostgator-setup-kit/reset-mfa.sh seu@email.com` |

> **Backup is serious:** Supabase's free plan **doesn't do backups on its own**. Rotate the
> `backup.sh` every now and then (or schedule it on the server to run every day).

---

## Changed? Common Problems

| Symptom | What to do |
|---|---|
| Website won't open / security error | The domain has not yet pointed to the server, or the ports have yet to be released. Run `ufw allow 22,22022,80,443/tcp` and wait for the domain to propagate. |
| The page keeps reloading/error | Some key was missing. Run `docker compose -f docker-compose.prod.yml logs app` and look for the line that says which variable is missing. |
| WhatsApp does not connect | See `docker compose -f docker-compose.prod.yml logs waha`. Confirm that the number is not logged into another computer. |

In any crash, you can go back to **Claude Code** and ask for help — it reads the
server errors and resolves.

---

## Why HostGator?

DeskcommCRM was designed to run on the HostGator infrastructure. In addition to
VPS, you can centralize there:

- **[Domain registration](https://www.hostgator.com.br/52708-77-3-32.html)** for your CRM;
- **[Dedicated Server](https://www.hostgator.com.br/52708-2-3-11.html)** as volume grows.

All links in this guide are official HostGator.
