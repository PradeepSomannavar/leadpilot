# Business field proposals from document

Destino: **core**. Human review of card data, authorization,
expiration and anonymization are CRM guarantees; the trip is just an example
of document. Source: #3316 and contribution by @webtecnica on #3471.

## Contract implemented

**CONFIRMED by code; measurements and limits in [QA report](../testing/propostas-de-campos-3476.md).**

- `crm_propose_lead_fields_from_document` receives `lead_id`, a `attachment_id`
  optional and up to 25 fields with textual value and excerpt. Requires `agent` and `mcp:write`.
  Reading the media is what the assistant already does in the conversation; attach to dossier
  does not trigger automatic extraction for this delivery.
- Only scope fields `negocio` of the current pipeline are eligible. Type, options and
  standards are checked before the proposal is created. The tool does not save the card.
- `GET /api/v1/leads/[id]/field-proposals` requires `viewer`, reads under RLS and displays
  only pending issues whose deadline has not yet expired. `LeadDossier` assemble
  `RevisaoDoDocumento` with current, proposed value, excerpt and attachment link when applicable.
- `POST /api/v1/leads/[id]/field-proposals/[pid]` requires `agent`. `accept` can
  take `valor` corrected; `dismiss` can take `motivo` of up to 300 characters.
  The confirmation revalidates the current pipeline and writes to port `updateLeadHandler`.
  Number already persisted in jsonb retains its scale; correction entered goes through
  text reader. Both remain subject to current field standards.
- Failed to save restores the proposal as pending. `ApiError` preserves code,
message and status; unexpected failure returns `internal_error`/500 in JSON with
  generic message, without copying the error content into the response.
- The proposal is created within seven days. Overdue decision returns 409 and no
  write on the card. Cron `contact-proposals-watcher` closes pending issues;
  Birth also releases the pending issue that blocked the same field.
- Proposal audit, acceptance and rejection saves metadata. `motivo_recusa` stay
  in the queue and is written, with excerpt and values, by the LGPD cascade in the links
  direct and `crm_lead_links`. Status and instant of the decision remain.

## Continuity and proof limits

Entrada: document already read by the assistant → tool MCP → queue. Output:
review in the dossier → `updateLeadHandler` → card fields and activity `lead_edited`.
Attachments output `document_attached`; Decision errors appear in the review itself.
The deadline is the mechanism for not accumulating indefinite pending issues.

Human feedback changes the confirmed value that the next calls read in the
card. Discard reason is saved, but **no learning consumer
automatic of this reason has been implemented**; automatic adjustment of
prompt. The map is `docs/architecture/propostas-de-campos.architecture.json`.

The original 0772 was preserved: there is no way to say that no fork applied it.
0797 corrects the wording of the motif below and repeats the current body of the cascade,
with execution restricted to `service_role`. The baseline contains the same block.
0807 requires `WITH CHECK` a link with the visible business of the same organization
and clears the legacy motif from already anonymized contacts. The baseline only installs
the final policy, to not reopen the intermediate version during the update.

The report preserves the bench-directed evidence, types generated, and six cases
real from MCP/review/RBAC/competition. Acceptance before merge requires the five
mandatory checks of the final candidate; the previous capture is not attributed to the
later repair of unexpected error branch.
