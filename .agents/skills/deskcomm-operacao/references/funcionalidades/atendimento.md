# Features — Customer service

This file covers the conversation screen, calendar, radar, and notifications for agents.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### Atendimento → Agenda

- **Automatic time correction** — Rescheduling after a notification sends a correction explaining what changed, after a 2-minute delay. _(since 1.42.0)_
- **Calendar uses the company's time zone** — Everyone sees the week in the company's time zone, not their local clock. _(since 1.42.0)_
- **Appointment notification without Meet** — Sending an in-person or phone appointment includes the date, time, and time zone without a link. Where: Atendimento → Agenda → enviar. _(since 1.41.0)_
- **Resend meeting link** — The button becomes Enviar de novo and asks for confirmation; it is enabled only after the first send. Where: Atendimento → Agenda → link. _(since 1.41.0)_
- **Address and notes when scheduling** — A new appointment gains an address and notes, which were already sent to the calendar. Where: Atendimento → Agenda → novo. _(since 1.38.0)_
- **One customer field when scheduling** — Search and selection become a single field, including for appointments without a customer. Where: Atendimento → Agenda → novo. _(since 1.38.0)_
- **Address becomes a list** — The address field filters previously used rooms and saves new ones for future appointments. Where: Atendimento → Agenda → novo. _(since 1.38.0)_
- **Open a day in the calendar** — A block opens a day outside regular hours at selected times, with weekly recurrence. Where: Atendimento → Agenda → exceções. _(since 1.34.0)_
- **Confirm a request on screen** — The tab and details gain Confirmar so a decision can be made without waiting for the customer. Where: Atendimento → Agenda → confirmar. _(since 1.26.0)_
- **Schedule outside the grid** — A new appointment gains Outro horário so the team can schedule outside the normal grid. Where: Atendimento → Agenda → Outro horário. _(since 1.26.0)_
- **Reservation releases the slot** — A request without a decision releases the slot after the deadline, 24 hours by default. Where: Atendimento → Agenda → prazo. _(since 1.23.0)_
- **No-show becomes an alert** — A no-show without a reply after the configured period opens a no-show alert in Central. Where: Atendimento → Agenda → falta. _(since 1.20.0)_
- **Meet appointment delivery** — A Meet appointment creates a link, shows its status, and sends it with separate authorization. Where: Atendimento → Agenda → Meet. _(since 1.17.0)_
- **Google calendars** — Choose calendars that block availability, a writable destination, and reconciliation behavior. Where: Atendimento → Agenda → Google. _(since 1.17.0)_
- **Attendance and no-show in the calendar** — The team records attendance, no-shows, and cancellations; Central requests confirmation. Where: Atendimento → Agenda → presença. _(since 1.17.0)_
- **Appointment guest** — A new appointment gains a guest field with a response in the event. Where: Atendimento → Agenda → convidado. _(since 1.15.0)_
- **Clickable calendar grid** — Click to schedule, drag to reschedule with confirmation, and use the keyboard. Where: Atendimento → Agenda → grade. _(since 1.9.0)_
- **Calendar screen** — Types, grid, scheduling, and rescheduling with a reason; AI can check and schedule appointments. _(since 1.7.0)_

### Atendimento → Inbox
- **Document shows the original filename** — The received-document card shows the original filename, not just its extension. This applies to documents received after the update; older ones still show the extension. Where: Atendimento → Inbox → documento. _(since 1.79.0)_
- **Tapping a template button appears in the conversation** — A reply from someone tapping a template button (quick replies, button replies, or list replies) appears as text with the button name, and the AI can see it. Where: Atendimento → Inbox. _(since 1.79.0)_
- **Adjustable Inbox column widths** — Drag the divider between the conversation list and contact record on a tablet or laptop; the choice is saved in the browser, and a double-click restores the default. Where: Atendimento → Inbox → divisória. _(since 1.78.0)_
- **Approved-template preview when the window is closed** — In a conversation outside the 24-hour window, choosing an approved template shows its header, body, footer, and buttons, updating as you fill it in. Where: Atendimento → Inbox → modelo. _(since 1.78.0)_
- **Message notification reaches the owner** — An incoming-message notification goes to the assigned agent and admins; if there is no agent but an open deal, it goes to the owner and admins; without an owner, it goes to the whole team. _(since 1.78.0)_

- **Channel badge in the inbox** — The list and header show which channel each conversation came through, using the name configured in Conexões. _(since 1.77.0)_
- **@mention in a note** — Typing @ in an internal note lists agents and notifies only the selected person. Where: Atendimento → Inbox → nota interna. _(since 1.76.0)_
- **Mobile tab bar** — On mobile, fixed tabs go to Inbox, Funis, Agenda, Desempenho, and Mais; alerts move to the bottom. Where: Atendimento → Inbox → barra no celular. _(since 1.76.0)_
- **Video call in the conversation** — The header gains a video button that creates a Jitsi room and sends the link. Where: Atendimento → Inbox → botão Vídeo. _(since 1.76.0)_
- **Audio transcript in the bubble** — The transcript appears in the conversation bubble below the player. (Shows Transcrevendo while it is generated). _(since 1.70.0)_
- **Acervo box in the conversation** — The panel gains a box for asking questions about company materials, with excerpts and a chart. Where: Atendimento → Inbox → painel Acervo. _(since 1.62.0)_
- **Attachment in an internal note** — An internal note accepts an image, document, audio, or video for the team only. Where: Atendimento → Inbox → nota interna. _(since 1.62.0)_
- **Filter by multiple tags** — Filter by all (AND) or any (OR) tags in Inbox, Funis, and Contatos. Where: Atendimento → Inbox → filtro de etiqueta. _(since 1.62.0)_
- **Search within a conversation** — The magnifying glass searches messages on screen, highlights bubbles, and counts matches. Where: Atendimento → Inbox → lupa. _(since 1.56.0)_
- **Change stage from the conversation** — The panel gains a stage selector to advance the deal without leaving the conversation. Where: Atendimento → Inbox → Etapa do funil. _(since 1.53.0)_
- **Suggested draft expires** — An integration draft is deleted 30 days after expiry; the period is configurable in .env. Where: Atendimento → Inbox → rascunho. _(since 1.53.0)_
- **Direct conversation link** — The URL includes the ID; anyone with access can open the same conversation from the link. Where: Atendimento → Inbox → link. _(since 1.49.0)_
- **Edit and delete messages** — An agent can edit or delete their own sent message; a manager can hide and restore received messages. Where: Atendimento → Inbox → menu da mensagem. _(since 1.48.0)_
- **Location opens as a map** — A shared location arrives as a card that opens the point on a map. Where: Atendimento → Inbox → cartão de mapa. _(since 1.48.0)_
- **Transfer through another number** — Transferir gains a Número tab to continue with the same customer on another channel. Where: Atendimento → Inbox → Transferir. _(since 1.46.0)_
- **Enrichment in the conversation** — The panel shows the website, segment, and social profiles gathered during prospecting, with sources. Where: Atendimento → Inbox → painel. _(since 1.41.0)_
- **Channel logo in the conversation** — The list and header show the network's logo with the contact identity. Where: Atendimento → Inbox → logo. _(since 1.41.0)_
- **Handoff card in the thread** — The conversation shows why, attempts, and a notification with an Assumir e responder button. In 1.79.0, the thread scrolls to the bottom when the card arrives before the messages, and "Assumir e responder" is visible again when opening the conversation. Where: Atendimento → Inbox → cartão. _(since 1.38.0)_
- **Context when taking over** — The person taking over can read the reason and attempts; the notification closes and repeated attempts become an update. Where: Atendimento → Inbox → cartão. _(since 1.38.0)_
- **Novo Lead button** — The Lead button becomes Novo Lead; existing leads remain under Leads recentes. Where: Atendimento → Inbox → Novo Lead. _(since 1.31.0)_
- **Archive a conversation from the queue** — The conversation moves from the queue to Arquivadas and returns automatically if the customer writes. Where: Atendimento → Inbox → Arquivar. _(since 1.30.0)_
- **Call and answer in the CRM** — A Chamar button appears on the record; an incoming call rings the team, silences AI, and is counted in reports. Where: Atendimento → Inbox → Chamar. _(since 1.19.0)_
- **Bubble shows the sender** — Sent messages show Celular, IA, Você, or Atendente instead of only IA. Where: Atendimento → Inbox → balão. _(since 1.18.0)_
- **Request outside the conversation** — Closing differs from completing; the panel records the outcome, and reopening creates a request. Where: Atendimento → Inbox → demanda. _(since 1.17.0)_
- **Readable, collapsible Inbox** — Pill search, fixed rows, and collapsible groups that remember their state. _(since 1.14.0)_
- **Reply with a quote** — A reply is attached to the original; Contato becomes a clickable card. Where: Atendimento → Inbox → responder. _(since 1.4.0)_
- **Paste an image into chat** — Ctrl+V attaches the image directly to the reply field. Where: Atendimento → Inbox → composer. _(since 1.2.0)_
- **Three-panel Inbox** — List, conversation, and live data across multiple numbers through WAHA. _(since 1.0.0)_
- **Media with transcription** — A file opens through a temporary link, and audio becomes text in the conversation. Where: Atendimento → Inbox → mídia. _(since 1.0.0)_
- **STOP blocks automatically** — An incoming request to stop cuts off all messages to the contact. Where: Atendimento → Inbox → bloqueio. _(since 1.0.0)_
- **Queue with position** — People waiting can see their position, and rotation distributes work without an informal arrangement. Where: Atendimento → Inbox → Fila. _(since 1.0.0)_

### Atendimento → Radar

- **First-class requests** — Created on intake, shown on the panel, and tracked by Radar for a next step. Where: Atendimento → Radar → painel. _(since 1.2.0)_

### Outros

- **System on mobile** — The bar becomes a drawer, and buttons gain touch targets without horizontal scrolling. _(since 1.4.0)_
