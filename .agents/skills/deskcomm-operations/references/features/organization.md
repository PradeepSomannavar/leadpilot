# Features — Organization

This file covers account, company, team, access, LGPD, and conversions.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### Organização → API Tokens

- **50 active-token limit** — Issuance stops at 50 tokens per company; revoked and expired tokens do not count. _(since 1.50.0)_

### Organização → Automações

- **AI decision-step switch** — One switch disables every AI decision step in automations at once. _(since 1.76.0)_

### Organização → Conversões

- **Unsupported channel event becomes a pending item** — The pending item explains what to do (choose an event the channel supports or connect Meta directly), instead of asking for a connection the installation does not have. Where: Organização → Conversões → Histórico. _(since 1.79.0)_
- **Ad-attributed sales sent to the pixel** — A sale from a Meta ad is reported to the pixel with the conversation value. _(since 1.70.0)_
- **Pipeline stage notifies Meta** — Each pipeline stage can notify Meta, configured under Conversões. _(since 1.70.0)_
- **Sale sent through the intermediary channel** — When enabled, the sale is sent to Meta through the conversation channel. _(since 1.60.0)_
- **Conversion history** — Conversões gains a sending history and diagnostics for failures and pending items. Where: Organização → Conversões → Histórico. _(since 1.56.0)_
- **Google conversion by stage** — Each stage can send its action to Google Ads, with a button to create it in the account. _(since 1.56.0)_
- **Trackable website links** — WhatsApp links by campaign, with a website script and click counts. Where: Organização → Conversões → Links. _(since 1.56.0)_
- **Google click capture and qualified leads** — Conversões configures WhatsApp click tracking and a qualification stage with no value. _(since 1.52.0)_
- **Retry conversions** — Check and retry each pending sale using Data Manager. _(since 1.52.0)_
- **Website source tracking** — The website script preserves identifiers and links a click to a contact. Where: Organização → Conversões → Links. _(since 1.52.0)_
- **Link with ad-level details** — The source code accepts ad set, ad, and placement in addition to the campaign. (Endereço de captura screen in 1.42.0). Where: Organização → Conversões → Endereço de captura. _(since 1.36.0)_
- **Send to Google Ads** — The button connects the account, and a win reports its value as it already did for Meta. Where: Organização → Conversões → Google. _(since 1.35.0)_
- **Send sales back to the ad platform** — A win reports its value to the platform, with a token, pause control, and failure list. _(since 1.15.0)_

### Organização → Dados externos

- **Column identifies the customer** — When connecting an external database, choose the column that identifies the customer in the conversation. _(since 1.74.0)_
- **External database in the UI** — Register and explore another system's PostgreSQL database; access is read-only and encrypted. _(since 1.41.0)_

### Organização → Distribuição de atendimento

- **Show the sender's name in the message bubble** — Enable the human agent's or AI's name in bold above sent messages. _(since 1.70.0)_
- **Wait after a manual reply** — Each company chooses how long the AI waits after a manual reply, from 5 minutes to 24 hours. _(since 1.70.0)_
- **Distribute by lowest workload** — Customer service can distribute conversations to the person with the lightest workload. _(since 1.70.0)_
- **Conversation stays with the person who replied** — The person who replies becomes the owner, and the AI stays silent until the conversation is returned. _(since 1.47.0)_
- **Automatically return to the agent** — After a set time, an idle conversation returns to the agent through the Devolver button's workflow. Where: Organização → Distribuição de atendimento → devolver sozinho. _(since 1.35.0)_
- **Assign an owner by number** — Customer service can select owners by number, with a queue and an alert when it is empty. Where: Organização → Distribuição de atendimento → por número. _(since 1.17.0)_
- **Round-robin queue** — Distribution becomes a screen-based workflow instead of an informal arrangement. Where: Organização → Distribuição de atendimento → rodízio. _(since 1.2.0)_
- **Recorded owner and queue** — Assignments and transfers record who made them and when. _(since 1.0.0)_
- **Role-based visibility** — Each role sees only the conversations it is allowed to see. Where: Organização → Distribuição de atendimento → visibilidade. _(since 1.0.0)_

### Organização → Equipe

- **Roles use the UI language** — The screen shows Somente leitura, Atendente, Gerente, and Administrador instead of internal role codes. Where: Organização → Equipe. _(since 1.79.0)_
- **Copy business hours** — The editor copies one day's hours to Monday through Friday and displays the saved summary. Where: Organização → Equipe → Atendimento. _(since 1.76.0)_
- **Agent presence** — An open tab sends a signal every minute; Equipe displays a badge and timestamp. Where: Organização → Equipe → presença. _(since 1.34.0)_
- **Invitation status** — Membros shows invitations with their status and resend/revoke actions. Where: Organização → Equipe → Convites. _(since 1.20.0)_
- **Per-user areas** — An admin chooses each member's interface, which updates without closing the screen. Where: Organização → Equipe → interface. _(since 1.17.0)_
- **Four team roles** — Reader, agent, manager, and admin roles with permissions enforced on the server. Where: Organização → Equipe → papel. _(since 1.0.0)_
- **Member onboarding and invitations** — First access sets up the company; an invitation brings in people without a standalone account. Where: Organização → Equipe → convites. _(since 1.0.0)_

### Organização → Extensões

- **Day-to-day AI guide** — An AI guide helps with daily CRM use through the UI. _(since 1.70.0)_
- **Extension opens additional screens** — A package can request Tarefas, Conversas, Funil, Contatos, Agenda, and Radar. Where: Organização → Extensões → portas. _(since 1.38.0)_
- **Installable guides** — The installation supports a catalog, and each company can activate guides without a rebuild. _(since 1.32.0)_

### Organização → Financeiro

- **Edit without deleting and recreating** — Accounts, payment methods, chart of accounts, commission rules, and recurring transactions can be edited without deactivating and recreating them. Editing a commission rule no longer errors; editing an account no longer resets its opening balance or currency to BRL. Existing transactions and commissions are unchanged. Where: Organização → Financeiro → Editar. _(since 1.79.0)_
- **Finance with accounts** — The screen stores accounts, payment methods, and chart of accounts without moving any money. _(since 1.41.0)_
- **Monthly bills** — This section stores a monthly bill template that opens as pending on the right day. Where: Organização → Financeiro → Todo mês. _(since 1.41.0)_
- **Commission rules** — The list sets a percentage by person, service, or both; the most specific rule takes precedence. Where: Organização → Financeiro → Comissão. _(since 1.41.0)_

### Organização → LGPD
- **Data archive for the data subject (Brazil)** — A person requesting access to their data also receives an archive of all messages, without team notes (LGPD, art. 18, II). In 1.79.0 the archive began to be assembled in parts and uses about one-third of the previous memory; its contents are unchanged, and if reading fails midway, the archive warns that it may be incomplete. Where: Organização → LGPD. _(since 1.78.0)_

- **Report names the country** — The access report names the country's law; without review, it names no law and counts local holidays. (Portugal's art. 15 clauses in 1.74.0). Where: Organização → LGPD → relatório. _(since 1.35.0)_
- **Forget and export** — A request triggers cascading deletion through a worker; anonymization takes precedence over deletion. _(since 1.0.0)_

### Organização → Marca

- **Brand color for dark theme** — An optional field beside the primary color, like the existing logo field. If empty, nothing changes; if set, only the dark theme uses this color (emails and the light theme keep the primary color). In 1.79.0, the dark-mode contrast value began measuring this color—the one used by the button shown on screen. Where: Organização → Marca and Administração → Marca → "Cor da marca no tema escuro". _(since 1.79.0)_
- **Portuguese (Portugal) hint** — In Portugal, the Marca screen hint asks users to check "Denominação social" and refers to RGPD; the text is unchanged in Brazil. _(since 1.79.0)_
- **Large logos are resized** — Logos over 512 KB are cropped and reduced in the browser before upload. _(since 1.51.0)_

### Organização → Notificações

- **Notifications reach mobile devices** — Three notifications use push while the CRM is closed; the VAPID pair is generated during kit installation. Where: Organização → Notificações → push. _(since 1.57.0)_
- **Custom sound per notification** — Change the sound for a stage notification or request for a person, using MP3 or WAV. Where: Organização → Notificações → sons. _(since 1.57.0)_
- **Notification with the tab closed** — The browser shows a tray notification using the VAPID pair, which the kit creates during installation and updates and never replaces; outside the kit, generate it manually. Where: Organização → Notificações → push. _(since 1.8.0)_

### Organização → Organização
- **Art. 15 clauses configured in the UI** — For organizations outside Brazil, the card under Configurações › Empresa fills clauses a), c), and d), which appear in the access report. Where: Organização → Organização. _(since 1.78.0)_

- **Portugal as a country** — The country selector offers Portugal, with NIF, +351 phone numbers, and RGPD deadlines. _(since 1.70.0)_
- **Media retention enforced** — Expired and orphaned files are removed from storage daily; the default is 365 days. (Toggle in 1.74.0; note attachments since 1.76.0). Where: Organização → Organização → retenção de mídia. _(since 1.53.0)_
- **Per-company menu** — The company chooses the menu scope; each person can only choose a narrower menu. Where: Organização → Organização → Menu lateral. _(since 1.42.0)_
- **Lisbon time zone** — Lisbon is available in the time-zone lists; the default remains São Paulo without changing existing settings. Where: Organização → Organização → fuso. _(since 1.41.0)_
- **Danger zone** — Delete company data by typing its name, with an audit record and without rebuilding configuration. Where: Organização → Organização → perigo. _(since 1.15.0)_
- **Company currency** — The organization gains a Currency field that applies to new and imported products. (Kwanza and Luanda in 1.35.0; euro in 1.42.0). Where: Organização → Organização → moeda. _(since 1.14.0)_

### Organização → Perfil

- **Spanish interface** — PT/ES appears at the top, during installation, and in the profile; dates follow the selected language. In 1.79.0, the fatal-error screen began appearing in Spanish (using "tú") for users whose browser is set to Spanish; Portuguese is unchanged. Where: Organização → Perfil → idioma. _(since 1.10.0)_

### Organização → Recursos opcionais

- **Optional-features screen** — One place lists everything that can be enabled or disabled, its state, and its Ajustar button. In 1.79.0, each row began showing the full path where the feature appears (and notes when it does not create a menu item); companies with a compact menu can now see an entry for each enabled feature. _(since 1.62.0)_

### Organização → Segurança

- **Second factor by role** — Require a second factor by role level, with a grace period from 0 to 30 days. _(since 1.70.0)_
- **Optional second factor** — An admin decides under Segurança; by default, it is not required for new users. _(since 1.4.0)_
- **Login with a second factor** — Administrators sign in with a password and an authenticator-app code. _(since 1.0.0)_

### Organização → Tags

- **Tag screen** — Tags gain a list showing their scope, with rename, merge, and transactional deletion. (Colors in 1.39.0). _(since 1.31.0)_

### Organização → Tipos de agendamento

- **Optional team calendar** — Limit agents to their own appointment calendars; by default, everyone keeps access to all calendars. _(since 1.41.0)_
- **Custom reminder text** — Each type gets a message with a name, title, date, time, and address. Where: Organização → Tipos de agendamento → lembrete. _(since 1.38.0)_
- **Customers from appointments** — A rule tags anyone with an appointment as a customer and records the date and pipeline. Where: Organização → Tipos de agendamento → clientes. _(since 1.28.0)_
- **Multiple reminders** — A type gains an E de novo option for up to three additional notifications. Where: Organização → Tipos de agendamento → lembrete. _(since 1.25.0)_
- **Close a calendar day** — Close a day under Configurações without creating a fake appointment. Where: Organização → Tipos de agendamento → fechar dia. _(since 1.22.0)_
- **Appointment reminder** — A type gains a reminder with a delay in minutes, and the list shows who has it enabled. In 1.79.0, a reminder is no longer marked as sent when the channel cannot deliver it: outside the 24-hour window it tries another channel and, if none is available, retries in the next run. Where: Organização → Tipos de agendamento → aviso. _(since 1.18.0)_

### Other

- **Update screen links to the log** — Below the conflict summary, the screen points to the server's .update.log file. _(since 1.63.0)_
- **Update button moved to the top** — Atualizar agora now appears above the O que muda list on the screen. _(since 1.45.0)_
- **Conflicts counted on screen** — The update screen counts database migrations and points to .update.log when a conflict occurs. _(since 1.35.0)_
- **Update through the UI** — The owner sees the version in the footer and can update with a backup and estimated duration. _(since 1.1.0)_

### Entry screen (outside the menu)

- **Show password and strength** — Login and registration let users reveal the password; registration shows its strength without changing the rules. _(since 1.62.0)_
- **Login logo up to 80 px high** — The brand logo on access screens respects the file's height up to 80 px. _(since 1.61.0)_
- **Sign in with Google** — The button signs in or creates an account and respects invitations, blocks, and second-factor requirements. _(since 1.42.0)_
- **Access screens detect the browser language** — Login and account registration use the browser language before falling back to the default. _(since 1.30.0)_
- **Brand symbol** — Without white-label branding, the menu and login show a logo instead of text. _(since 1.19.0)_
- **Complete signup without a company** — Users who confirm their email without a company are taken to a screen that completes signup. _(since 1.14.0)_
