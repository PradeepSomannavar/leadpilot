# Features — Channels

This file covers connections, webhooks, integrations, and sending protections.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### Canais → Conexões

- **Schedule a pause** — A maintenance window pauses and resumes automatically: choose a start, end, and one or all connections. Messages received during the window are held and return to the queue when it resumes. Windows can be listed and canceled, but not edited yet. Where: Canais → Conexões → Agendar pausa. _(since 1.79.0)_
- **Templates with named parameters send again** — Official WhatsApp templates with named parameters (parameter_format NAMED) can again be sent through the Inbox and API without the meta_100 error or reconfiguration. Where: Canais → Conexões → Modelos. _(since 1.79.0)_
- **Pause and resume all** — Central de Conexões gains bulk pause for all numbers, with a count. _(since 1.75.0)_
- **Unlink a social profile** — Remove orphaned channels and unlink the profile to switch accounts. Where: Canais → Conexões → Redes sociais. _(since 1.75.0)_
- **Pause channel button** — Each number gains Pausar and Retomar; a paused number does not appear in the inbox or send anything. _(since 1.74.0)_
- **Remove a social account from customer service** — Each account gains Remover do atendimento and Desconectar, with confirmation. Where: Canais → Conexões → Redes sociais. _(since 1.74.0)_
- **Phone contacts become CRM contacts** — A contact created in the WhatsApp app during coexistence is added to the CRM with a name. Where: Canais → Conexões → API oficial. _(since 1.72.0)_
- **Thinking time by number** — Each number gains four fields for how long the agent thinks before replying. Where: Canais → Conexões → Proteção de envio. _(since 1.67.0)_
- **Separate reply and broadcast windows** — Each number gains a reply window separate from its bulk-send window. Where: Canais → Conexões → Proteção de envio. _(since 1.66.0)_
- **Customer groups in chat** — Number groups appear in chat with a tag and their own queue, without AI replies. Where: Canais → Conexões → Grupos. _(since 1.61.0)_
- **Editable Graph templates** — Graph-channel templates gain Editar and Apagar for each language variant. Where: Canais → Conexões → Modelos. _(since 1.54.0)_
- **Editable templates with preview** — Intermediated-channel templates gain Editar, Apagar, and a preview, as in WhatsApp. Where: Canais → Conexões → Modelos. _(since 1.53.0)_
- **App replies in the CRM** — WhatsApp Business messages during coexistence appear as human replies. Where: Canais → Conexões → API oficial. _(since 1.49.0)_
- **Save a template link without sending** — A media template gains a field for saving a link directly, without sending it. Where: Canais → Conexões → Templates da Meta. _(since 1.46.0)_
- **Datafy templates in the UI** — The Datafy tab gains Modelos for syncing and creating approved templates. Where: Canais → Conexões → Modelos. _(since 1.44.0)_
- **Official channel through Datafy** — Connect an official number with a token; enable it using DATAFY_ENABLED in .env. _(since 1.43.0)_
- **Integration details** — The Para integrar panel shows the endpoint, IDs, and where to obtain the token. Where: Canais → Conexões → Para integrar. _(since 1.42.0)_
- **Official-channel label** — Official numbers show an API oficial label beside the name. _(since 1.42.0)_
- **Native social networks** — Conexões gains Redes sociais with Instagram and Facebook in the Inbox and AI paused. Where: Canais → Conexões → Redes sociais. _(since 1.41.0)_
- **Automatic official webhook** — Connecting subscribes to the Meta webhook and shows its status, reason, and retry option. Where: Canais → Conexões → oficial. _(since 1.36.0)_
- **Pair with a code** — Choose a QR code or a code entered on the phone; generating a code does not disconnect an active session. Where: Canais → Conexões → parear. _(since 1.36.0)_
- **WhatsApp voice with a warning** — Pair a second device after acknowledging the risk; turning it off truly disconnects it. (Chamar button in the header since 1.48.0). Where: Canais → Conexões → voz. _(since 1.19.0)_
- **Channel test mode** — Channels start in test mode with an allowlist; opening one requires confirmation. (Warning after 3 days without authorization in 1.39.0). Where: Canais → Conexões → teste. _(since 1.16.0)_
- **AI only for authorized sources** — By channel, AI is silent by default and only takes over eligible conversations. Where: Canais → Conexões → IA autorizada. _(since 1.14.0)_
- **Official setup warns first** — The screen explains the server configuration before requesting credentials from Meta. Where: Canais → Conexões → oficial. _(since 1.4.1)_
- **Sunday with AI** — Sunday is enabled by default; disable it per number under Proteção de envio. Where: Canais → Conexões → Proteção. _(since 1.4.0)_
- **Number age** — Specify the number's age to skip warm-up for established numbers. Where: Canais → Conexões → Proteção. _(since 1.2.0)_
- **Anti-ban protection** — Pace, cap, window, warm-up, and variation protect the number. Where: Canais → Conexões → Proteção de envio. _(since 1.0.0)_

### Canais → Nuvemshop

- **Nuvemshop store connected** — Store orders and customers enter the CRM without manual entry. (Outside the menu since 1.15.0; search only). _(since 1.0.0)_

### Canais → Webhooks
- **Time-based automation by pipeline and stage** — "Quando ficar N dias sem mensagem" and "Quando um lead ficar N dias na mesma etapa" gain pipeline and stage selectors, and saving in the UI no longer clears the selection. Where: Canais → Webhooks → regras. _(since 1.79.0)_
- **Custom form per source** — Each incoming source creates a form with additional questions (lists, checkboxes, numbers, currency amounts); it can be renamed, and answers are saved to the lead. Where: Canais → Webhooks → Fontes. _(since 1.78.0)_
- **Automation limited to one source** — New-contact automations can apply to only one incoming source. Where: Canais → Webhooks → regras. _(since 1.78.0)_

- **Form authorizes AI** — A form source can explicitly authorize AI for new contacts. Where: Canais → Webhooks → Fontes. _(since 1.76.0)_
- **Win/loss webhook** — Outgoing events gain triggers for wins, losses, reopening, and owner changes. _(since 1.71.0)_
- **Configure source HMAC in the UI** — Under Fontes → Assinatura HMAC, the secret is shown once and signatures become mandatory. Where: Canais → Webhooks → Fontes. _(since 1.70.0)_
- **Register a capture field** — Under Leads recebidos, a button registers a field from the submitted form on the lead. Where: Canais → Webhooks → Leads recebidos. _(since 1.70.0)_
- **Form fields in automations** — Messages accept field shortcuts, and pipeline fields become WhatsApp buttons. Where: Canais → Webhooks → ação de WhatsApp. _(since 1.70.0)_
- **Webhook with signed delivery** — The outgoing event includes a delivery ID, attempt number, timestamp, and signature, with verification instructions. Where: Canais → Webhooks → ação de webhook. _(since 1.58.0)_
- **Complete appointment webhook** — Calendar triggers include time, type, location, and deal; attendance and no-show also become triggers. _(since 1.53.0)_
- **Notify on a pipeline date** — An automation runs once N days before or after a deal date. Where: Canais → Webhooks → Nova automação. _(since 1.35.0)_
- **Birthday triggers a rule** — The trigger sends a WhatsApp message at 9 a.m. in the relevant time zone, once per person. Where: Canais → Webhooks → aniversário. _(since 1.25.0)_
- **Calendar triggers** — Four time-based triggers with filters for appointment type and contact tags. Where: Canais → Webhooks → gatilhos. _(since 1.23.0)_
- **Respondi becomes a lead** — The form creates a lead with answers on its record, and converts the phone number to Brazilian format. Where: Canais → Webhooks → fontes. _(since 1.6.0)_
- **Received leads on screen** — A tab lists who arrived, who was not added, and why, with a shortcut to the lead. Where: Canais → Webhooks → Leads recebidos. _(since 1.5.0)_
- **AI-written message** — An automation sends text from the published agent, with instructions about the data. Where: Canais → Webhooks → ação de IA. _(since 1.5.0)_
- **Form submission intake** — A public URL receives leads from a landing page or external tool. Where: Canais → Webhooks → Fontes. _(since 1.0.0)_
- **Rule waits for review** — An automation starts paused and acts only after approval. Where: Canais → Webhooks → regras. _(since 1.0.0)_
- **Outgoing request prevents network leaks** — The webhook resolves the destination address before sending anything. Where: Canais → Webhooks → saída. _(since 1.0.0)_
