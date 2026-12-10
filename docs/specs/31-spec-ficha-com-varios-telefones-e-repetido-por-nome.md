---
title: "Technical Spec 31 — The file stores several telephone numbers, and the repeated one also appears by name"
parent: 00-prd-master.md
type: spec
scope: contacts, merger, message reception, prospecting
status: draft
version: 0.3.0
owner: arquitetura
created_at: 2026-10-28
related:
  - 02-spec-customer-360.md
  - 26-spec-prospeccao-preenche-a-ficha.md
---

# Spec 31 — The record stores several telephone numbers, and the repeated one also appears by name

Status: **PROPOSAL**. The code cited is that of `main` in `f13d26f6b` (28/10/2026).
The state was measured that day, in a production installation: read-only queries,
always filtered by `organization_id`, in an organization that has 260 active contacts,
256 of them coming from prospecting.

## O problema, em duas frases

1. The same company enters the CRM with **two telephone numbers**: prospecting finds a number
(the landline, or the one on one of the company's pages at Google) and the person responds via another.
The plug only holds **one** phone, and that's why two plugs are created.
2. The **Duplicates** screen only combines records with the same phone number or the same email. The two
chips do not appear as repeated, and the screen also does not allow two chips to be joined
hand-picked. Whoever joins via the API loses the second number: the token that remains remains
her phone, and the next message from the absorbed number opens a **third** tab.

## What was measured

### In code

| # | Fact | Where |
|---|---|---|
| C1 | The only reasons for repeating are `"telefone" \| "email" \| "telefone_em_conflito"` | `lib/contacts/duplicados.ts`, like `MotivoDeDuplicidade` |
| C2 | The scan reads the oldest 2,000 contacts (`TETO_DE_VARREDURA = 2000`) and does not read similar names, websites, addresses or social networks | `app/api/v1/contacts/duplicates/route.ts` |
| C3 | The screen only shows the groups that the scan found. There is no search to choose another chip | `components/contacts/MergeDialog.tsx` (`GrupoDeDuplicados`) |
| C4 | The fusion API **already supports** a principal and 1 to 20 tokens chosen by id | `lib/schemas/contacts.ts`, `contactsMergeSchema`; `app/api/v1/contacts/merge/route.ts` (`requireRole("manager")`, audit `contact.merged`) |
| C5 | The merger inherits the absorbed telephone number **only if the main one does not have one**: `phone_number = coalesce(phone_number, v_telefone)`. And only the first one inherits, even if there are several absorbed | last definition of `fn_mesclar_contatos` in `supabase/baseline.sql` (find with `grep -n "FUNCTION public.fn_mesclar_contatos" supabase/baseline.sql` and use the last one) |
| C6 | The merger itself already solved the same problem for the WhatsApp (`waha_lid`) identifier. Her comment says: without inheriting, "the loser's WhatsApp is an orphan", because `fn_upsert_wa_contact` filters `is_merged_into is null` and would create a new record. For the **phone** inheritance does not happen | same function, comment before `select c.source_metadata->>'waha_lid' into v_lid` |
| C7 | The merger **does not join `custom_fields`**: what was on the absorbed record remains only on the tombstone | same function: `update public.contacts set` does not quote `custom_fields` |
| C8 | Whoever matches the incoming message looks for the phone number **only** at `contacts.phone_number` with live records | `fn_upsert_wa_contact` (last definition in the baseline); `lib/channels/contato-por-telefone.ts`; `lib/wacalls/events-bridge.ts`; `lib/voip/resolve-caller.ts` |
| C9 | Prospecting decides "this contact already exists in the CRM" also just by `contacts.phone_number` | `lib/prospecting/store.ts`, `triarCandidato` |
| C10 | A telephone belongs to at most one live record: index `uniq_contacts_org_phone` in `(organization_id, phone_number) where phone_number is not null and is_merged_into is null` | `supabase/baseline.sql` |
| C11 | There is no place for a second phone. `people` (B2B) does not have a telephone; `contact_field_proposals` is the AI proposal queue; `wa_identity`/`wa_lid` are generated columns, one per record | `git grep -n -E "additional_phone\|secondary_phone\|contact_phones" origin/main` returns nothing |
| C12 | What the prospect finds (website, email, networks, address, category) is at `prospecting_candidates.data`. The form receives only `campaign_id`, `place_id` and `maps_url` in `source_metadata` | `lib/prospecting/store.ts`, `criarPegadaDoCandidato` |
| C13 | Anonymize resets `phone_number` and `source_metadata` of the record | last definition of `fn_lgpd_cascade_redact_contact` in the baseline |
| C14 | The table `merge_queue` exists in the baseline with `status in ('pending','resolved','discarded')` and RLS for manager, and **nothing reads or writes it** | `git grep -n merge_queue origin/main -- app lib components hooks workers` only returns comments and `database.types.ts` |
| C15 | When finding the form, `fn_upsert_wa_contact` **overwrites** `source_metadata.waha_lid` with the identifier of the person who wrote it, and sending WhatsApp uses `wa_lid` before the telephone number (`resolveWahaChatId`). The conflict check only compares `phone_number` of the other records | `supabase/baseline.sql`, last `fn_upsert_wa_contact` (`update public.contacts set ... source_metadata = source_metadata \|\| ... 'waha_lid'`); `lib/waha/send.ts`, `resolveWahaChatId` |
| C16 | The fusion points to the record that has **all** foreign keys that reference `contacts`, taken from the catalog; what collides with a single index is absorbed and goes into `nao_repontado` | last `fn_mesclar_contatos`, step that reads `pg_constraint` |
| C17 | Reading `merge_queue` requires manager (`merge_queue_manager_select`); `prospecting_candidates` has no grant for `authenticated` (only `service_role`) | `supabase/baseline.sql` |
| C18 | Anonymization calculates phone numbers **only** for `phone_number`, and uses them to delete candidates from prospecting and group messages; export searches group messages only by main | last `fn_lgpd_cascade_redact_contact`; `fn_redigir_conversas_ao_anonimizar`; `lib/lgpd/export-collector.ts` |

### At the bank (an organization, 10/28/2026)

| # | Measurement | Result |
|---|---|---|
| B1 | Real pairs from the same company with two phones, checked by hand | **2**. Case 1: two prospecting records, with the same business name and different pages on Google. Case 2: the prospect spoke to the landline and the company responded via cell phone; the second record was born from WhatsApp with the name the company uses there ("Commercial - " + name) |
| B2 | Groups that "same address" would form | 7 groups, 15 tokens, **no** real pairs (rooms in the same commercial building) |
| B3 | Groups that "same social network" would form | 5 groups, 26 records, **none** real (`facebook.com/brand`, `bitly` and other generic addresses that the company website carries) |
| B4 | Groups that "same website domain" would form (without Instagram and Facebook) | 3 groups, 11 records, **none** real (`bit.ly`, directory sites) |
| B5 | Name similarity by trigrams (`pg_trgm`) | ≥ 0.5: 86 pairs; ≥ 0.6: 11 pairs. Case 1 has **less than 0.35**: the niche word weighs more than the name |
| B6 | "Shares 2 or more rare words" (rare = appears in up to 3 organization records; outside `de/da/do/e/dr/dra/...`) | 4 pairs, 1 real (case 1) |
| B7 | "A whole name, of 6 letters or more, is inside another" | 7 pairs, 1 real (case 2) |
| B8 | Data that prospecting has per candidate with a record (256) | address 249, website 152, network 88, email 26 |
| B9 | In case 1, one of the records has no website, address, network or email: what connects the two is **just the name** | — |

Reading the numbers: website, address and network **alone** do not indicate repeated (B2–B4: 0 of 52
chips). The name takes the two real cases (B6 + B7), but as a suggestion: 2 of 11 pairs. That's why
the name **suggests**, the other data **appears side by side** for those who decide, and joining is always
a person's decision.

## What changes

### PR A — The duplicate also appears by name, and can be added by hand (without migration)

1. **New reason `nome_parecido`** in duplicate scan. The name of each chip is first
   non-empty between `name`, `display_name` and `address_book_name` (the token born from WhatsApp can
   not have `name`). Scan today does not read `address_book_name`
   (`app/api/v1/contacts/duplicates/route.ts`, list of columns): starts reading. Normalizes case and accent and ignores linking words and titles (`de`, `da`,
   `do`, `das`, `dos`, `e`, `em`, `a`, `o`, `dr`, `dra`). A pair enters when:
   - the two names share **2 or more rare words** — rare = appears in **up to 3** cards
     swept (the ruler measures in B6; larger base gives fewer pairs, never more); or
   - a whole name, with 6 letters or more, appears **inside** the other (B7).

   The pair by name **does not appear** in the grouping of strong reasons (telephone, e-mail): it appears in a
   own section, **"Similar — check"**.
2. **The comparison shows the evidence**, side by side: name, telephone numbers, category, address, website,
   networks, Maps link, origin of the listing, conversations and business. The prospecting data comes from
   `prospecting_candidates`, which only `service_role` reads (C17): reading uses the client
   administrator, with `organization_id` from the session (never from the request), and only for ids that belong to
   this organization. **No** new grants are given to the table. Address, website and network **do not create**
   suggestion (B2–B4).
3. **"They are not the same company"** dismisses the pair, recorded in `merge_queue` (C14): `status =
   'discarded'`, `reason = 'nao_sao_a_mesma'`, `candidates` = the two ids **in ascending order**.
   - Only manager dismisses (as only manager joins), with `requireSupportWrite`, Zod and audit
     `contact.duplicate_dismissed` (new code at the end of `lib/audit/actions.ts`).
   - Idempotent: dismissing the same pair again, even at the same time, does not record a second
     line. No new index (this PR has no migration): the write checks and writes under lock for
     organization and peer.
   - Only pair `nome_parecido` can be waived; same phone and same email, no.
   - `candidates` does not have a foreign key. When reading, each dispensation ID is exchanged for the form
     live what he became (`is_merged_into`): after a merger, the layoff continues to apply
     for the pair.
   - Both ids must be session organization tokens; id of another organization → 404.
   - The layoff list is read by the server (admin client, filtered by organization
     session), because the reading policy requires a manager (C17): the dismissed pair disappears to
**all** roles that see the list.
4. **Add by hand, from the form.** "Add with another form": search by name or telephone number, open
   the same comparison and calls the `POST /api/v1/contacts/merge` that already exists (C4), with the
   confirmation that names who stays and who is absorbed. Role: manager.
5. It stays the same: `viewer` can **see** the list; the 2,000 ceiling and `varreu_tudo` warning remain.

### PR C — Spec 26 (prospect fills in the form)

Already written in `docs/specs/26-spec-prospeccao-preenche-a-ficha.md`. Enter between A and B: with website,
networks and email in the form, the comparison is more complete, and PR B preserves these fields in the
merger (item B5).

### PR B — The card stores several phones, each with its own type (with migration)

1. **Extra telephones, with type.** The record continues with **a main telephone**
   (`contacts.phone_number`, which today's consumers continue to read without changing) and gains a
   list of **extra phones**, in a new tenant-aware table (`organization_id not null`, RLS
   `tenant_isolation_<tabela>_all`, cascade from contact). Every number — the main one and each
   extra — takes:
   - **type**: `fixo`, `celular` or `outro` (`text` + `CHECK`);
   - **WhatsApp**: `sim`, `nao` or `nao_sei` (`text` + `CHECK`) — separate from the type, because
     cell phones do not always have WhatsApp and there are landlines with WhatsApp Business;
   - no extra: optional free label, origin (`manual`, `fusao`, `importacao`, `prospeccao`,
     `whatsapp`), the identifier of the WhatsApp of that number when there is (`lid`) and when it entered.

   The principal gains the **two** columns (type and WhatsApp), nullable, in `contacts`.

   **Automatic completion**, in the bank (valid for every writer today without changing any), and
   always editable by the person. Only for `+55` with 12 or 13 digits; otherwise → `outro`:
   - 13 digits, first digit after DDD `9` → `celular`;
   - 12 digits, first digit after DDD `6`–`9` → `celular` (old spelling, without the ninth
     digit — the same reading as `fn_upsert_wa_contact`); `2`–`5` → `fixo`.
   - When the number changes, type and WhatsApp are recalculated; when the person edits type or
     WhatsApp, its value remains until the number changes.
   - Message **received** (not `fromMe`) by channel WhatsApp from number → `WhatsApp = sim`.
     No signal → `nao_sei`.

   **Migration (generic, without tenant id):** the principal of every token gains the type according to the rule
   above, and `WhatsApp = sim` when the token has at least one message received (not `fromMe`) in
   channel talk WhatsApp (WAHA or Meta WhatsApp); else `nao_sei`. Filling **no**
   change the `updated_at` of the cards (the order of the lists cannot change).
2. **A number, a live token.** Among the **live** tokens (`is_merged_into is null`) of the same
   organization, a number — compared by variants with and without the ninth digit — is main **or**
   extra of **one** chip only. Tombstone doesn't count (the fusion leaves the `phone_number` in the absorbed).
   - Value for **every** writer of `phone_number` and extra: contact PATCH/POST,
     `fn_upsert_wa_contact` (including insert), Zernio ingestion and Meta, cron `contact-phones`,
     imports, prospecting, cell phone calendar, `fn_mesclar_contatos`.
   - Guaranteed at the bank, locked by organization and by the **canonical form** of the number
     (`canonicalPhoneBR` / the variants of `phoneLookupVariants`, in `lib/channels/phone-variants`),
     so that two recordings at the same time — even in different spellings — do not pass both.
   - Today the index compares the exact text (C10), and there are already "twin" pairs (the same number with and
     without the ninth digit; `idsDoContatoEGemeos` in `lib/channels/contato-por-telefone.ts`). A
     migration **does not** correct or reject them: the rule applies to new recordings; the couples who already
     exist appear in Duplicates for the reason `telefone`, which already compares using the canonical form.
   - The identifier of WhatsApp (`lid`) follows the same rule: a `lid` is from a single live token,
     be it the card or an extra one.
   - Refusal uses the code **23505** (`unique_violation`), the same as `uniq_contacts_org_phone`
     (C10): this is what `fn_upsert_wa_contact` and the routes already deal with (409 in the API, new search in the
     ingestion).
3. **The arriving message also searches the extras**, in this order: `lid` (the one on the record **and** the one on the
   extras) → main → extra, with variants of the ninth digit. When the token is found **by
   extra**:
   - the `wa_lid`/`waha_lid` of the main **is not** overwritten (C15); the identifier of who
     wrote is kept with the extra;
   - the number is not promoted to main, nor saved again as an extra;
   - the conflict check starts to look at the main **and** extras of the other records: number that
     already from another living record it becomes `telefone_em_conflito`, like today.

   It applies to all points that match or decide "already exists" over the phone:
   `fn_upsert_wa_contact`; `lib/channels/contato-por-telefone.ts`; `lib/wacalls/events-bridge.ts`;
   `lib/voip/resolve-caller.ts`; `lib/agent-engine/edge/crm/session-reconciler.ts`;
   `lib/prospecting/store.ts` (`triarCandidato`); `lib/contacts/agenda-do-celular.ts`;
   `app/api/v1/contacts/import/route.ts`; `app/api/v1/leads/import/route.ts`;
   `lib/crm-b2b/import-process.ts`; `components/inbox/DashboardStartConversation.tsx`;
   `app/api/v1/cron/task-reminder/route.ts` (which today doesn't even filter `is_merged_into`). And the search for
   telephone at `app/api/v1/contacts/_handler.ts`, `app/api/v1/conversations/_handler.ts` and
   `app/api/v1/ai/followups/queue/route.ts`.
4. **Where does the response go.** Today the sending uses the `wa_lid` on the form and, without it, the telephone number
   main (`resolveWahaChatId`, C15). With two numbers on the same chip, this would answer in
   wrong number. The new rule:
   - **WAHA:** the reply in a conversation goes to the address of the **last message received** (not
     `fromMe`) from that conversation. The address is already recorded in the message itself: the
     `external_id` of the received brings the chat (`chatIdFromWaMessageId`, used today by
     `enderecoDaMensagem` in `lib/channels/adapters/waha.ts`). Nothing new is saved. No message
     received in the conversation, or with her number out of the record → today's rule (`wa_lid`, then
     main). `@lid` does not provide a number to compare and remains valid.
   - You need to follow this rule, **all equal**: `lib/waha/send.ts` (`resolveWahaChatId`),
     `lib/ai/runtime/agent.ts`, `app/api/v1/messages/_handler.ts`, `app/api/v1/messages/[id]/route.ts`,
     `lib/messaging/presenca.ts` and forwarding `lib/agent-engine/edge/crm/session-reconciler.ts`
     (which today copies the rule and says that both must remain the same). `cron/contact-avatars`
     Follow the main section (the photo is from the file).
   - **Meta and Zernio:** continue as today (by the main). The conversation shows by which number the
     last message arrived; if it is an extra, it shows the warning "the answer comes out through the main" and the
     shortcut "Make main".
   - The conversation shows which number the answer will come to. **new** conversation, opened by
     operator, goes to main; to speak for another number, "Make main". Choose the
     number per message is excluded (see "Outside this spec").
5. **The merge saves the numbers and fields.**
   - **Before** the reissue of the catalog (C16), the merger erases the extras from the absorption that repeat
     a number (or `lid`) that the remaining token already has. The rest go through the repointing. So the
repeated does not fall into `unique_violation` of the loop and is not counted in `nao_repontado` — it is not
     lost record, it's the same number.
   - The main of each absorbed becomes an extra part of the token that remains (origin `fusao`), **with** type,
     WhatsApp and her `lid` (`source_metadata.waha_lid`), unless it is already on the record.
   - If the remaining token **doesn't have** a principal: the principal of the first one absorbed (e.g.
     `created_at, id`, today's order) becomes the main one, with her `lid`; the others become extras.
   - Conflict checking with a third record looks at main, extras and `lid`.
   - `custom_fields` becomes inherited: key that does not exist in the record that remains; in key
     repeated wins the chip that remains, and between absorbed the first one wins (by `created_at, id`)
     (C7).
6. **"Make main"** exchanges an extra for the main one in a single operation: the old main becomes
   extra, taking like, WhatsApp and `lid`; the promoted extra takes his to the record. Extra
   added to a record **without** main becomes main. The principal cannot be removed
   while there are extras (first "Make main" in another).
7. **Screen and API.** The form shows "Telephones": each number with type, WhatsApp and label; add,
   edit type/WhatsApp/label, remove and "Make main". Paper `agent` or above, such as
   Contact PATCH (`app/api/v1/contacts/[id]/route.ts`, `requireRole("agent")`).
   - `GET /api/v1/contacts/{id}` returns `phone_type`, `phone_whatsapp` and `additional_phones`
     (`[{ phone_number, type, whatsapp, label, origin, created_at }]`).
   - Add, edit, remove and make main routes: Zod, `requireSupportWrite`, audit
     `contact.extra_phone_added`, `contact.extra_phone_updated`, `contact.extra_phone_removed`,
     `contact.primary_phone_changed` (at the end of `lib/audit/actions.ts`; **do not** reuse
     `contact.phone_added`, which is the event of `event_log` "the empty chip got a phone" from
     #3315 and has its own consumers).
   - New routes **do not** accept bearer, like `/api/v1/contacts/[id]` today
     (`lib/auth/public-paths.ts`): no new entry there.
   - No new webhook events. `contact.phone_added` (public event,
     `lib/schemas/webhooks.ts`) remains just for "the empty chip won the main".
8. **LGPD.** Anonymize deletes extras, their `lid`, type and WhatsApp. The variants of
   extras enter — read **before** erasing — in the three points that today only use the main one
   (C18): deleting candidates from prospecting, composing group messages and searching for messages
   export group. Holder export includes extras with type, WhatsApp, label and
   `lid` (next to the columns of the form that `lib/lgpd/export-collector.ts` already exports). The brand of
   `lgpd_marcas_de_apagamento` is also by telephone: one line to the main and one to each
   extra, recorded before the extras came out (migration 9241).
9. **IA.** `crm_get_contact` (`lib/mcp/tools/contacts.ts`) returns numbers with type and
   WhatsApp. The data proposal tool (`contact_field_proposals`) **doesn't** get a phone number
   extra in this spec.

Schema: new migration, idempotent appendage on `supabase/baseline.sql` and line `-- manifest:`.
New function in `public` with `revoke execute ... from public, anon`. The migration number comes from
`pnpm checar:colisao-de-migration`. Each PR takes its fragment at `.changes/`.

## Outside this spec (on purpose)

- Join automatically, without a person deciding. The fusion has no undo, and the name is right 2
  of 11 (B6, B7).
- Use address, website, or network as suggestion trigger (0 of 52, B2–B4).
- Send the same message to multiple numbers, or choose the number per message.
- Reply by the extra number on channels Meta and Zernio (follow the main one, with a warning on the screen).
- Email extra (same idea applies, but there is no measured case).
- Undo merge.

## How to prove it

**PR A**
- Unit (`lib/contacts/duplicados.ts`):
  - pair with 2 rare words in common enters; contained name enters; peer by name does not join the
    telephone group;
  - pair that only divides the niche word **does not** enter — the test assembles **4 or more** tokens with
    this word, so that it is not rare. **Sabotage:** exchange the rarity ruler for
    "any word" turns this test red;
  - file with `name` null and the name only in `display_name` enters the pair. **Sabotage:** read only
    `name` makes it red.
- Route:
  - dismiss without being a manager → 403;
  - dismiss twice, or with the pair reversed → 1 line only;
  - session from organization A dismissing token ids from organization B → 404 and no lines
    recorded. **Sabotage:** removing the organization filter turns it red;
  - par dismissed disappears from the list also for `viewer`. **Sabotage:** read `merge_queue` with the
    user session turns red.
- Screen (Playwright, bank of `baseline.sql`): two sheets with names like those in case 1 appear in
  "Similar — check"; "Join with another file" joins the two, and the two conversations are left in the same
  stayed.

**PR B**
- Bank (`tests/invariants`):
  - the record that remains has its own telephone number **and** `wa_lid`; the absorbed one had another number; after
    of the merger, a message with only the number of the absorbed company (without a lid) falls into the remaining form and **no**
    create new record. **Sabotage:** removing the "extra" step from the search turns it red. The same case
    via channels Meta and Zernio and via voice connection;
  - message for the extra does not change the `wa_lid` of the main one. **Sabotage:** re-overwrite
    makes it red;
  - the same number (also spelled without the ninth digit) as an extra two live tokens → 23505;
    as an extra to one and main to the other → 23505, in both orders; the tombstone number **no**
    blocks;
  - two competing recordings of the same number on different cards, one with and one without the ninth
    digit → one passes, the other 23505. **Sabotage:** locking on the exact text turns it red;
  - message only with `lid` (without phone number) from an already known extra gets noticed.
    **Sabotage:** searching for `lid` only in `contacts` turns it red;
  - fusion in which the token that remains **and** the one absorbed have their own `lid`: then, message with `lid`
    of the absorbed falls on the remaining chip. **Sabotage:** do not take the `lid` along with the extra leaves
    red;
  - fusion with repeated extra: `nao_repontado` = 0 and the repeated extra does not stay on the tombstone;
  - WAHA: the person writes for the extra; the response from the AI and the operator goes out to the extra's chat,
    and resending stuck messages as well. **Sabotage:** return sending to `wa_lid` of the form
    makes it red;
  - completing the migration does not change `updated_at` any form;
  - isolation of 2 organizations: the extra from A does not match messages from B;
  - anonymize deletes extras **and** deletes the prospecting candidate and group messages
married by the extra number. **Sabotage:** calculating the variants only of the main one leaves
    vermelho;
  - `custom_fields` inherited without overwriting the remaining record;
  - auto type: `+551533334444` → `fixo`, `+5515999998888` → `celular`, `+551599998888`
(old spelling) → `celular`, `+14155550100` → `outro`.
- Screen: add an extra `celular` with `WhatsApp = sim`, send a message via it (real receiver),
see it fall on the same chip and the answer comes out with the same number.

## Destino

**Core.** Telephone and plug fusion serve every niche; no extension can change the
message receipt. Ruler test: If no one uses extra phone, ordinary operation continues
equal, because the main one remains `contacts.phone_number`.

## Questions to the maintainer

1. The new search step for extras is within `fn_upsert_wa_contact`, or in a helper that all
do the points in item B3 call? The spec asks for the behavior, not the location.
2. Using `merge_queue` to save the dispensation (C14) is OK, or do you prefer a table
own?
