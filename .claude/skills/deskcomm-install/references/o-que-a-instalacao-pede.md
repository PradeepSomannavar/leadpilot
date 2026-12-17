# What the installation asks — in order, and what happens if you skip it

Source: the `FIELDS` list and validators in `hostgator-setup-kit/install.sh` (v1.17.0). The
installer shows a numbered review screen before writing; to fix a value, type
its number. `voltar` redoes the previous question. Interrupted? Run it again: it resumes from
`.env.partial` (the Supabase token is never stored there).

## Preliminary question: which AI handles service

Menu `[1] OpenRouter · [2] Anthropic (Enter) · [3] OpenAI`. Decides **which** key will be requested — only
the chosen provider's. In `--yes` mode, with no choice, the default is Anthropic.

## Required

| field | what it is, in plain language | how the installer validates it |
|---|---|---|
| `DOMAIN` | the CRM's address, e.g. `crm.suaempresa.com.br` — the domain only, without `https://` or a trailing slash | has a dot, no scheme, no path |
| `ACME_EMAIL` | the e-mail that receives certificate (SSL) notices | e-mail format |
| `APP_IMAGE` | the version that will run — **leave the default** (latest published version with all three images) | cascade: version → `stable` → local build → `latest` |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL (Settings › API) | real call to `/auth/v1/health` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key (Settings › API) | reads the role inside the key and tests it |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key — **secret** | same, against the admin API |
| `SUPABASE_DB_URL` | connection string **Session pooler, URI mode** (Settings › Database) — secret | rejects `[YOUR-PASSWORD]`, rejects the host `db.<ref>.supabase.co` (Direct, IPv6-only), verifies it is the same project as the URL, and **opens a real connection** |
| `OWNER_EMAIL` | e-mail of the first admin (the owner) | format |
| `OWNER_PASSWORD` | the owner's password — secret | minimum 8 characters |

If the Supabase token is provided and the 4 credentials are empty, the installer **creates the
project** and fills in all four itself (`hostgator-setup-kit/supabase-provision.sh`).

## Optional — and what happens if you skip them (Enter)

| field | if skipped |
|---|---|
| `SUPABASE_ACCESS_TOKEN` (personal token, **not saved**) | project created by hand (4 screenshots); access e-mails go out with Supabase's English template and the **Site URL stays `localhost:3000`** — "forgot my password", signup confirmation, and invite acceptance arrive with a broken link until someone configures Authentication › URL Configuration (`Site URL = https://DOMÍNIO`, `Redirect = https://DOMÍNIO/auth/confirm`). The installer prints this pending item at the end; `hostgator-setup-kit/brand-emails.sh` fixes it later, with the token |
| **the chosen provider's key** (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`) | the agent **does not reply** until someone registers the key under **IA › Credenciais** — encrypted in the database, without touching `.env` and without restarting. The final installation screen reminds you of the path. Anyone who types a key has it validated immediately (prefix + real call to the provider: a key without credit passes; "refused" means 401) |
| extra `OPENAI_API_KEY` (when the AI is not OpenAI) | the agent **does not hear audio** and does not index or query the knowledge base until someone registers the OpenAI key under IA › Credenciais (no need to touch `.env`) |
| `APP_NAME` (default `DeskcommCRM`) | it is the **seed** for the name; change it later under Configurações › Marca |
| `APP_LOCALE` (1 = Português, 2 = Español) | stores the organization's language |
| `APP_ACCENT_HEX` (e.g. `#7a5cd6`) | the product color (green) in the UI and in e-mails |
| `SUPPORT_EMAIL` | the "account suspended" screen has no contact address |
| `RESEND_API_KEY` + `RESEND_FROM_EMAIL` | e-mail sending **disabled**: the invite shows the acceptance link on the screen itself; the LGPD export stays pending. The sender must come from a domain **verified** in Resend, otherwise every attempt fails with an opaque message |
| Telemetry (`s/N`, default **do not send**) | errors only, with CPF/phone/e-mail redacted, no replay. `--yes` → does not send. When copying the `.env` from the example the question does not appear and it goes out **enabled** (issue #668) — write `SENTRY_DSN=off` |

## What the installer generates itself (do not ask)

`INTERNAL_SECRET`, `INTERNAL_CRON_SECRET`, encryption keys (CPF, AI credentials, self-hosted WAHA,
Nuvemshop), `IMPERSONATE_COOKIE_SECRET`, `LGPD_SIGNING_KEY`, the WAHA secret and key (with the SHA-512
hash the container requires), the Redis token, and the VAPID pair for notifications with the app closed (only once;
never change it — changing it disables notifications on every subscribed device). Empty but preserved: Google
Calendar, `APP_LOGO_URL`, AI gateway.

## Google Calendar and "Meet with open access" (issue #2063)

In self-host, the person who connects the calendar is the operator themselves, with **their own** OAuth app. The
calendar works with nothing else; what needs an extra step is the **"Google Meet with open
access"** option (Configurações › Tipos de agendamento), and it requires two things in the organization's
Google Cloud project:

1. **Meet API enabled** — `spaces.create` belongs to the Meet API, not Calendar.
2. **`meetings.space.created` scope on the consent screen** — only it makes Google grant the
   permission to create spaces. With the option already enabled, **reconnecting** the calendar (Agenda ›
   Conectar Google) already requests the scope itself: the consent screen only grants what is
   written on it.

Without both, Google refuses to create the open space and the meeting is created with Calendar's "trusted"
Meet — the link that asks to join. Never without a link: that is the product's declared choice
(#2089). The same sentence appears next to the switch, for whoever is configuring it.

## The four phases it prints

1. **Prepare the server** — tools, Docker (installed if missing), ports 80/443 free (real
   bind test), RAM (warns below ~3.5 GB, does not block).
2. **Information** — hosting proxy (detects Traefik; in host mode asks for confirmation), token and
   provisioning, the interview above, review.
3. **Database and domain** — DNS (waits along with you), extensions (`vector`, `citext`, `pg_trgm`), the
   `baseline.sql` (the entire schema, idempotent), access e-mails (with token), the owner.
4. **Bring up** — pulls the version's images, starts the 7 containers, checks `/api/v1/health`, installs
   the automation cron (without it, follow-ups and automations **never run**) and the in-UI
   update agent cron.
