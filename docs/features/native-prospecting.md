# Native prospecting

In **CRM → Prospecting**, an administrator configures the Apify key, searches for companies by segment/region and queries commercial data. The adapter uses the same Actor Google Maps as existing flows. It doesn't rely on n8n or write to Airtable.

**Language.** The search and agent created by the campaign follow the organization's language (`organizations.locale`, `lib/prospecting/language.ts`). In Brazilian Portuguese, nothing changes: the search goes with `language: "pt-BR"` and the country Brazil. In Spanish, the search asks for data in Spanish (the rubro no longer appears as "Concessionaire") and does not specify the country in Brazil — the location entered is the one who tells you where to search ("Montevideo, Uruguay"); and the agent created by **Configure by conversation** is born instructed to converse in Spanish. Agents created before this change continue with the prompt they had: adjustment in the agent editor, if applicable.

The search is paid for by your Apify account balance: limit of up to 100 companies and a ceiling of US$0.50 to US$10 per execution. The quantity may be less. Enrichment consults commercial emails and website networks, without searching for individuals or decision-makers. Key encrypted by `fn_encrypt_oauth`, unavailable to browser roles. There is no mandatory key in `.env`.

### Search for Scavio instead of Apify

The organization can search for Google Maps companies via the Scavio API. Apify continues to be the provider for those who don't choose another, and choosing one organization doesn't change anything for the others.

1. Choose `scavio` from `organizations.settings.prospecting.provider`. This pick doesn't have a screen yet; today it is done by SQL in the database:

   ```sql
   update organizations
      set settings = coalesce(settings, '{}'::jsonb)
        || jsonb_build_object('prospecting',
             coalesce(settings->'prospecting', '{}'::jsonb) || '{"provider": "scavio"}'::jsonb)
    where id = '<id da organização>';
   ```

2. In **CRM → Prospecting**, save the Scavio key in the key field (the label still says "Apify Key"). The key is checked at `GET /api/v1/usage`, which does not use credit, and is encrypted like Apify's.

The search uses the same segment and location as the form and returns up to 20 companies per page; each page consumes a credit from the Scavio account, so a search for 100 companies uses a maximum of 5. It runs on the next tick of the scheduler, with no execution to follow. The $ cap and the "Get Rich with Business Emails and Networks" option are from Apify and do not apply here; the site evaluation and the preview remain the same. If a page after the first fails, the search is left with what was already found.

When switching providers, save the new provider's key again. Scavio refuses, without calling the network, a key that is not its own (Scavio's keys start with `sk_`), and a search initiated by Apify before the exchange stops with a warning instead of being read by Scavio.

### Own list (spreadsheet)

If you already have a list of companies (from a fair, from an association, from an old spreadsheet), you don't need to pay for a search: in **CRM → Prospecting**, in the "1. Find companies" card, open the **Use my spreadsheet** tab. This tab does not depend on the Apify key or any search provider.

- **File:** `.csv` or `.xlsx` (only the first tab), with up to **500 companies**. Use "Download template" to see the format.
- **Mandatory columns:** the company name (`empresa`, `nome`, `nome fantasia`, `razão social`…) and telephone number (`telefone`, `celular`, `whatsapp`…). Optional: `site`, `segmento`, `cidade` (or `endereço`), `email`, `instagram`/`facebook`/`linkedin`. Column names are valid with or without an accent, in upper or lower case, and also in Spanish.
- **Telephone:** Brazilian with area code, with or without mask, or international with `+`. A line without a valid telephone number, without a name or with a repeated telephone number in the file is rejected, and the screen shows the line number and the reason for you to correct it and send it again.
- **Where did this list come from?** is mandatory and is registered in the campaign, in case a holder asks where their data came from.
- **Those who are already CRM contacts are not addressed**, as in any campaign. Anyone who was already on your prospecting list also doesn't join again.
- **Sending the same file twice does not duplicate** the campaign or companies.
- **LGPD:** whoever was anonymized at the request of the holder does not return via spreadsheet, even if the telephone number is written differently.
- No approach starts at this stage: the spreadsheet becomes a campaign in preparation, and from then on it's the usual path (selection of companies, site evaluation, preview, agent, rhythm and queue).

### WhatsApp checked before the approach

**Optional module, turned off by default.** Whoever administers the server calls `/admin/sistema` › "Check WhatsApp in prospecting" (`MODULO_CONFERIR_WHATSAPP` at `platform_config`). The question goes out from the customer's number, to every phone found (including a draft that will never be released), at any time and without warming up a new number, at a pace that no one has measured against banning. When turned off, nothing is consulted, the list does not show a counter and the approach continues as before.

The phone number that the company published does not always have WhatsApp. With the module turned on, after the search, the automatic preparation asks WhatsApp, number by number, if it exists there (`check-exists` of WAHA, `lib/prospecting/whatsapp.ts`) — without sending any message. The question comes out through the campaign connection and only through it (if the campaign chose the official number, nothing is checked); before the connection is chosen, by any connected WAHA connection in the organization. A maximum of 15 numbers per minute, with 2 seconds between one and the other, because the customer's number is consulted.

- **It has WhatsApp:** the line shows "It has WhatsApp" and continues normally.
- **Without WhatsApp:** the company leaves the selection (it remains in the unmarked ones, with "Without WhatsApp", and the cashier does not return it), does not receive an AI preview and does not enter the queue; when starting, it goes to "Not addressed" with the reason "No WhatsApp in this number.". If it was already in the queue of a paused or running campaign, it leaves the queue for the same reason.
- **It's not the prefix that decides.** Measured in a real search: a landline had WhatsApp Business. Discarding landlines by prefix would lose that company.
- **WAHA off air doesn't rule anyone out:** the round stops without recording anything and tries again the next minute.
- **Without connection WAHA** (only official channel), nothing is checked and everything continues as before.

When there is at least one verdict, the list counter shows "WhatsApp checked: X of Y" and how many were left out. Each effective round goes into `api_audit_log` as `prospecting.whatsapp_checked`, with counts only.

## Campanha

After research, define agent, connection, pipeline, entry stage, qualified stage, offer, criteria, pace and actual reference for the legitimate interest assessment. The agent must be published, automatic, with the `crm_move_lead_stage` tool and access to the pipeline. It must serve the selected channel or be a member of the router with active continuity. The router can forward a subject change to another agent.

### Create an agent without leaving the campaign

**Set up by conversation** is the main way to prepare the campaign.
**Use existing agent** preserves manual selection and configuration.
Describe the objective in your words; the AI asks short questions about what is missing,
takes advantage of campaign data and proposes name, approach, qualification criteria,
connection and steps. You can continue chatting to correct the summary.
No need to choose tools or write a technical prompt.

The conversation uses the AI already configured in the CRM, through the same credentials mechanism,
budget and cost record. She only proposes: she does not receive writing tools,
does not create agents and does not send messages to contacts. IDs connection, pipeline and steps
are checked against the organization's actual resources.

The summary accompanies the conversation from the beginning, shows what has already been defined and what
still missing. Suggestions let you respond with one click. Progress is saved
in the campaign, separate from the configuration that starts the queue; two tabs cannot
silently overwrite each other. Save failed appears on the screen.

**Test as a client** prepares a paused draft and uses the same editor sandbox
of agents. The test does not publish, does not change routing, and does not send messages to
contacts. Writing tools are proposed, without execution. If the configuration
change, the previous test no longer represents the new draft.

The review card shows the approach, criteria, channel, and pipeline. **Publish and use agent**
is the confirmation that publishes the agent, prepares the commercial and
human transfer and selects it in the form, with access to the chosen pipeline.
He can receive conversations on the channel; the campaign continues awaiting command
separate **Start AI approaches**. **Advanced Settings** opens the existing editor.

When the channel uses a router, the agent is added without replacing the others.
Activate the continuity of the same agent, except for a change of subject or transfer,
requires an explicit choice on the review card; the AI cannot authorize this change.
Without a router, a channel served by another agent requires reusing the current agent
or configure routing, avoiding changing existing service without notice.
Failures maintain the campaign conversation and data. Repeat the same confirmation
recovers the previous creation without producing another agent. The configuration history
is resumed when reloading the page; it is not a customer conversation in Inbox.
Canceling a response stops the wait and propagates the cancellation to the AI call.
This does not guarantee refunds of tokens that the provider has already processed.

### Voice assistant

Agent editor offers **Voice Assistant**, with ElevenLabs setting
Agents. Integration is optional and uses the organization's ElevenLabs account. The key
is encrypted on the server; the browser only receives temporary authorization
for the test. Voice, language, first message and instructions can be revised.

The test uses your browser's microphone and audio. He does not initiate calls to customers
nor does it automatically connect the assistant to WhatsApp calls. The configuration of
voice and text agent publishing are independent actions. Later changes
in the text prompt need to be reviewed and saved in the voice configuration as well.

Activation separates the companies (those unchecked, those without a telephone number and those that are already CRM contacts are left as "Not approached") and queues the rest. **When the company enters the CRM it is a campaign choice** (`funnel_entry`, in "When the company enters the pipeline"): in **`on_send`** (the new campaign pattern) the contact, the business and the conversation only arise when the company is approached, and the pipeline only shows who was approached; in **`on_start`** (what it was before, and what a configuration written without the key continues to be) all this is born, for the entire queue, when starting. In both modes, creation uses existing handlers and is idempotent.

**Move the queue once it has started.** With the campaign **paused**, the operator marks and unmarks the companies that are still in the queue (`select_in_queue` in `POST /api/v1/prospecting`). Unmarking removes the queue from the queue `queued` and leaves it as "Not addressed", with the reason "Not selected by the operator."; Those who have already tried (`sending`, `sent`, `failed`) do not change. Dialing again returns only those who were removed by the operator: those who were rejected by the product (no phone number, contact that already existed) will not return. In `on_send` anything unchecked can return; at `on_start` only those who already have conversations return, because the company unbooked before starting never gained contact or business. In `on_start` the contact and business of the queued companies have already been created when starting and **remain in the pipeline** when they are unmarked: the product cannot hide or delete business, and unmarking only prevents sending. The screen hides the unchecked ones by default ("Show unchecked (N)"). **Delete unmarked** (`discard_unselected`, with confirmation, in draft or paused) deletes the search line that the operator removed and that never became a CRM record, and never the drop-down deletion line for LGPD; As the telephone number for these lines is what prevents the same company from reappearing as new in a future search, excluding it means accepting that it may return in another search. Deletion records in `api_audit_log` how many lines left. Phone numbers and company identifiers are unique per organization; previous contacts are preserved. An interrupted preparation must be resumed with the same configuration. The queue starts after one minute and sends only the first approach. Responses go through normal service; qualification requires the criteria defined by the operator and is only counted when the business stage changes. Finding a company does not mean qualifying them.

There is one active campaign per **number** (connection of WhatsApp), up to 50 attempts in 24 hours **per number**, and a minimum interval of five minutes per number. Two campaigns on different connections run at the same time; the second on the same number is rejected with `prospecting_channel_busy` and the name of the person occupying the connection (pausing the one that is running releases the number). The heating cap (`tetoDiarioDaEsteiraFria`) and range also count by number: attempting one number does not hold or consume the quota for another. Failures and uncertain submissions consume the limit. The number window, test mode, agent version, service closure, refusal, pause and human intervention remain active. Pausing stops new approaches; a transmission that has already started can complete.

### When exit is offered

The option to stop receiving ("reply STOP") is offered in the **first message by default** — the usual behavior. The campaign may delay the offer for the **2nd automatic message** to that person (`config.exit_offer = "second_message"`), chosen in the radio "When to offer the option to stop receiving". There is no 3rd mode: there would be more than one message to a stranger with no way out, held only by the instruction to the model (decision document 170). In delayed mode, the opening is not commercial: it only greets and confirms the contact, and the agent context brings the same instruction. The output is in the first automatic message after opening, only once (atomic reservation in `prospecting_candidates.exit_offered_at`); if the send fails, the count and buffer fall apart and the next message takes the output. If you return to the queue, the reservation remains, pointing to the saved message (`exit_offer_message_id`), which is then output with the footer; reprocessing the same message does not count again. If this message fails later (channel paused, organization suspended, test mode, channel refusal), a trigger in the database returns the count and reservation and writes `prospecting.exit_offer_withdrawn` to the audit, and the next message is the one that leads to the output. Blocking by "STOP" is valid from the first message in all modes, regardless of the footer — it lives in the ingestion, not in the supply.

**Prospecting days per connection.** The first approach only goes out on the days marked in **Connections › Sending protection › Prospecting days** (`channel_knobs.prospeccao_dias`, 0=Sunday … 6=Saturday), within the number's trigger window. Outside of the day, shipping is scheduled for the next opening, without attempts and without burning quota — the queue waits, it doesn't die. The days are suitable for prospecting: turning off Sunday in **Send on Sundays** shuts down the response and mass shooting on Sunday, but not the prospecting (and vice versa). New installation is born every day; Those who had Sunday off migrate with Mon to Sat, and the change of days goes to `api_audit_log` (`ai.pacing_knobs_updated`).

**Adjust the rhythm once started.** With the campaign **paused**, the administrator changes the limit per day (1 to 50) and the interval (5 to 1440 minutes) in **Edit rhythm**, next to **Resume queue**; the action is `adjust_pace` in `POST /api/v1/prospecting` (issue #2095). The new value is valid from the next shipment. Only these two fields change: connection, agent, pipeline, legal basis and campaign instructions remain fixed once started. The change enters `api_audit_log` with the previous rhythm and the new one.

**Contact Tags in the approach (spec 27).** The configuration step has **Contact Tags**, pre-populated with the search niche (up to 5). When approaching a company, the campaign records these labels in the contact before the first message, using the same combination as the `add_tag` action, and announces `contact.tag_added` when one is new. Thus, the skill with `any_tags` enters from the first response. Failure to record the label does not defeat the approach: it goes into the log and the company continues. Campaign without the key in the configuration does not record anything. The exchange once started is the action `adjust_tags` in `POST /api/v1/prospecting`, only with the campaign paused, closed to the token and audited with the previous and new list; it applies to contacts created from then on, and there is still no screen.

## Operation and recovery

- Scheduler calls `/api/v1/cron/prospecting` every minute, with internal secrecy. Update the scheduler image with the application. Under development, `pnpm dev:crons` includes the same route.
- Search without confirmation is never automatically repeated: check Apify's executions before starting another.
- Uncertain submission is not automatically resent. The result and Inbox link remain in the campaign for review.
- Sending error pauses the campaign. Resume after correcting the agent, connection or service; failed candidates remain under review.
- New extractions are started manually. There is no automatic reloading of lists or prompting for those who did not respond.

## Live system

Entrada: admin and search → `prospecting_campaigns/candidates`. Output: `createContactHandler`, `createLeadHandler`, `sendMessageHandler` and agent shift in Inbox. Commands issue `prospecting.changed`; registration and service maintain canonical activities. Results, errors and upcoming submissions appear in `/app/prospecting`, registered in the navigation catalog. The failure pauses the queue and requires review, and the result of the conversation changes the displayed state. Human and AI continuity uses the existing Inbox. Not responding does not automatically initiate new insistence; the operator reviews the history to decide the next step.

Mapa: `docs/architecture/native-prospecting.architecture.json`.

### Continuity Checklist: Setup and Voice

- **Entry and exit:** the administrator chats at `ProspectingAgentBuilder`; the session
belongs to the campaign and prepares a canonical version in `ai_agents/ai_agent_versions`.
`VoiceAssistantPanel` uses this agent to configure a private agent on ElevenLabs.
- **Registration and surface:** configuration routes use canonical auditing; operations
  voice changes record `ai_agent.updated` or `ai_agent.tested`, without credentials. Summary,
save, test result and failures appear in the respective panels.
- **Access and configuration:** Prospecting menu → Configure by conversation; Agents menu →
editor → Voice assistant. The draft also offers a direct link to this tab.
Missing key and failure to list voices have their own messages and actions.
- **Recovery:** session review prevents overwriting between tabs; attempts keep
the same identifier and distinguish prepare from publish. Uncertain remote creation
is reconciled by the persisted marker before accepting a new creation.
- **Human Continuity:** Paused test does not transfer contacts. The publication prepares
the canonical text agent handoff. The voice in this increment is a test session
in the browser, without tools, transfer or call to clients; does not open
demand in Inbox nor promises to carry out commercial actions.
- **Return and map:** conflict requires reloading state; provider error allows
correct and repeat the same attempt. Divergence from private configuration blocks
the voice test until new synchronization. The entrances and exits are shown on the map above.

### Anonymization and re-extraction

Canonical contact anonymization also clears phone, address, emails,
links and enrichment of the candidate and removes him from the queue. Pseudonymous tokens,
restricted to the server and never returned by the API, prevent reimporting the same
origin or telephone number in the organization. Deleting data in the search provider
follows the provider's own process.

The contact data export includes the origin, collected data and status of the contact.
approach to candidates linked to it, with the same scope as anonymization.
Does not include suppression tokens or internal shipping authorizations.
