# Ad conversions via CRM

The causal sending of **LeadSubmitted per CTWA click received** from Feature A has
[contract, configuration, evidence and own limits](../features/feature-a-leadsubmitted-ctwa.md).
It does not replace Purchase or the Meta step event called `LeadSubmitted` described below.

## Operation

1. In **Settings → Conversions**, connect the platform that brought the contact. Exception: if the customer's conversation goes through an intermediated channel that already connects the Meta data set to the number (configured on the provider's own screen), the sale of a Meta contact can go through this channel when the organization **does not have** a direct connection with Meta — without token or dataset in the CRM — **and** turned on the **Send sales via conversation channel** switch on the same screen. The key is **off** (`organizations.settings.conversions.report_via_channel` absent = off): the amount, currency, customer telephone number and conversation are only sent to the channel provider when the company requests it. When turned off, not even the conversations are read and the sale remains pending `sem_conexao` as usual. Whoever has the direct connection (on, off or incomplete) follows it; the sale never goes both ways. What decides is the capacity `reportConversion` of the channel adapter (`lib/channels/conversao-pelo-canal.ts`), not the name of the provider.
2. Configure source capture. Direct advertisement to WhatsApp must provide the actual click identifier; the path Google uses `gclid`, `gbraid` or `wbraid` and references in the message. Website UTMs allows you to identify campaigns, but does not replace the identifier accepted by the Conversions API.
3. In the pipeline, mark the deal as won and fill in positive value and currency. Consumer `conversoes.venda` follows both `lead.won` and `lead.stage_changed`.
4. The screen shows accepted and pending sales. After correcting an issue, click **Check or Retry**. This command issues `ad_conversion.retry_requested`; does not repeat commercial events or winning notifications.

Temporary failures become visible and are tried again. In Data Manager, the protocol is in the sending record: subsequent passes consult this protocol, without repeating the ingestion. After 24 hours without completion, the pending issue requires manual consultation. Reprocess a pending issue with a query protocol again. Explicit processing rejection releases a retry after correcting the cause.

A successful HTTP response is not enough: Meta needs to confirm `events_received`; in the previous Google path, the per-item result must be present and without partial failure; in Data Manager, the query needs to confirm `SUCCESS`. This proves receipt/processing, **not** attribution to the campaign. Check your attribution in your ads manager.

Events sent with a test code from Meta are pending testing and do not increase the accepted sales counter. Disable the code and only report actual verified sales.

## Google: two connection ways

- Existing connections remain in the Google Ads API. The developer token is still required for this path.
- New authorizations use Data Manager. Use the same OAuth application configured at installation, enable the Data Manager API in the Google Cloud project, and authorize the `https://www.googleapis.com/auth/datamanager` scope. You don't need a developer token for this API.
- The screen offers **Authorize Google** new integration to explicitly migrate a previous connection. Account and action continue to be reported on the screen. The choice of API is part of the signed `state`; the callback writes the API along with the encrypted refresh token.
- The connection must have permission on the chosen account/action. If it is changed while there is a pending protocol, restore the original target to query that protocol. There is no automatic resending to another account.

Existing installation configuration: `GOOGLE_ADS_OAUTH_CLIENT_ID` and `GOOGLE_ADS_OAUTH_CLIENT_SECRET`; `GOOGLE_ADS_DEVELOPER_TOKEN` is specific to the previous path. There is no mandatory new variable.

Official sources consulted on 24/09/2026 UTC:

- [Import via Google Ads API](https://developers.google.com/google-ads/api/docs/conversions/upload-offline): `partial_failure=true` and inspection per item.
- [Access restrictions on old uploads](https://developers.google.com/google-ads/api/docs/deprecations): Historical eligibility depends on previous use of the resource.
- [Ingestion Data Manager](https://developers.google.com/data-manager/api/reference/rest/v1/events/ingest) and [protocol query](https://developers.google.com/data-manager/api/reference/rest/v1/requestStatus/retrieve).

## Scope of this delivery

Correction and evolution of the integration already distributed in the core. Reuses contacts, pipeline, events, and configuration per organization. It does not create another CRM or transform shipping into a requirement for service.

This delivery uses the source captured in the contact, the sales events `Purchase`, the configured steps from Google (`QualifiedLead` and `Etapa:<uuid>`, 0436), and the configured steps from Meta (`MetaEtapa:<uuid>`, 0524 — section below). Full web capture for Meta, attribution by new legacy customer journey, personal data-optimized conversions, and ROAS dashboards are separate evolutions. They are not announced as implemented.

## Capture Google and qualification per stage

CONFIRMED in this delivery code:

- **Source capture of Google Ads**, on the same screen, configure WhatsApp, message with `[ref:{token}]` and activate the address. It works before connecting the Conversions API.
- The website button must pass on the actual parameters received on the page: `gclid`, `gbraid` or `wbraid`. Copying just the fixed URL does not preserve these identifiers. Unresolved macros and invalid identifiers do not manufacture attribution; the visitor still receives the destination WhatsApp.
- Capture persists the types of identifiers and only UTMs allowed from the query. The short code is associated with the contact by existing intake. Removing the code from the message prevents this association.
- In **Google Ads → Qualified Lead (optional)**, choose an open stage and the ID of a conversion action other than purchase. The account and authorization are the same as the connection. Configure the action category and participation in optimization in Google Ads; CRM does not create or change these properties remotely.
- The rule starts off. Save does not cycle through old trades: only post-set moves are eligible. Batch drag and move use `lead.stage_changed`.
- Qualification sends once per deal, with no monetary value; purchase continues to require won business and positive value. Re-entry into the stage does not generate a second qualification. A new business is another conversion.
- `QualifiedLead` is the internal record name of Google, not an event sent to Meta. In Google, the chosen action defines the result. Meta has its own step rules (next section).

## Events per stage for Meta (0524)

- In **Settings › Conversions**, with the Meta connection configured, the card **What each step of the pipeline tells Meta** links, per open step, to a standard event: `LeadSubmitted`, `QualifiedLead`, `InitiateCheckout`, `AddToCart` or `ViewContent` (list in `lib/conversions/regras-meta.ts`, repeated in CHECK table). Gain is the purchase and loss is not conversion: neither appears there.
- Without direct connection, with the **Send sales via conversation channel** switch turned on and the conversation on a channel with the capacity `reportConversion`, the five events go out through the channel (`EVENTOS_DE_ETAPA_NO_CANAL` in `lib/conversions/regras-meta.ts`). `QualifiedLead` and `ViewContent` joined this list on 10/27/2026, when the channel provider started to accept them; before they were pending `evento_fora_do_canal`. To check out what the channel is sharing today: `grep -A8 'EVENTOS_DE_ETAPA_NO_CANAL = \[' lib/conversions/regras-meta.ts`.
- The consumer is `conversoes.etapa_meta` (`lib/conversions/etapa-meta.handler.ts`), at `lead.stage_changed` and `ad_conversion.retry_requested`. Sends once per deal, without value, and only when the contact is assigned to Meta (click-to-WhatsApp, or page with `utm_source` from Meta). Lead from Google or organic comes out as `etapa_sem_origem_meta`/`sem_atribuicao`, with no line in the ledger.
- The key in the ledger is `MetaEtapa:<uuid da etapa>`; the name that comes out in the thread is `ad_conversion_dispatches.meta_event_name`, and that is what the reprocessing uses — changing the event in the step later does not rename what has already been registered.
- Retroactivity lock: only movements after turning on the rule (or changing stage/event, or turning it back on) are sent. Test event code is valid for these events as for the purchase.
- The submission book keeps the original qualification date and action. Changing a rule does not change the action of already registered qualifications. To-do items show the event and allow you to reprocess it individually.
- The origin of the contact still follows the first ring; Purchases from returning customers via another campaign require source evolution by journey before asserting correct attribution in this scenario.

Contract sources Google: [identifiers and event Data Manager](https://developers.google.com/data-manager/api/reference/rest/v1/events/ingest), [event sending](https://developers.google.com/data-manager/api/devguides/events/send-events).

Migration 0402 preserves existing connections and private grants, adds click identifiers, optional step with FK consisting of organization and qualification snapshot. The previous resend RPC subscription remains compatible with purchases.

Pilot acceptance: first check real capture of the identifier and message; then move an eligible business to the chosen stage, check the qualification event and its diagnosis; finally win the business with value and check the purchase. Designate a single emitter per event when comparing with another tracker, avoiding double counting.

## Contracts and verification

Migration 0401 adds connection API and sending protocol, preserves existing RLS/grants and prevents demoting `sent` in a delayed execution. Reprocessing RPC is only executable by `service_role`; route requires administrator, MFA by canonical guard and blocks read-only support. Organization comes from the session. RPC uses locking in the registry and prevents two simultaneous pending requests.

- Units: `conversoes-entrega-confiavel`, `conversoes-de-anuncio`, `conversao-reprocessar-rota`, `google-ads-conversoes` and `google-ads-cartao-sem-credenciais`.
- Database: `tests/invariants/conversoes-reprocessamento-isolado.test.ts` and database/TypeScript vocabulary.
- Browser: `tests/e2e/conversoes-reprocessamento.spec.ts`, registered with CI. Requires Supabase location and app built. Does not actually call ad accounts.
- External pilot required before activating on an installation: actual click → message received → deal won → receipt/processing → diagnostics and attribution on the platform. Synthetic test events and credentials do not prove this external journey.

### Living System Checklist

1. Input: public capture Google configured at `_formCapturaDeUtm`, pipeline events and reprocess button.
2. Exit: `qualificacao.handler.ts` and `envio.handler.ts` use transport at `lib/plataformas-de-anuncio/`; without a direct connection to Meta and with the **Send sales via conversation channel** key turned on, `envio.handler.ts` uses the conversation channel when it has the `reportConversion` capability.
3. Registration: `ad_conversion_dispatches`, `event_log` and `ad_conversion.retry_requested` in the audit.
4. Screen: `/app/settings/conversoes`, origin, pending and next step.
5. Port: Existing navigation of Settings → Conversions.
6. Recovery: transient retry, protocol query and manual action after 24 hours.
7. Configuration: `_formGoogle` chooses step/action and `_formCapturaDeUtm` configures the destination; existing forms, explicit choice of new authorization and explanation when credentials are missing.
8. Continuity: gain by human or existing capabilities feeds the same consumer; Ad failure does not interfere with service.
9. Return: result changes the record and pending; manual order returns to the same consumer, with the same sales identity.
10. Map: `docs/architecture/conversoes-de-anuncios.architecture.json`.

## Script for the website (capture v1)

CONFIRMED in code: After saving and linking a capture, **Settings → Conversions → Script to install on website** offers a snippet to copy. Install once on each page, before closing `head`, keeping the normal WhatsApp links. The script domain comes from the open installation in the browser; does not contain keys or access tokens. The site must allow this domain in its scripting policy (CSP). On an HTTPS site, also use HTTPS when installing the CRM. If you change numbers or which captures are linked, copy the snippet again.

The file `public/rastreio/v1.js` is served anonymously, including Docker which already copies `public`. Valid Google identifiers choose capture Google; UTMs/fbclid without identifier Google use existing site capture. Does not configure Pixel or add web conversion delivery to Meta. Only modify links `wa.me`, `api.whatsapp.com/send`, `web.whatsapp.com/send` and `whatsapp://send` whose number corresponds to the chosen capture. Abbreviated links, iframes, shadow DOM and buttons that open WhatsApp by their own code require adaptation.

- The origin is maintained at `sessionStorage`, by site domain, installation and organization, for navigation in the same tab. There are no cookies and no persistence across devices/domains. A new explicit entry replaces the previous one, without mixing identifiers; invalid parameters do not recover an old click.
- `data-storage="none"` turns off reading and writing to storage: only the parameters of the current page are used. Locked storage does not prevent use on the current page. The installation must respect the site's storage choices; If loading is conditional on consent, include the script after this choice.
- `data-rastreio-ignorar` deletes a link. Elements added later are noted. Normal clicks, keyboard and new tab preserve native navigation; the script does not use `preventDefault`.
- Only permitted identifiers and campaign keys pass through; does not copy the entire query, cookies, form fields or the original button text. The final text and number are those saved in the CRM capture.
- Without usable source or without loading script, original links remain. Once a link points to capture, CRM availability is required. The short code is generated only on click, by the server; removing the code from the message prevents the marriage.
- Contact assignment continues on a first-touch basis. The origin of a new visit does not automatically change an already assigned contact.

Installation test: open the website with campaign parameters, navigate to another page, check the button's destination and send the message while holding `[ref:XXXXXX]`. Check the source of the contact before enabling real conversions. Automated browser testing uses synthetic campaign and intercepts WhatsApp; does not prove final attribution by an ad platform.

Living System Script Checklist: input = URL and saved captures; output = capture and reference routes in the message; record = existing click refs and contact origin; surface/configuration = script section in Conversions; continuity = normal message in service; failure = original link when script/source missing, with diagnostic script above; return = adjust configuration and repeat the test visit; map = site → script → capture → contact. The script does not change the person responsible, step or decision of the agent.

## Named links and site script

In **Settings → Conversions → Trackable Links**, an admin saves name,
international telephone number, message and origin. Each link has a public UUID; the route
`/api/v1/rastreio/[id]` resolves organization and telephone on persisted line. A link
inactive responds as unavailable. Editing preserves the same address; disable
preserves the history.

For the website, copy the generated snippet after saving. `data-link-id` selects the link and
`data-whatsapp` limits the buttons that will be changed. Use a single snippet per
number on the page, replacing the previous snippet of that number. The attributes
anteriores `data-org`, `data-google-whatsapp` e `data-meta-whatsapp` continuam
compatible. `data-storage="none"` and `data-rastreio-ignorar` are still available.

**Verify Installation** opens the site with a challenge in the URL fragment. The script
responds to the CRM via the browser's `postMessage`; CRM requires the window, origin,
expected nonce and UUID. There is no fetch from the server to an arbitrary URL. This proves
loading and button recognized at that moment, not delivering a conversion.
Domain redirection, blocked popup, or window separating policies
may prevent confirmation; the notice guides manual checking and does not state absence.

The code `[ref:...]` only makes the link when it arrives in a message from the visitor.
In Google, preserve gclid/gbraid/wbraid via auto-coding; the UTM suffix
is complementary. UTM without click identifier reports origin in CRM and does not create
paid identifier. Failed to persist click keeps WhatsApp without ref.

Metrics are aggregated by organization and link over refs **still retained**.
Clicks are recorded accesses (including repeated ones), contacts and deals are different
by link. Retention reduces counts; they are not lifetime totals or unique people.
The same person may appear on different links. Do not add up as a single audience.

Destino: **core**, evolution of the capture/conversions contract already distributed.
Without configuring links, common operation and legacy addresses remain intact.
Entrada: registration/script; output: refs → contact attribution → existing conversions.
Audit `ad_tracking_link.saved` appears in the audit history. Reading failures
appear in the tab; capture failures generate log without personal parameters and preserve
service. The operator adjusts/disables links from the same screen after observing results.
There is no automatic sending of messages when creating/testing links.
