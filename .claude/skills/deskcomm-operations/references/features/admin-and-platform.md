# Features — Administration and platform

This file covers /admin screens and what only the VPS owner can see or configure.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### Administração → Cadastro

- **Registration shows a pending-mode warning** — The screen warns when the mode change has not yet reached Supabase registration settings. _(since 1.51.0)_
- **Registration requires approval** — When enabled, a new account becomes a request that can be approved or rejected on screen. _(since 1.43.0)_
- **Invitation-only registration** — A switch closes signup, shows a dedicated screen, and blocks all four entry points. _(since 1.25.0)_

### Administração → Configuração

- **Server settings in the UI** — An administrator can change email, sender, support, and DPO settings without SSH. _(since 1.40.0)_

### Administração → Destinos internos

- **Allow internal destinations** — The screen allows IPs and local-network ranges only as configured by the installation. _(since 1.37.0)_

### Administração → E-mail

- **Email through your own server** — The screen enables SMTP with a test; leaving it empty preserves the previous behavior. (Resend key and sender settings were consolidated here in 1.42.0). _(since 1.38.0)_

### Administração → Extensões

- **Extensions in admin** — The dashboard shows their source, which are installed, and how many companies use them. _(since 1.42.0)_

### Administração → Google

- **Google configured in the UI** — An admin registers an ID and key, gets a ready-to-use callback, and can rotate the encrypted key. _(since 1.8.0)_

### Administração → Marca

- **Custom CSS in Marca** — Installation branding accepts validated cosmetic CSS, with a no-CSS fallback. _(since 1.71.0)_
- **App icon in Marca** — The installation icon applies to the browser tab and installed app without a restart. _(since 1.60.0)_
- **Tab icon in Marca** — A new field uploads a square favicon that takes effect immediately on all screens. _(since 1.58.0)_
- **Brand logo by theme** — Branding accepts a dark-theme image without a white frame; removing it does not delete the other logo. _(since 1.48.0)_
- **Branding in the UI** — The owner can change the name, color, and logo with a preview; each company has its own branding. _(since 1.4.0)_
- **Branding beyond the screen** — The icon, authenticator, sender, and emails use the brand; PDFs do not. Where: Administração → Marca → resto. _(since 1.4.0)_

### Administração → Meta

- **Meta app without SSH** — The screen registers the key and generates a verification token, with a backup in the file. _(since 1.26.0)_

### Administração → Modo Plataforma

- **Theme in Modo Plataforma** — The banner gains light, dark, and system theme options with a keyboard shortcut. Where: Administração → Modo Plataforma → tema. _(since 1.54.0)_

### Administração → Sistema
- **Asaas billing** — Optional: under Conexão, choose Asaas and enter the API key to bill monthly by Pix or boleto (each charge is paid manually, not by automatic debit); overdue payments, suspension, and reactivation work as with Stripe. Existing subscriptions stay with their original provider. Where: Administração → Cobrança → Conexão. _(since 1.79.0)_
- **Bill your customers** — Optional and disabled by default: enable it under Recursos opcionais, connect Stripe in Administração › Cobrança, and create plans. New companies get a free trial; late payment triggers a Central alert, a top banner, and email, followed by suspension after the grace period (5–30 days, default 7, with a final warning 48 hours beforehand). Once paid, access returns automatically. The company's Billing menu becomes Plano e cobrança. Plan limits are locked for now: no company has a cap yet. Where: Administração → Cobrança. _(since 1.78.0)_
- **Modules store their own data** — A niche module declares the records it stores, and the server creates tables isolated by company; the data appears on the contact record. The official catalog does not yet publish modules of this type. _(since 1.78.0)_
- **Global WhatsApp webhook route restricted to the internal network** — If WAHA runs on another server, point its webhook to the address with the channel token; users of the installation's WAHA do not need to do anything. _(since 1.78.0)_

- **Signature status in Sistema** — Admin Sistema shows whether WhatsApp deliveries arrived signed in the last 7 days. _(since 1.75.0)_
- **Installation behavior** — Four settings move from the file to the screen, with .env fallbacks and auditing. _(since 1.38.0)_

### Administração → Uso + Tenants

- **Agent visible per customer** — Uso gains a column, and each customer gains an Agente tab showing version and model. _(since 1.24.0)_

### Administração → following an organization

- **Edit a record and delete a tenant in the UI** — The platform admin edits the record, corrects the login email (the change notifies the company's Central and the old address), and deletes the tenant. Deletion is allowed only for a tenant suspended by an administrator (never for nonpayment) with no active subscription; it requires a reason and confirmation, is audited, and checks the subscription with the billing provider at that moment. If the provider does not respond, nothing is deleted and the operation can be retried. Requires full platform access and two-step verification. Where: Administração → Tenants → painel do tenant. _(since 1.79.0)_
- **Time-limited impersonation** — Administration opens the company with real identity, read or edit access, and a banner. _(since 1.17.0)_

### Administração → creating an organization

- **Company creation includes everything** — A new company comes with an admin, a copyable invitation, and an idempotency receipt. _(since 1.17.0)_

### Atualização → maintenance page

- **Update notice** — During an update, Estamos atualizando appears and the screen returns automatically. _(since 1.39.0)_

### Docs: dashboard runbook

- **Dashboard installation walkthrough** — Official documentation covers installation when the dashboard uses the required ports. _(since 1.4.0)_

### Guides (.agents/skills)

- **Guides in AI CLIs** — Five guides load automatically in Codex, Cursor, and similar tools. _(since 1.19.0)_

### Guides: scripts/instalar-guias.sh

- **Guides outside the clone** — One command connects the guides to CLIs; run it again to update them and remove old guides. _(since 1.30.0)_

### Published images (ghcr)

- **Published ready-to-run image** — The VPS downloads and runs the image without compiling anything on the machine. _(since 1.0.0)_

### Installation kit

- **ARM64 VPS installation** — The installer supports ARM64 with native images; nothing is compiled on the VPS. _(since 1.65.0)_
- **Spanish-language installer** — install.sh asks for a language and writes DESKCOMM_IDIOMA_CLI to .env. _(since 1.52.0)_

### Kit: update agent

- **Agent automatically pinned** — The update agent pins an untagged version within minutes without manual intervention. _(since 1.4.0)_

### Kit: baseline.sql

- **Self-repairing database** — The baseline reapplies automatically without breaking a clone with existing data. _(since 1.0.0)_

### Kit: desinstalar_docker.sh

- **Clean uninstall** — The script removes only the project's containers, volumes, and networks, after confirmation. _(since 1.39.0)_

### Kit: docker-compose.npm.yml

- **Works behind NPM** — REVERSE_PROXY=npm keeps the app on the correct network during every update. _(since 1.21.0)_

### Kit: install.sh

- **VPS database without exposing keys** — Installations with the database on the VPS no longer show database keys on screen; full output is stored in `.runtime/supabase-setup.log`, accessible only to root. Existing installations are unchanged. _(since 1.79.0)_
- **VPS database behind Coolify** — An installation with its database on the VPS now works behind Coolify's proxy, with a measured walkthrough in `docs/saas/coolify.md`. Installations that do not use the new variables are unchanged. _(since 1.79.0)_
- **One-command installation** — The script starts the app, WhatsApp, and database, with diagnostics included. _(since 1.0.0)_

### Kit: install.sh asks about AI

- **Installer asks about AI** — It asks for the provider and validates the key immediately instead of failing later. _(since 1.2.0)_

### Kit: operations scripts

- **Eight maintenance routines** — Install, update, backup, restore, password, MFA, health, and help. _(since 1.0.0)_

### Kit: ubuntu-local-installer.sh

- **Local installation** — The script starts everything locally, with everyday commands for evaluating the product. _(since 1.43.0)_

### Kit: ubuntu-production-installer.sh

- **Install with Supabase** — An optional mode installs the database on the VPS using a script and backs up attachments. _(since 1.43.0)_

### Kit: update.sh and restore.sh

- **Progress and safe backup** — Navigation shows progress; update stops if there is no backup, and restore brings back sessions. _(since 1.23.0)_

### Kit: update.sh pins the version

- **Update pins the published version** — The script rejects earlier versions, records the image, and does not require a standalone Compose file. _(since 1.1.0)_

### Templates /email-templates + GoTrue

- **Email templates with your Supabase** — The app serves branded templates; the kit configures and checks GoTrue. _(since 1.19.0)_

### Primeiro acesso → setting up the employee

- **First access sets everything up** — Six steps cover the employee, business type, key test, and a test conversation. _(since 1.4.0)_

### Primeiro acesso → phone

- **First access asks before setup** — The phone step offers a code, official account, or partner before creation. _(since 1.4.1)_

### data-retention routine

- **Database cleans itself** — Events, queues, and audit data are purged automatically, with safeguards and without touching ownership. _(since 1.4.0)_

### Scheduled routines (event_log)

- **Queue without HTTP from the database** — Events wait in a table for a scheduled routine to drain them. _(since 1.0.0)_

### Other

- **Public home page** — The URL opens without login and displays branding, privacy, and terms; the domain responds with status 200. _(since 1.77.0)_
