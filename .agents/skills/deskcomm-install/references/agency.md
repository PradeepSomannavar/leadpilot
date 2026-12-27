# Installing for a client (agency, consultant, reseller)

DeskcommCRM is MIT-licensed and designed to be resold under the client's brand. Here is what changes
when the installer and the user are different people:

## Who should own what

| Resource | Who should own it | Why |
|---|---|---|
| **VPS** | The client (in their name), or the agency with one VPS **per client** | WhatsApp runs there around the clock; putting multiple clients on one VPS mixes numbers, branding, and risk |
| **Supabase project** | The client — use **their** token, or have them create the project and send the 4 credentials | The token is the account's master key; the free plan allows **2 projects per user**, so the agency cannot host all its clients on one account |
| **AI key** | The client (their provider account) | They pay for usage, and the key can be changed later in the UI |
| **Domain** | The client (`crm.clientedele.com.br`), with an A record in their dashboard | Protects the client's branding and independence from the agency |
| **Owner email (`OWNER_EMAIL`)** | The client | They are the first admin; the agency can join later as an invited member |
| **Resend** (email) | The client's account and verified domain, or the agency's if it handles sending | The sender must use a verified domain |

For agencies serving multiple clients, the supported model is **one installation per client**, each
with its own VPS, Supabase project, and domain. Hosting multiple organizations on one installation
is reserved for those who administer the entire platform — see `docs/white-label.md`.

## Apply the client's branding without changing code

- `APP_NAME` and `APP_ACCENT_HEX` are only **initial values**. Set the name, color, and logo in
  **Configurações › Marca**. Those settings survive CRM updates.
- Never edit branding constants or page titles in the code. The branding disappears on the next
  update, and if the change lands in a PR it can silently reach every installation (as in PR #465).
- For branded access emails with the correct link: `export SUPABASE_ACCESS_TOKEN=sbp_... && bash hostgator-setup-kit/brand-emails.sh`
  (use the client's token).
- `SUPPORT_EMAIL` is the address the **client's users** see. Use the agency's address if it provides support.
- The LGPD PDF is **not** branded: it names the controller (the client's company) and the DPO.
  That is a legal requirement, not an omission.

## Agency handover checklist

1. `bash hostgator-setup-kit/healthcheck.sh` passes.
2. Schedule a daily backup in cron and explain it to the client (files stay on their VPS).
3. Confirm the owner is signed in and WhatsApp is connected through onboarding. Enable two-step
   verification **if the client wants it** (Configurações › Segurança).
4. Show the client how to update through the UI (menu → footer → "Nova versão").
5. Deliver passwords and tokens to the client over a secure channel and delete them from the agency's machine.

Next, set up AI agents, routers, follow-ups, and the knowledge base for the client's niche using
the `deskcomm-new-customer` guide.
