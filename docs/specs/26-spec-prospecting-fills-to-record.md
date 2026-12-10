---
title: "Technical Spec 26 — The prospect fills in the client's form (links) and the form starts showing them"
parent: 00-prd-master.md
type: spec
scope: prospecting, contacts
status: approved
version: 0.3.1
owner: arquitetura
created_at: 2026-10-23
related:
  - 02-spec-customer-360.md
  - 24-spec-enriquecimento-site-prospeccao.md
  - 25-spec-receitas-banco-externo.md
---

# Spec 26 — The prospect fills in the customer's form

> **Approved by the owner on 10/28/2026.** Numbers measured on 10/23/2026; pieces of code rechecked on 10/28/2026 in main `f13d26f6b`
> (code: `origin/main` in `e9a01b5dd`; data: official installation 1.87.0, PLJR organization only,
> read-only queries with organization filter).

## 1. What's wrong, measured

Prospecting discovers the website address, social networks and Google Maps link for each company,
stores everything in `prospecting_candidates.data` and **only shows this in the "About Company" panel of
Inbox** (`components/inbox/LeadEnrichment.tsx`, reading the candidate live at
`app/api/v1/contacts/[id]/crm-summary/route.ts`). **Nothing is copied to the contact.** The "Links" tab
of the dossier (Instagram, Website, Google My Business, Facebook, LinkedIn, TikTok, YouTube, Other) reads and writes
in `contacts.custom_fields`, braces `link_<tipo>` (`lib/leads/links-de-contato.ts`), and is empty.

| Measured in the official (PLJR), candidates who have already become contact | Value |
|---|---|
| Candidates with contact | 197 (and 214 still without contact, who gain contact when approached) |
| You know `website` | 125 |
| ...of which the `website` is a **Instagram** | 41 |
| ...of which is Facebook | 2 |
| ...of which it is an aggregator (linktr.ee, wa.me, forms, etc.) | 10 |
| ...own website | 72 |
| They have networks in the field `socials` | 73 (Instagram 61, Facebook 33, LinkedIn 8) |
| They have a Maps link | 197 (saved in `source_metadata.maps_url`, without appearing in the tab) |
| **Chips with some `link_*`** | **1 of 197** |

Consequence for the design: **copying the `website` field directly to "Site" would place a Instagram in the
site's place in 41 records (33%)**. The mapping has to look at the address.

**Classification:** design flaw, not code defect. The Links tab was born on 09/19/2026
(commit `219cdea7a`) to be completed per person and per agent; prospecting only promises to display (note
version, credit @saraivabr; Spec 24). No document promises to be copied. It violates invariant 1 of the System
Vivo ("nothing is an island"): what prospecting collects feeds into a screen and not the customer record.

## 2. Objectives, non-objectives and anti-objectives

**Objectives**
1. Every contact created by prospecting is born with the links that the search found, in the right keys.
2. The contact form (`/app/contacts/[id]`) shows the links; Today only the pipeline card and the dossier show.
3. Contacts already created are completed, without overwriting what a person typed.

**Non-objective (on purpose)**
- **Candidate's email.** `contacts.email` has a unique index per organization
  (`uniq_contacts_org_email`, `supabase/baseline.sql`): copying could overturn the creation of the contact.
  Measured today: 20 candidate emails, 0 collisions, but nothing guarantees the future. And the email found is
  of the company, not the person. Continue only in "About the company".
- **Rate, reviews, address and category.** These are company data; where do they live is the issue's question
  #3198 (should prospecting create a Company?), opened on 10/21 and no response. This spec does not decide that.
- TikTok and YouTube: the search does not collect them. Manuals follow.
- Business description text ("Campaign: X / Qualification: Y"): does not change here.

**Anti-aims (fails even if it "works")**
- Overwrite link that someone edited.
- Record an address that is not http(s) or that exceeds 1000 characters.
- Any new network calls (this spec doesn't fetch anything).

## 3. Drawing

### 3.1 Pure function `linksDoCandidato(data)` — `lib/prospecting/links-do-candidato.ts` (new)
Entrada: the candidate's `data`. Output: `LinksDoContato` (the type that already exists). Rules, in this order:

| From where | Turn | Rule |
|---|---|---|
| `socials[]` | `instagram`, `facebook`, `linkedin` | the **first** address of each network, recognized by the host (`hostDeSite`, `lib/prospecting/site-classify.ts`) |
| `website` | `instagram` / `facebook` / `linkedin` | **tested first**: if the host is this network and `socials` didn't bring one (`socials`'s network wins) |
| `website` | `outro` | if it is an aggregator **which is not a network** (linktr.ee, wa.me, forms.gle etc.). Attention: `DOMINIOS_AGREGADORES` already contains `instagram.com` and `facebook.com`, and `ehAgregador` returns `true` for an address without a host; That's why the network is tested first, and an address without a host becomes nothing |
| `website` | `site` | only if the host exists and **is not** a network or aggregator |
| `maps_url` | `google_meu_negocio` | direct |

Every value goes through `normalizarLink` (`lib/leads/links-de-contato.ts`): only http(s), with a dot on the host,
up to 1000 characters. What the function refuses simply does not enter. Host list: reuse
`DOMINIOS_AGREGADORES` and adds LinkedIn **in the same file**. *Point of attention:* the JSDoc of
`normalizarLink` (`links-de-contato.ts`) says the code "does not name a third-party host"; `site-classify.ts` already nominates
`instagram.com` and `facebook.com`. This spec follows the precedent and submits it to the maintainer (see §8).

### 3.2 Where to write — one function, two paths within it
`criarPegadaDoCandidato` (`lib/prospecting/store.ts`) has two paths, and they both write:
- **New contact** (`if (!contactId)`): `createContactHandler` receives
  `custom_fields: aplicarLinks({}, linksDoCandidato(p.data))` (`aplicarLinks`, em
`lib/leads/links-de-contato.ts`, is what mounts the keys `link_<tipo>`). `createContactHandler` only
checks the standards that the pipeline defines for the "contact" scope and skips the undefined key
(`recusasDePadrao`), then `link_*` is not rejected.
- **Reused contact** (`contatoDaCampanha ?? p.contact_id`): NOT touched during the approach; nothing is
engraved on it when sending. `createContactHandler` doesn't run, and the SQL from §3.3 doesn't fit here. Reason: one
link that the person deleted would return with each submission. It only receives the links that are missing from the button
"Complete forms" (§3.3, decision §7.1).

The SQL in §3.3 becomes a unique helper (e.g.: `completarLinksDoContato(db, org, contactId, links)`), born
in commit 1 and reused by the commit 3 action. The two callers of `criarPegadaDoCandidato` (mode
`on_start` in `enfileirarCandidatos` and mode `on_send` in `prepararCandidatoNoEnvio`) pass through it.
Failure of the mapper or helper **doesn't** stop the creation of the contact (fail-open, records in the log). Without
migration, no baseline, no new route.

### 3.3 Contact that already exists: the "Complete forms" button (owner's decision, 10/23/2026)
Single rule: **only the `link_<tipo>` that is absent** enters; what exists is not touched.

**Why not `updateContactHandler`:** the contact PATCH **replaces** the entire `custom_fields`
(`app/api/v1/contacts/_handler.ts`, "REPLACEMENT, don't merge"). Read the contact, add the links and save
opens a window in which a human edit made to the medium is deleted. The safe way is **an SQL statement
atomic**, in which what already exists wins over what enters:

```sql
update contacts
   set custom_fields = $links::jsonb || coalesce(custom_fields, '{}'::jsonb), updated_at = now()
 where organization_id = $org and id = $contato
   and not is_anonymized and is_merged_into is null
   and not (coalesce(custom_fields,'{}'::jsonb) ?& $chaves::text[])
```

In `||` the key on the right wins, so the one the person typed stays; the one missing comes in. The clause
`not (… ?& …)` skips who already has all the keys (empty round does not write), and the criterion is the
**existence** of the key, not the value: with `@>`, a link that the person entered with another address never
"matched" the search, and the record would be re-recorded with each click. `$chaves` are the keys of `$links`.
The button brings back a link that the person deleted (the key disappears when the field is empty); and the
meaning of "complete", and it only happens when someone clicks. `updated_at = now()` is required:
the Links tab reassembles the form by `contato.updated_at` (`ContatoDoNegocio.tsx`).

**The action:** `completar_fichas` in `app/api/v1/prospecting/route.ts`, along the same route as the neighbors
(`verificar_sites`, `reanalisar_site`): entrada `{ action: "completar_fichas", id: <campanha> }` no
`prospectingInputSchema` (`lib/prospecting/schema.ts`, `.strict()`); `POST` already demands
`requireSupportWrite()`, role `admin` and **closes the action to token** (outside `ACOES_ABERTAS_AO_TOKEN`, which
is whitelist); runs inside `withProspectingLock`. Sweep campaign candidates who have
`contact_id`, calculates `linksDoCandidato(data)` and applies the SQL above to those with a missing link, at most
**100 per click**. Returns `{ completadas, ja_completas, sem_links, faltam }`; `faltam > 0` makes the screen
say "click again". Audit `prospecting.changed` with `{ operation, completadas, ja_completas,
sem_links }`, no addresses in the log. Every read and write filters by `organization_id`.

**The screen:** "Complete forms" button next to "Check now" (`app/app/prospecting/_client.tsx`),
by the same `perform(...)`, with the message "Files completed: N". No counter (the server is the one who knows
who is missing). New texts are included in the translations that the coverage test requires.

Repurposed contact at `criarPegadaDoCandidato` (`contatoDaCampanha` / `p.contact_id`) **no**
goes through this SQL in the approach (§3.2, §7.1): just by the button. No migration: no data SQL
that duplicates the hosts rule in SQL.

### 3.4 The sheet shows the links
`app/app/contacts/[id]/_client.tsx`, "Overview" tab, inside `<dl>`, right after the block
"Phone": a "Links" line that reads `linksParaExibir(contact.custom_fields)`
(`lib/leads/links-de-contato.ts`). The buttons on the card (`components/kanban/ContactInCard.tsx`) are from
card (they receive the lead, do `stopPropagation`): extract from them a presentation-only component of the
list of links and use in both places, without changing what the card shows. No links → no line
appears. `GET /api/v1/contacts/{id}` already returns `custom_fields` (`SELECT_COLS`): **without change of
API**. (The #3259, who played this file, has already entered the main.)

## 4. Security and LGPD
- Data scraped from the web is **untrustworthy third party**. Here it only enters as a standard address; will never
for system prompt it is not even followed by the server (no fetch).
- The value becomes `<a href>`: the lock of `javascript:`/`data:` lives at `normalizarLink` and when reading
(`linksParaExibir`), as `links-de-contato.ts`'s header requires.
- Anonymization: `contacts.custom_fields` is cleaned by the cascade per state trigger, and the invariant
`tests/invariants/lgpd-alcanca-campos-personalizados-do-contato.test.ts` save this (according to the
test header; not rotated). The links enter through the same column and are cleaned together.
- Old data: the link is just an address; "About the company" continues to show the date of the search. The origin
(campaign and place) is already at `source_metadata`.

## 5. Living System Checklist
1. **What feeds me:** `prospecting_candidates.data` (`website`, `socials`, `maps_url`), written by `normalizeProspect` (`lib/prospecting/schema.ts`).
2. **Who do I feed:** Links tab (`ContatoDoNegocio.tsx`), card buttons (`ContatoNoCard.tsx`) and, again, the card links line (`_client.tsx`).
3. **Registration:** creation already issues `contact.created` + audit; the button audits `prospecting.changed` with the counts (the action is a gesture from the person, like `verificar_sites`).
4. **On screen:** the three above.
5. **Port:** no new screen.
6. **Anti-death:** not applicable (copy of reference data, no demand); justification recorded.
7. **Configuration:** no new switches; the person corrects it in the Links tab itself. Mapper failure = record without links, never blocks creation (fail-open).
8. **Continuity AI↔human:** the person who takes care of the service starts to see the website and networks without leaving the card. The passage briefing does not read links; is out of scope.
9. **Loopback:** none — there is no automatic decision; human editing always prevails. Justification recorded.
10. **Map:** at `docs/architecture/native-prospecting.architecture.json` the edge `candidates → crm` ("authorized activation") already exists; the label goes on to say that the contact is born with the links.

## 6. Tests and proof
- **Mapper Unit** (`lib/prospecting/links-do-candidato.test.ts`): website Instagram → `instagram` and **not** `site`; own website → `site`; aggregator → `outro`; `socials` beats `website`; `javascript:` and address >1000 characters discarded; `data` empty → `{}`; Maps → `google_meu_negocio`.
- **Link** (`tests/unit/prospeccao-funil-no-envio.test.ts`, block `criarPegadaDoCandidato`): `createContactHandler` receives `custom_fields` with the links. Sabotage **the mapper, the hosts rule AND each calling point** (both callers) one at a time and predict the reds first.
- **Complete, in the database (invariant, `pnpm test:db` in CI):** the atomic SQL from §3.3 with (a) key that the person entered preserved, (b) missing key added, (c) second round without writing anything (`updated_at` does not change), (d) **anonymized** contact untouched, (e) contact from **another organization** untouched, (f) the `custom_fields` with fields that are not `link_*` preserved, (g) contact **merged** untouched. Sabotage the `||` operator (reverse the order) and predict the red of (a).
- **Action:** route refuses `completar_fichas` by token (403) and accepts by session; returns the counts; audits without addresses; `faltam` > 0 when it exceeds 100.
- **The screen:** the button calls the action and shows the message; is disabled while busy.
- **Real data, without writing:** run the mapper on the 197 PLJR candidates and check the expected count: own website ≈ 72, Instagram **at least 61** (the networks of `socials` plus the 41 `website` which are Instagram, minus the overlap), Facebook at least 33, LinkedIn 8, Maps 197. The numbers of site, Instagram and aggregator from §1 come from approximate sort by expression in SQL, not from TypeScript code; this test is what confirms them.
- **Screen test (DoD 12):** fresh database from `baseline.sql`, test provider (`lib/prospecting/provedor-teste.ts`), activate a campaign and open the file, card and dossier.

## 7. Owner's decisions (10/23/2026)
1. **Complete the 197 existing ones: manual button "Complete forms"** (§3.3). The automatic tick step is left out: no one will have their chips changed without clicking.
2. **Slicing: just one PR**, into three separate commits to facilitate review: (1) mapper + write on creation (§3.1–3.2); (2) the sheet shows the links (§3.4); (3) "Complete forms" action and button (§3.3).
3. **Don't wait for #3198.** If the maintainer decides that prospecting creates Company, the website and address may prefer to live in the Company. The contact's links remain valid (the Links tab belongs to the contact), but the Site may be duplicated. It is registered in the PR body.

## 8. Risks and conflicts
- **#3198** (issue from owner, unanswered): see §7.3.
- **#3259** (@webtecnica, open): play `_client.tsx`; small conflict in PR B.
- **Hostname in code**: see §3.1; Leave the question to the maintainer in the PR body.
- **Export LGPD** (`lib/lgpd/campos-personalizados.ts`, `camposLegiveis`): the field without script question comes out with the label derived from the key ("Link instagram"), not the raw key. Acceptable; is registered in PR.
- **Destination (DoD 18):** core. Prospecting is not an optional module; if no organization uses it, nothing changes.
- **Release fragment:** `.changes/prospeccao-preenche-os-links-da-ficha.md`, `impacto: capacidade_nova`, `secao: adicionado` (nothing to do on VPS).
