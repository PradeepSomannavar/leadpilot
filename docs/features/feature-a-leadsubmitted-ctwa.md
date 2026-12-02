# Feature A — LeadSubmitted per click CTWA received

## Product status and decision

This contribution branch ports Feature A to the official `main` from the checkpoint
[`eacc82d232d6c3e9a6b21b2c73713c112fbf6857`](https://github.com/oianmaxdev/DeskcommCRM/commit/eacc82d232d6c3e9a6b21b2c73713c112fbf6857)
from the fork. The functional behavior was approved in SHA
[`4d76349977ed5196a90c00722c240ae4764af747`](https://github.com/oianmaxdev/DeskcommCRM/commit/4d76349977ed5196a90c00722c240ae4764af747).
The textual correction of the brand and translations is in the commit
[`e85f6abfb585f30d42259361503cc557f6113870`](https://github.com/oianmaxdev/DeskcommCRM/commit/e85f6abfb585f30d42259361503cc557f6113870),
with 73 targeted tests passed on the fork. **The gates of this ported branch still need to be
executed; the fork evidence does not replace them.**

**Feature A ends at A1. A2 has been cancelled.** Purchase, QualifiedLead and MetaEtapa maintain the
first-touch attribution. There was no merge into the official `main`, deployment or actual acceptance from Meta.

## Problem and functional rule

A contact can return through different Click-to-WhatsApp (CTWA) ads without creating another card.
Linking `LeadSubmitted` to the birth of the lead loses these new clicks; create a card by click
would duplicate commercial work. A1 records each valid CTWA click received on a message
inbound and creates an opportunity to send the card independently, preserving the first touch.

- **Clicking and opening WhatsApp are not enough.** Conversion depends on an inbound message
  effectively received with reliable `ctwa_clid` on channel evidence.
- New contact, existing contact, and open lead contact can produce `LeadSubmitted` for
  **different clicks**, without generating additional cards because of the click.
- The same `ctwa_clid` in the same organization identifies a single opportunity. Re-delivery of
  webhook, post messages, concurrency and retry do not create another `event_id`.
- `source_id`/`ad_id` identifies the ad, **does not** replace `ctwa_clid`. Organic message,
  origin `post` and causal proof provided by the customer do not make the click eligible. The parser
  current also accepts `ctwa_clid` when `sourceType` is absent; this compatibility was
  covered in synthetic E2E, but the actual CTWA origin still needs to be verified.
- The per-organization switch starts off. The capture uses the bank's clock and saves the instant
  activation; click prior to activation, during deactivation or from a previous activation
  is not sent after reactivation. The consumer checks activation before starting POST. One
  call already started may end after hanging up.

## Message path to sending log

1. The WAHA entry authenticates the webhook via the configured mechanism and deduplicates the message via
   `organization_id` and `external_id`. The parsers in
   [`lib/waha/atribuicao-de-anuncio.ts`](../../lib/waha/atribuicao-de-anuncio.ts) and
   [`lib/channels/atribuicao-de-anuncio-oficial.ts`](../../lib/channels/atribuicao-de-anuncio-oficial.ts)
   distinguish `ctwa_clid` from the ad ID. Ingestion writes anchor `meta_ctwa_message_v1`
   in the message metadata, as
   [`lib/leads/prova-meta-lead-submitted.ts`](../../lib/leads/prova-meta-lead-submitted.ts).
2. The trigger `trg_record_meta_ctwa_click`, created by
   [migration 0805](../../supabase/migrations/20261026191002_0805_meta_lead_por_clique.sql),
   inserts `meta_ctwa_click_dispatches` **in the message transaction**. The line preserves organization,
contact, first message, `ctwa_clid`, reliable instant, activation epoch and `event_id`.
   The identity cannot be reassociated by updating. Uniqueness by organization and
   `ctwa_clid` prevents a second registration; the line retains the ID of the first message even if the
   conversation is deleted and is cascaded when contact or organization is deleted.
   In a request from the holder, the contact is **anonymized**, not deleted: then whoever deletes his lines
   is the trigger for the turn of `is_anonymized`
   ([migration 0806](../../supabase/migrations/20261026191003_0806_clique_ctwa_some_na_anonimizacao.sql),
   decision doc 199). If Meta resends an old click from that person, it is counted again.
3. The message is output `message.received` by the bank mechanism. The dispatcher records
   [`conversoes.clique_meta`](../../lib/conversoes/clique-meta.handler.ts), which searches for the line in
   organization, validates the activation, makes a claim via RPC and sends it via
   [transport Meta](../../lib/plataformas-de-anuncio/meta/conversions.ts). The legacy consumer
   `lead.created` remains available for previous events and abstains when there is already a
   click line; there is no second sender for the same click.
4. The `event_id` is `<id da linha>:LeadSubmitted`. Claim with token and lease, settlement and resend
   use the RPCs `fn_claim_meta_ctwa_click`, `fn_settle_meta_ctwa_click` and
   `fn_solicitar_reenvio_meta_ctwa_click`. Transient failure schedules retry with the same identity.
   The function `fn_meta_ctwa_click_enviado_legado` queries the historical proof
   `meta_capi_lead_birth_v1` and prevents resending a click already marked `sent` in the previous ledger.
5. POST to Graph uses `/{dataset_id}/events`, `LeadSubmitted`, `action_source` message,
   `ctwa_clid` is the stable identity. Transport requires confirmation `events_received = 1`;
   this proves the API response, not the attribution of the conversion to a campaign. With
   `test_event_code`, the ledger becomes `skipped` (`evento_de_teste`), not `sent`.

A [migration 0803](../../supabase/migrations/20261026191000_0803_meta_lead_submitted_causal.sql)
introduced the birth causal proof and the legacy ledger. A
[migration 0804](../../supabase/migrations/20261026191001_0804_ativacao_meta_lead_por_org.sql)
introduced activation by organization. The [baseline](../../supabase/baseline.sql) contains the
idempotent appendages of the four changes. The 0805 brings `-- manifest:` in the SQL itself, RLS on,
grants restricted to `service_role` and explicit organization filters on the consumer. O
`supabase/migrations/MANIFEST.md` is historical and, according to current doctrine, **does not receive a new line**.

## Setup and operation

1. In **Settings → Conversions**, set up a direct connection Meta Organization Ads with
   own dataset and CAPI credential. For the message event, the account identity needs
   provide `page_id` **or** `whatsapp_business_account_id`. The capture must receive the
   Actual CTWA evidence via WhatsApp's channel.
2. An administrator of the active organization **Send LeadSubmitted by click CTWA to Meta** on
   same screen. The [action](../../app/actions/settings/definirLeadSubmittedCausal.ts) uses the
   session organization, RBAC, MFA when required, read-only support lock,
   [RPC with bank hours](../../supabase/migrations/20261026191001_0804_ativacao_meta_lead_por_org.sql)
   and audit `conversions.meta_lead_birth_updated`. Disabling this switch does not disconnect the connection
   Meta nor the other events.
3. The screen displays the [click history](../../lib/conversoes/historico-de-cliques.ts) and
   allows you to request authorized reprocessing. Check the situation in the ledger and the response from
   Meta before considering a submission complete. Do not use test code to account
   real conversions.

The WAHA product default remains unchanged. The signature requirement has been enabled in
QA causal scenario; it is not a global change of production configuration.

## Compatibility and limits

The new ledger is exclusive to `LeadSubmitted` per click. Purchase, QualifiedLead, MetaEtapa and
Google Ads continue in previous consumers and books. The contact and card assignment
remains on first touch; retries of old conversions do not change this touch. A rule of
step Meta can use the external name `LeadSubmitted`, but its identity and ledger remain
separate from the click causal event.

Redelivering WAHA from an already persisted `external_id` re-accelerates the event pipeline, but does not
reexecutes `aplicarEfeitosPosEntrada`. If the first delivery recorded the message and failed
before creating the card, redelivery alone does not recover this commercial birth. This
existing flow limitation was not expanded or corrected by this size.

The ledger records the opportunity when the message is persisted, including if the organization
is turned off; in this case the line is `skipped` and is not resent retroactively. Error
configuration read transient is not equivalent to deactivation and requests retry. It should not
interpret an HTTP 200 from the synthetic receiver as acceptance by Meta.

### Living System Checklist

1. Inbound: inbound message with CTWA anchor validated on ingestion WAHA or on the official channel.
2. Output: `conversoes.clique_meta` uses transport Meta; Ad failure does not block the message.
3. Registration: `message.received`, `meta_ctwa_click_dispatches` and key change audit.
4. Screen and port: history and key in **Settings → Conversions**.
5. Recovery: claim with lease, transient retry and authorized reprocessing request.
6. Configuration: independent switch per organization, off by default, and Meta direct connection.
7. Continuity: service and card follow their flows even if the conversion is not sent.
8. Return: status and reason of the ledger guide a new attempt or correction of the connection.
9. Live map: [ad conversions](../architecture/conversoes-de-anuncios.architecture.json).

## Synthetic evidence and work still pending

| Evidence | Result demonstrated | Limit |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [QA 39285916921](https://github.com/oianmaxdev/deskcomm-feature-a-qa/actions/runs/39285916921) | Three unitary shards, typecheck, build, E2E causal and regressions approved; Graph and synthetic WAHA, evidence acts encrypted | The aggregated job was red in the database gate due to a release dependency; do not count this run as bank approval |
| [QA 39307744735](https://github.com/oianmaxdev/deskcomm-feature-a-qa/actions/runs/39307744735) | A1 bank invariants in disposable PostgreSQL approved | Too many jobs were dismissed in this targeted execution |

Os dois runs usam o **mesmo SHA funcional `4d76349977ed5196a90c00722c240ae4764af747`**;
synthetic homologation is the combination of its effectively executed gates. THE
[causal spec](../../tests/e2e/meta-lead-submitted-causal.spec.ts), the
[click invariants](../../tests/invariants/meta-lead-por-clique.test.ts) and the
[regression tests](../../tests/e2e/conversoes-reprocessamento.spec.ts) are the starting point
for new validation after integration.

**Not yet proven:** true CTWA campaign click → provider payload →
message received → accepted by Meta and assigned in the Event Manager. There was no merge in
`main` official, deploy or use real data. In the history of the v1.73-based fork,
running the old application on the migrated schema and restoring the backup became
pending for an installation test. This port targets the current official `main`: your
installation and update compatibility must be proven again on the basis
integrated. Image rollback does not reverse migrations.

## Port status for upstream

The adaptation preserves the original @oianmaxdev commit and has been updated with the official `main`
`028b40c118af6346c759186a40a67bdcf3748b63` em branch isolada. As migrations
**0803 → 0804 → 0805** replace fork numbers 0617, 0618 and 0693 in this proposal;
**0806** applies the decision of LGPD from doc 199. The four proposals were renumbered in
10/26 after checking the names and stamps of the main and the 57 open PRs; the idempotent appendages are in the
[baseline](../../supabase/baseline.sql). The `supabase/migrations/MANIFEST.md` remains historic.
Input components preserve the ad record and other added metadata
at `main` after v1.73; the CTWA proof is added in the same message.

Access LGPD collects the owner's own clicks with an organization and contact filter,
stable key paging and high error if read fails. The copy includes the identifier
click, dates and shipping status; processing tokens and internal details do not
are collected. Those who do not have a click retain the previous format, without a new empty section.

Validation of **new ported code** still depends on types generated from a disposable Supabase, gates
static tests, baseline installation and update tests, RLS/grants, E2E with Graph in loopback
and review of the results of the official IC. The fork runs above are historical evidence of the rule
functional, not automatic approval of this integration. Comparison with open PRs must be
repeated before requesting review, as other work also changes the birth of the lead,
auditing and translations.

Proof with CTWA click of a true campaign and confirmation of acceptance and
attribution by Meta. No such validation should use real customer data without a
own controlled approval. Image rollback does not undo migrations.
