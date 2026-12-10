---
title: "Technical Spec 30 — Prospecting from a spreadsheet (CSV or XLSX)"
parent: 00-prd-master.md
type: spec
scope: prospecting
status: draft
version: 0.1.0
owner: arquitetura
created_at: 2026-10-27
related:
  - 24-spec-enriquecimento-site-prospeccao.md
  - ../features/prospeccao-nativa.md
---

# Spec 30 — Prospecting from a spreadsheet

> Today the only gateway to prospecting is the **paid search on Google Maps** (Apify or
> provider configured). Those who already have their own list of companies — fairs, associations,
> from an old spreadsheet — you can't use it: you need to pay for a search and hope for the
> same companies appear. This spec adds a **second entry point**: the administrator
> uploads a `.csv` or `.xlsx`, and the spreadsheet becomes a draft campaign with the candidates already
> loaded, and from then on **everything is the path that already exists** (selection, audit of
> site, preview, agent, pace, queue, Inbox, LGPD). No new tables, no migrations,
> no new dependencies.

---

## 1. Measurements that support the spec

All redone on **2026-10-27, 20:59–21:03**, against `origin/main` = `f13d26f6b` and against the
official installation database (queries grouped by `organization_id`, counting only).

### 1.1 Actual use of prospecting (official)

| organization | campaigns | period | sent | in line | new | skipped |
|---|---|---|---|---|---|---|
| `043c9d27…` | 12 (1 ativa) | 03/10 → 27/10 | 72 | 34 | 27 | 35 |
| `59914589…` | 11 | 21/09 → 27/10 | 235 | 35 | 40 | 42 |

Reasons for skipping: "Not selected by operator." (31 + 31) and "No Brazilian phone
valid." (4 + 11). None skipped by "Contact already exists" in these Maps lists — in a list
This reason itself should be much more common (see §6, question 1).

### 1.2 Where the candidate is born today — a single point

`lib/prospecting/store.ts`, `synchronizeSearch` (lines ~209–300): for each provider item,
`normalizeProspect(item)` → `vereditoPuro(p.website)` (spec 24, non-mains phase) →

```sql
insert into prospecting_candidates(organization_id,campaign_id,place_id,phone,data)
values($1,$2,$3,$4,$5) on conflict do nothing
```

→ closes with `search_status='succeeded'`, `result_count`, `skipped_count` and **um**
`audit("prospecting.search_completed", {total, inseridos, duplicados, invalidos, classes_puras})`.

### 1.3 What the database already guarantees (baseline, appendix to 0369/0370/0506)

- `unique (organization_id, place_id)` and `unique index prospecting_phone_once_org (organization_id, phone) where phone is not null` → the same company/phone number **does not enter the organization twice**, regardless of which search it comes from.
- Trigger `prospecting_refuse_erased` → silent refusal (`return null`) who was anonymized, comparing HMAC from `place_id` **or** from the phone.
- Anonymization rewrites `place_id = 'redacted:'||id` and saves the HMAC of the original `place_id`.
- `prospecting_campaigns.search` is `jsonb` without CHECK; `unique (organization_id, request_id)` gives creation idempotence.
- RLS on, tables only for `service_role` (routes resolve to tenant and filter by hand).

### 1.4 What the rest of the conveyor belt reads from `search` and from `data`

| reader | reads | consequence for the spreadsheet |
|---|---|---|
| `opcoesDoPreparo(c.search)` (`lib/prospecting/preparation-options.ts`) | `avaliar_site`, `gerar_previa` | gravar as duas chaves na campanha importada |
| `previa-gerar.ts:91` | `search.niche ?? data.category` | ask for "public or segment" when importing |
| `agent-chat.ts:206` | `campaign.search` integer, as configuration wizard context | `origem: "planilha"` arrives at the assistant without change |
| `agent-chat.ts:162`, `agent-session.ts:114`, `activateCampaign` (`store.ts:670`) | exigem `search_status='succeeded'` | campanha importada nasce `succeeded` |
| worker (`worker.ts:679,709`) | just look `search_status in ('starting','running')` | imported campaign is never synchronized (without `run_id`) |
| `triarCandidato`, `criarPegadaDoCandidato` | `phone`, `data.name`, `data.key`, `data.maps_url` | `key` synthetic, `maps_url` null — already accepted |
| `normalizeProspectPhone` (`schema.ts`, **private**) | prospecting phone rule (#3080) | export and reuse; do not use `normalizaTelefone` of contacts (different rule → screening would refuse later) |

### 1.5 Spreadsheet reader that already exists

`lib/crm-b2b/spreadsheet.ts` → `parseImportFile(bytes, filename)`: CSV through `parseCsv`/`decodificarCsv`
from `lib/contacts/csv.ts` (RFC 4180, `;` from Excel, Latin-1) **and** XLSX from `fflate` (already in
`package.json`, `^0.8.3`), with unzipped XML ceiling against zip-bomb. There is no `xlsx`/SheetJS
in the purpose project (CVE-2023-30533 and CVE-2024-22363, see header by `lib/leads/spreadsheet.ts`).

Problema: the file lives in the **B2B module**, which may be turned off (`seModuloB2bDesligado`).
Prospecting is core; core should not import from within a module.

### 1.6 Search for parallel work

`gh search` at `melgarafael/DeskcommCRM` by "spreadsheet prospecting", "csv prospecting",
"import prospecting", "own prospecting list", "prospecting import", "prospecting xlsx"
(issues and PRs): **no results** on 10/27, 9pm.

---

## 2. Scope

**Inside:** create prospecting campaign from `.csv` or `.xlsx` (first tab), with
automatic column mapping, refused row reporting and the rest of the mat unchanged.

**Outside (on purpose):**
- Add lines to an existing campaign (each spreadsheet = one campaign; avoids messing with the started queue).
- `.xls` old binary, several tabs, formulas (the last value recorded by Excel is valid — current reader behavior).
- Approach anyone who is **already a CRM contact** (current screening rule preserved — see §6, question 1).
- Token/bearer (`dsk_…`): The route is session-only, like `reanalisar_site`.

---

## 3. Design

### 3.1 Neutral reader (refactor without behavior change)

- Move `parseImportFile`, `isCsvFilename`, `isXlsxFilename`, `IMPORT_MAX_BYTES` and the XLSX reader from `lib/crm-b2b/spreadsheet.ts` to **`lib/spreadsheet/read-file.ts`**.
- `lib/crm-b2b/spreadsheet.ts` starts **re-exporting** (maintains `suggestColumnMapping`/`applyMapping`, which are from the B2B domain). `lib/crm-b2b/spreadsheet.test.ts` remains green without editing.
- The line ceiling becomes a parameter (`maxLinhas`, default 2,000 = current behavior).

### 3.2 Domain: `lib/prospecting/spreadsheet.ts`

```ts
export const PLANILHA_MAX_LINHAS = 500;          // 10 dias no teto de 50/dia
export function lerPlanilhaDeProspeccao(sheet: SheetMatrix):
  { candidatos: { linha: number; prospect: Prospect }[];
    erros: { linha: number; telefone: string | null; codigo: MotivoDeExclusao; motivo: string;
             detalhe?: string }[];
    colunasIgnoradas: string[] }
```

> **Changes after reviewing #3724:** the candidate uploads the **spreadsheet line** and each refusal
> carries the reason **code** (`lib/prospecting/import-preview.ts`). Without both, the preview will not
> can tell *which* Excel line is already a CRM contact or group refusals by reason.

Recognized columns (comparison without accent and without box, same pattern as `lib/leads/spreadsheet.ts`;
includes Spanish forms):

| field `Prospect` | nicknames | mandatory |
|---|---|---|
| `name` | company, name, trade name, corporate name, business, name, company | yes |
| `phone` | telephone, cell phone, whatsapp, fone, phone, teléfono, móvil | yes |
| `website` | website, website, url, page, website | no |
| `category` | segment, category, branch, niche, red | no |
| `address` | address, city, place, direction | no |
| `emails` | email, email, mail | no (up to 5, separated by `,`/`;`) |
| `socials` | instagram, facebook, linkedin, networks | no (only `http(s)` via `safePublicLink`) |

Rules per line (refuse is the function — never kick):
- no name (< 2 characters, same ruler as `createLeadSchema`) → rejected "No company name.";
- blank phone → refused **"No phone."**; phone filled in that `normalizeProspectPhone`
  (now exported) not accepted → rejected **"Invalid phone number."** (there are two different fixes in the
  spreadsheet; a sentence only hid which of the two the line asks for);
- same phone number repeated **within the file** → the first one stays, the others are rejected for a reason
  "Telephone number repeated in spreadsheet." **and** `detalhe: "linha N"` (the detail is left out of the sentence because the
  screen translates the reason through the dictionary, and a sentence with a number inside is never there);
- `key` = `planilha:` + E.164 phone (stable: re-importing the same number hits `unique` and LGPD suppression trigger);
- `maps_url`, `rating`, `reviews` = `null`; texts cut within the same limits as `normalizeProspect`;
- line exceeding `PLANILHA_MAX_LINHAS` → entire file rejected with message (do not import "the first 500" silently).

File without name column **or** without phone column → file error, listing columns
found and names accepted.

### 3.3 Persistence: `importarPlanilha` at `lib/prospecting/store.ts`

Inside `withProspectingLock(pool, org, …)`, in a transaction:

1. `select` by `(organization_id, request_id)` → if it exists, returns the same campaign (idempotence; repeating the sending does not create another one).
2. `insert into prospecting_campaigns(organization_id, request_id, name, search, search_status, result_count, skipped_count)` with `search_status='succeeded'`, `run_id` null, and
   ```json
   { "origem": "importacao", "name": "...", "niche": "...",
     "linhas": 312, "origem_da_lista": "texto do operador",
     "avaliar_site": true, "gerar_previa": true }
   ```
   > **`origem` is `importacao`** (it was `planilha` in the draft of this spec, and this is how #3724
   > nomeia): what the mat reads is the fact that the list came from outside — csv or xlsx is a detail of the
   > file. The file name remains **outside** of the jsonb (may contain a person's name);
   > `arquivo_bytes` replaces the size without identifying anyone.
3. For each candidate, the **same** `insert … on conflict do nothing` as `synchronizeSearch`, with the same `vereditoPuro(website)` (spec 24).
4. **The classification runs BEFORE the insertion, inside the lock** (`previaDaPlanilha`): phone that is already
   CRM contact (`contacts` + `contact_phones`, in both spellings of the ninth digit) and telephone
   suppressed by LGPD (the SAME hmac as trigger `prospecting_refuse_erased`) do not actually turn
   candidate and return to the operator with the reason for each line. The database's trigger continues to be the
   second barrier — suppression cannot depend on the operator having clicked “check”.
   `result_count` = inserted; `skipped_count` = read lines that did not enter (those rejected from the
   spreadsheet, the ones crossed out here and the ones that `unique` refused in the reimport), the same account as the
   search does with `items.length - inserted`.

   > **Changes after the review of #3724:** the previous version of this spec said not to separate
   > "was already a contact" of "deleted at the owner's request" because `rowCount` of `on conflict` and the
   > `return null` from the trigger were indistinguishable. This remains true **for the insert** — but the
   > question can be answered before he does, and #3724 requires the written reason: to suppress someone in
   > silence is precisely what the operator cannot fail to see.

Extract the insertion loop from `synchronizeSearch` to a common function (`gravarCandidatos(db, org, campaignId, prospects)`) used by both paths, so as not to give rise to the second truth about "how a candidate enters".

`Campaign.search` becomes `SearchInput | BuscaDaPlanilha` (union type). `searchSchema`
(action entry `search`) **does not change**.

### 3.4 Route: `POST /api/v1/prospecting/importar` (multipart)

New file `app/api/v1/prospecting/importar/route.ts` (multipart does not fit in the JSON union of
`prospectingInputSchema`):

- `requireSupportWrite()` before any effect.
- Auth for **session**, role `admin` (same as `POST /api/v1/prospecting`). No entry at `lib/auth/public-paths.ts` (bearer is left out on purpose).
- `organization_id` from the authenticated context, never from the form.
- Fields: `file`, `request_id` (uuid), `name` (2–120), `niche` (2–120), `origem_da_lista` (3–500), `avaliar_site`, `gerar_previa` — validated by Zod (`importarPlanilhaSchema` in `lib/prospecting/schema.ts`).
- Size: `IMPORT_MAX_BYTES` (2 MB) before reading the entire body.
- Errors in the format `fail()`: `validation_failed` 422 (file/columns/rows), `conflict` 409 is never accurate (idempotent).
- `previa` (`"true"`/`"false"`, absent = import): with `true` the route **only checks** — returns
  `{ previa: true, entram, recusadas, total_recusadas, total_linhas, resumo, colunas_ignoradas }`,
  doesn't create a campaign, doesn't audit and doesn't write anything.
- Success `ok()` with `{ campaign_id, inseridos, ja_na_base, recusadas: [{linha, telefone, codigo, motivo, detalhe?}] (até 100), total_recusadas, total_linhas, resumo, colunas_ignoradas, repetida }`.
- `resumo` = count by reason (`sem_nome`, `sem_telefone`, `telefone_invalido`, `repetido_na_planilha`, `contato_do_crm`, `suprimido_lgpd`), with zeros present — the screen does not hide the column.
- `audit({ action: "prospecting.changed", metadata: { operation: "importar_planilha", arquivo_bytes, linhas, inseridos, ja_na_base, recusadas, motivos, classes_puras } })` — **no** file name or line data (file name may contain person name); `motivos` is a count per reason, enough to prove that the suppression worked.
- Emits `prospecting.changed` like the other actions (the screen already reacts to it).

### 3.5 Screen: `/app/prospecting`

On the card **"1. Find companies"**, two tabs: **Search Google Maps** (the current form,
intact) and **Use my spreadsheet**:

- Fields: file (`.csv,.xlsx`), campaign name, audience or segment, **"Where did this list come from?"** (required), the two site/preview audit boxes (same text and same default as the current ones).
- Fixed text below: "Accepts .csv or .xlsx (first tab), up to 500 companies. Mandatory columns: company name and telephone number. Anyone who is already a CRM contact is not approached. No approach starts at this stage."
- Link "Download template" → CSV generated in the browser with header `empresa;telefone;site;segmento;cidade;email;instagram` and a dummy example line.
- **Does not depend on the provider key**: the spreadsheet tab is enabled with `configured=false` (today the search button uses `disabled={!data?.configured}`).
- Button **"Check the list before importing"** next to the import button: calls the same route with
  `previa=true` and shows "N enter · M are left out" with the list of lines and reasons, without creating
  campaign ("Nothing has been imported yet: the conference does not create a campaign").
- After sending: summary on the screen ("312 lines · 280 entered · 32 left out") and the
  list of those left out with line, reason and — in the repeated telephone number — the line of the first
  occurrence. The campaign appears in "Your campaigns" with the label **"Spreadsheet"** in place of the search status.
- New strings in `lib/i18n/dicionario.ts` (es) and `lib/i18n/translations/*.json`, like the current ones.

### 3.6 Agent context

`lib/prospecting/context.ts` says "A company found in the search is not yet a customer
qualified.” Change this to "A business on the campaign list is not yet a qualified customer."
(goes both ways; no other changes to the prompt).

---

## 4. LGPD

- The legal basis remains the same as the campaign (`legal_basis_ref`, mandatory in `start`) and goes to `contacts.consent.legitimate_interest` along the current path.
- **"Where did this list come from?"** is mandatory when importing, it is at `search.origem_da_lista`. The holder's export already delivers `campaign_id` and `place_id` (`planilha:…` says it came from his own list); Also returning the text of `origem_da_lista` in the export is for a next PR (touches the projection of LGPD and its surroundings).
- Depression: whoever was anonymized does not return via spreadsheet (HMAC of the phone in the existing trigger — covered by the invariant `tests/invariants/lgpd-covers-prospecting-for-existing-contacts.test.ts`; add a case with `place_id` `planilha:`).
- Opt-out "STOP", trigger window, prospecting days, 50/24 h, minimum interval of 5 min: **unchanged** — the queue does not know where the candidate came from.

---

## 5. Tests (the verdict is the fork CI)

| test | proof | sabotage that needs to turn you red |
|---|---|---|
| `lib/spreadsheet/read-file.test.ts` (+ `crm-b2b/spreadsheet.test.ts` unchanged) | the refactor doesn't change CSV/XLSX/zip-bomba | change the XML ceiling |
| `lib/prospecting/spreadsheet.test.ts` | nicknames pt/es, telephone number 10/11 digits/+351, repeated in the file, no name, > 500 lines, missing columns | accept phone `null`; do not refuse the repeated |
| `lib/prospecting/schema.test.ts` (or the existing `telefone-estrangeiro.test.ts`) | `normalizeProspectPhone` exported with the same ruler | — |
| `app/api/v1/prospecting/importar/route.test.ts` | 401 no session; 403 for `manager`; bearer refused; `requireSupportWrite`; 422 file; even `request_id` returns the same campaign; `audit` called once without file name | remove the `organization_id` filter |
| isolation invariant (2 tenants) | org A's spreadsheet does not create a candidate in B; phone that is already a candidate in B **enters** in A | — |
| invariant LGPD (new case) | anonymized phone is refused upon import | remove trigger |
| `tests/unit/navigation-completeness.test.ts` | no new door (the screen is the same) | — |
| E2E (Playwright, `baseline.sql` fresh bench, **no** Apify key) | admin uploads CSV of 5 lines (1 without phone, 1 repeated) → sees 3 entered + 2 rejected → starts campaign with agent → queue shows 3 | — |

Evidence in CI's Playwright report and line at `docs/testing/user-journey-map.md`.

---

## 6. Decisions (closed on 2026-10-27)

- **Question 1 → (A):** anyone who is already a CRM contact is skipped, like today. `triarCandidato` does not change.
- **Pergunta 2 → (A):** `PLANILHA_MAX_LINHAS = 500`.

The list of alternatives is below.

**1. Who is already a CRM contact can join the campaign?**
- Situation: the current screening skips every phone number that is already a contact ("Contact already exists in the CRM; service preserved."). In your own spreadsheet, most of them may be old customers.
- (A) Maintain the rule: the spreadsheet is for **new companies**; old customer continues in mass shooting/follow-up. Zero changes in the queue; no customer in service receives a cold approach.
- (B) Allow: requires changing `triarCandidato`, which currently protects ongoing service — the risk of approaching someone in the middle of a negotiation.
- **Recommendation: (A).** The screen warns you beforehand ("Those who are already CRM contacts are not approached") and the summary shows how many were skipped because of this after starting.

**2. Limit of 500 lines per file.**
- (A) 500: ten days of queuing at the current ceiling of 50/day; the candidate screen already lists up to 5,000.
- (B) 2,000 (B2B reader ceiling): 40-day campaign, queue too long to review.
- **Recommendation: (A).**

---

## 7. Living system — checklist

1. **Who feeds me?** The administrator, via the "Use my spreadsheet" card at `/app/prospecting` → `POST /api/v1/prospecting/importar`.
2. **Who do I feed?** `prospecting_candidates` → the same treadmill as `activateCampaign`/`criarPegadaDoCandidato` (contact, business, conversation) and `preparo.ts` (website audit, preview).
3. **Register:** `api_audit_log` `prospecting.changed` with `operation: "importar_planilha"` (counts only); contacts and deals continue with canonical `contact.created`/`lead.created`.
4. **Screen:** summary and refusals on the card itself; campaign labeled "Spreadsheet" in "Your Campaigns" (`app/app/prospecting/_client.tsx`).
5. **Port:** existing, CRM → Prospecting (already in the navigation catalog).
6. **Anti-death:** the same as the campaign — the queue only moves with "Start"; sending error pauses and appears in the campaign. Campaigns imported and never started are visible in draft in the list (same behavior as a search not started).
7. **Configuration:** columns and limits declared on the screen + model to download; what is missing appears as a rejected line with reason.
8. **AI↔human continuity:** unchanged (Inbox, canonical handoff).
9. **Return loop:** rejected messages return to the operator with line and reason; it corrects the spreadsheet and goes up again (those already imported hit `unique` and do not duplicate).
10. **Map:** at `docs/architecture/native-prospecting.architecture.json`, node `operator` gains the "spreadsheet" edge for `candidates`, parallel to `discovery`.

---

## 8. Entrega

- **Destination:** core (prospecting is core; the reader leaves the B2B module for `lib/spreadsheet/`).
- **Schema:** none. No migration, no appendix in the baseline (statement to check in the PR: `git diff --stat origin/main -- supabase/` empty).
- **Env:** none.
- **Dependency:** none (`fflate` is already in the project).
- **Docs:** section "Own list (spreadsheet)" in `docs/features/native-prospecting.md`; map from §7.10.
- **Release:** fragment `.changes/prospeccao-por-planilha.md` with `capacidade_nova`.
- **Suggested PR slices:**
  1. Reader refactor to `lib/spreadsheet/` + `normalizeProspectPhone` exported (no new behavior).
  2. `lib/prospecting/spreadsheet.ts` + `gravarCandidatos` comum + rota + testes + invariantes.
  3. Screen, i18n, downloadable model, doc, map, E2E and evidence.

## 9. Not measured

- Reading time for a 500-line `.xlsx` on the server (B2B reader accepts 2,000; no number recorded).
- How many phones in a typical own list are already contacts — depends on the list; it is only measured with the first real import.
