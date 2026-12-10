---
title: "Technical Spec 24 — Site enrichment in prospecting (audit + strategy + prompt per lead)"
parent: 00-prd-master.md
type: spec
scope: prospecting
status: draft
version: 1.0.0
owner: arquitetura
created_at: 2026-10-10
related:
  - 07-spec-events-workers.md
  - 10-spec-ai-agents-runtime.md
  - 13-spec-governanca-atendimento.md
  - 17-spec-conversa-vira-lead.md
---

# Spec 24 — Site enrichment in prospecting

> When the Maps search returns a candidate with `website`, today the product treats "has a website" as a binary fact — and the approach queue doesn't know if it's a good, bad, dead website or a link from Instagram pasted in the wrong field. This spec adds **site enrichment**: classify the `website` of each candidate (aggregator / without HTTPS / invalid SSL / down / non-mobile / slow / builder ready / ok), save the X-ray in `data`, show the **inline audit** on the lead card, sort by **score with 4th category** and feed the cold approach with **strategy + prompt by situation, offer and niche**. No PDF, no Python, no new container, no unofficial Instagram.

---

## 1. Why it exists (measurements that support it)

All measurements below were retaken on 2026-10-10; each number brings the command that produced it. Measurement without command is reporting.

### 1.1 Field `website` is polluted — measured in production VPS

```bash
# ranking de campanhas (só contagem, sem PII)
Get-Content rank.sql | ssh appfin-staging "docker exec -i supabase-db psql -U postgres -d postgres -tA"
# => 59914589-...|669eb15e-...|99|71   (maior campanha: 99 candidatos, 71 "com site")

# 20 websites distintos da maior campanha (só o campo website, sem telefone/nome)
Get-Content sites.sql | ssh appfin-staging "docker exec -i supabase-db psql -U postgres -d postgres -tA"
```

Spike de fetch executado **de dentro da VPS** (`docker exec -i deskcomm-worker-1 node --input-type=module`, Node v22.23.3, timeout 8s, redirects seguidos):

| Classe | Qtd/20 | Detalhe medido |
|---|---|---|
| `agregador` | 8 | 5× `instagram.com`, 1× `linktr.ee`, 1× `forms.gle`, 1× `api.whatsapp.com` — sorted by host only, zero fetch |
| `site-ok` | 7 | HTTP 200 without issues (51–841ms) |
| `site-ruim` | 4 | 3× Wix builder (`static.wixstatic.com` + `parastorage` + `generator`), 1× `http-404` + no viewport + almost empty (dead `automatizo.dev.br` link) |
| `ssl-invalido` | 1 | `DEPTH_ZERO_SELF_SIGNED_CERT` in URL `http://` that redirects to HTTPS with self-signed cert |

Conclusion `CONFIRMADA`: 40% of what the search engine calls "with a website" **is not your own website**. Any score or filter that reads `website` as a boolean lies in 4 out of 10. The aggregator filter (list of domains, no network) needs to run **before** any fetch.

### 1.2 Rating 100% TS works on real worker — measured

* `fetch` + `AbortSignal.timeout(8000)` distinguishes the 3 errors that the reference system (ProspectOS, Python) separated by hand: `ENOTFOUND` = definitive DNS-dead in ~70ms (without retry); `CERT_*`/`DEPTH_ZERO_SELF_SIGNED_CERT` = Invalid SSL in ~500ms; timeout/connection refused = offline.
* `http://` end after redirects = no HTTPS; absence of `viewport` = non-mobile; `<800` chars = almost-empty; URL signatures+HTML = builder ready.
* 6 fetches in parallel: wall 700ms versus ~580ms each (speedup ~5×), `+19MB` RSS — fits in worker ceiling (`docker-compose.prod.yml`: 512m; measured in production: worker 245/512MiB, app 299/768MiB, host 16GB, disk 19%).
* Calibrations that spike exposed (see test cases, §7): `example.com` falls into "almost-empty" (threshold needs exception for minimum valid pages); `wix.com` wheated 3 Wix subscriptions at once (deduplicate to one label); `http://neverssl.com` timed out on this network — the rule "try HTTPS, no dead-DNS, try pure HTTP" needs re-measurement in staging before becoming definitive.

### 1.3 Where enrichment lives today — measured in code

* `lib/prospecting/schema.ts:98` `Prospect`: 11 keys (`key,name,phone,website,category,address,maps_url,rating,reviews,emails,socials`). Confirmed in the database: `jsonb_object_keys(data)` × 99/99 in the biggest campaign — the `website` polluted with social goes through `normalizeProspect` (`schema.ts:113`), which separates `socials` from its own fields but **does not filter** the `website`.
* Insertion: `lib/prospecting/store.ts:196` (`normalizeProspect` → `insert ... on conflict do nothing`).
* Tick: `app/api/v1/cron/prospecting/route.ts:17` → `tickProspecting` (`worker.ts:362`: 20 orgs/tick, deadline 180s, per-org lock) → `synchronizeSearch` + `sendNextCandidate`.
* Cold approach: `gerarAbordagemDeFormulario` (`lib/agent-engine/agent/abordagem-de-formulario.ts:46`) receives `dados: Record<string,string>` as labeled prose (ceiling `MAX_CAMPOS 40`/`MAX_VALOR 500`) and uses the published agent in automatic mode — the site context enters there, without new SDK, via `resolveLanguageModel()` (`lib/ai/gateway.ts:61`).
* AI keys present in the VPS (names, never values): `AI_GATEWAY_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_*` in app and worker. There are no `PAGESPEED`/`GEMINI`/`GROQ`/`NVIDIA` — PageSpeed enters as optional key **per organization**, not env (decision §3.5).
* RLS: `tests/invariants/prospecting.test.ts:11` proves 3 tables with RLS and zero grant to `anon`/`authenticated`; dedup `unique (organization_id, place_id)` + single phone number per org.
* Navigation: `/app/prospecting` is already a declared port (`lib/navigation/catalogo.ts:140`, crm group, `minRole admin`, outside the sidebar due to space limits) — the audit panel **does not create a port**.
* E2E: `git show origin/main:.github/workflows/e2e.yml` → 6 parts (`parte: [1..6]`), `FORA_DO_CI` with 6 specs, **no spec covers prospecting** (`grep prospec tests/e2e` empty) — this change requires new spec e2e + registration in test coverage (`tests/unit/e2e-cobertura-completa.test.ts`).
* `gov:verify` = `typecheck + lint + lint:channels + lint:role-rank + test:unit` (measured via `node -e` on `package.json`); `origin/main = 048c94b04`; next spec free = **24** (`ls docs/specs`: 01–20 and 23 occupied); newest migration `20261005090000_0543` (new number only in PR, with `pnpm checar:colisao-de-migration`).

### 1.4 Queue state justifying priority — measured

Biggest campaign: `sent 50 / queued 29 / skipped 20`; 95 with contact, 97 with lead, 95 with conversation. In other words: half of the queue **has already been approached without a site audit**, and 29 are still waiting — the panel has immediate value for the operator to decide to resume, and the enrichment at the time of the search prevents repeating the blind spot.

---

## 2. Target decision (core, not extension)

Pergunta-raiz: *if no organization activates this, will the common operation continue in one piece?* No — search, queue, scoring and cold approach are the core of prospecting that already exists (`app/api/v1/prospecting/route.ts`). Therefore it is **PR at the core**. It is not a declarative extension (current format: only cards, without code/data/screen/AI tool; `HOST_API_VERSION = 2` in `lib/extensions/manifest.ts:120`) and does not create a module with a table (ADR-0002 not built).

---

## 3. Design

### 3.1 Data contract — zero migration

Everything lives in `prospecting_candidates.data` (JSONB that already exists), merged with `data || '{"site":...}'` + `updated_at=now()`. No new tables, no new columns, no new policies — the database invariant already covers everything. Absence of `data.site` = not enriched (resumable by definition).

```ts
// data.site — escrita só pelo worker de enriquecimento, lida pela tela e pela abordagem
interface SiteEnrichment {
  ver: 1;
  classe: "agregador" | "sem-site" | "site-ok" | "site-ruim" | "ssl-invalido" | "fora-do-ar";
  // "sem-site": website nulo/vazio (nunca faz fetch)
  problemas: string[];      // ex: ["sem-https","nao-mobile","construtor-Wix"] — vocabulário fechado (§3.3)
  checklist: { tem: string[]; falta: string[] };  // raio-X: whatsapp,tel,mailto,social,mapa,fotos,titulo,description,favicon
  final_url: string | null; // URL após redirects (máx 500)
  http_status: number | null;
  tempo_ms: number;         // TTFB+leitura (teto 8000)
  conteudo_resumo: string | null; // título + h1/h2 + trecho, máx 1200 chars — o que a copy pode citar
  pagespeed: { nota: number; lcp: string | null; medida_em: string } | null; // best-effort, §3.5
  verificado_em: string;    // ISO-8601 UTC
  provisorio: boolean;      // true = falha passageira (timeout/reset/DNS), NÃO citável, reverificado até o teto
  tentativas: number;       // tentativas acumuladas; congela definitivo ao bater LIMITE_TENTATIVAS (3)
}
```

* Lines written before these fields match with default (`provisorio: false`, `tentativas: 0`): absence = old definitive, never ghost provisional.

* `prospectEnrichmentSchema` (`schema.ts:155`) is the gate of what the panel can display (`crm-summary` validates and `LeadEnrichment` only renders the validated): `site` goes there as an optional sub-schema, or Zod slices the key and the panel never sees it. No new endpoint.
* Inherited retention: `data.site` lives in the candidate's line, so falls into `data-retention`'s 365d purge along with the rest (no purge of its own). And lesson from BrasilAPI (`enrich.ts:semSocios`): do not store PII without purpose — the summary only contains public text from the page (title/headers/excerpt), never corporate details or person documents.

`classe` derives from a deterministic rule (pure function, testable without a network): aggregator > no-site > offline (includes dead-dns) > ssl-invalid > http>=400 > other problems → `site-ruim` > `site-ok`. Wix with 3 signatures = 1 problem (`construtor-Wix`).

### 3.2 When running — automatic preparation in the background (B2), pure phase in the insert

* **Pure phase (in `insert`, no network):** `normalizeProspect` does not rewrite `website` — the raw field is the only source of the URL for the network phase. If `website` is an aggregator (list `DOMINIOS_IGNORADOS`: `instagram.com, facebook.com, linktr.ee, forms.gle, api.whatsapp.com, wa.me, …`) or null/empty, the insert already writes `data.site = {classe:"agregador"|"sem-site", …}` ready. The same gate (`vereditoPuro`) opens `auditarSite`: old line with aggregator URL leaves aggregator without fetch, instead of "slow"/"out-of-air". Zero cost, 40%+ of cases resolved here (measure §1.1).
* **Automatic preparation (B2, owner's decision on 10/16/2026):** the site check and approach preview come out ALONE, little by little, in the background. The tick calls `prepararCandidatos` (`lib/prospecting/preparo.ts`) for each organization with a pending candidate — campaign in draft, paused or running — **OUTSIDE `withProspectingLock`**, under an OWN and non-blocking block (`pg_try_advisory_lock` with key `prospecting:<org>:preparo`; whoever doesn't get it skips, which prevents double AI spending when two ticks overlap). Ceiling of 30 sites and **8 previews per organization per round** (maximum 3 model calls in parallel; 3 failures in the round stop generation). It only generates a preview for those who have a DEFINITIVE verdict, are marked and in the queue (`previaPorGerar`); the preview is written by the campaign agent, or — if the search does not yet have an agent, which is the case with the new search — by the **organization's default agent** (`lib/prospecting/config-padrao.ts`: ONLY the agent from the most recent campaign whose agent is published, active and automatic — her instruction, qualification and offers are from her segment and DO NOT cross: the default takes neutral instruction). Two **switches at the time of the search** (`search.avaliar_site`, `search.gerar_previa`, jsonb, without migration; the new search saves the two keys, linked; **missing key** — campaign created before the switches — **checks the site but DOES NOT generate a preview**, so that those who update do not start spending AI without having asked: owner's decision, doc 163, letter B, 19/10/2026; the preview depends on the evaluation) let the person turn off the automatic check and/or the preview — turned off, the agent writes the message when sending it and the manual buttons remain available to exit along with the evaluation; the preview saves the `agente_id` who wrote it and ENVIO only uses it if it is the same campaign agent (`previaDoAgente`) (the same ruler that the screen uses, the same ruler that the screen uses for the "Previews: x of y" counter and for automatic reloading). Audit `prospecting.previews_generated` when there was an effect, without text. Measured cost ≈ US$0.0018 per preview ($0.044 in 24 previews, 10/16/2026). The button became **"Check now"** (advances what the tick would do). The following paragraph describes the previous design (button) and applies to the button: with the campaign in preparation/pause, the person clicks **"Verify sites"** (action `verificar_sites`, session; closed to token) — the route runs the SAME tick enrichment, in a batch of up to 30 candidates, with a batch deadline of 60s (`PRAZO_DO_LOTE_MS`): 1 site hanging does not hold the lock (measured on VPS: the old tick was ~30 min and the full screen responded 409 "operation in progress"). Candidate **unchecked is left out** — he will not be approached, and the audit serves to decide WHO to approach; rescheduling brings it back. The automatic site search WITHIN the organization block was removed (with 100+ leads the queue blocked); the automatic preparation above runs outside of it. `data.site IS NULL` remains enrichable by individual "Reanalyze Site". READING has a single address (`siteEfetivo`, `lib/prospecting/site-efetivo.ts`): those who do not have `website` already appear as `sem-site` derived (without network, without waiting for audit), and only those who have a website and have not yet been audited count as network pending — the same criteria in the button counter, on the screen and in `prever_abordagem`.
* Fetch with `AbortSignal.timeout(8000)`, **manual** redirects (ceiling 5, each hop revalidated), browser UA. Transient failure (timeout/connection) gains **1 real retry** (with 1s interval); persisting — or with network doubt in the DNS (`EAI_AGAIN`/timeout) — turns into a **PROVISIONAL** verdict (`provisorio: true`, `tentativas` increased): not quotable, no angle for repair, neutral score weight. Domain that DOESN'T EXIST (`ENOTFOUND` with certainty from the resolver) is proof, not doubt: it becomes `fora-do-ar` **definitive and citable on the spot**, without retry. The tick reselects provisionals below `LIMITE_TENTATIVAS` (3) after the minimum retry interval (`INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN`, 30 min); on the ceiling, it freezes permanently. Only what is proven is definitive: HTTP/SSL/aggregator/sem-website, non-existent domain, or internal private/literal IP (unreachable from the public internet — there is nothing to double-check).
* **SSRF is not optional: the target comes from the database (third party data), not from the allowlist.** Mandatory guard in fetch, tested without a network, **delegated to the home guard** (`assertDestinoResolvidoSeguro` + `ipEhEspecial`, `lib/automation/outbound-ip.ts` — the same one that webhooks and external media use; the "what is an internal address" rule lives in one place): just `http:`/`https:` without userinfo in the URL; at each redirect hop, the host goes through the guard (DNS with fail-closed — `unsafe_url:dns_failed` becomes provisional, `unsafe_url:dns_nxdomain` becomes definitive on the spot, `unsafe_url:private_ip` becomes definitive); literal IP judged by `ipEhEspecial` (covers CGNAT, TEST-NETs, multicast, NAT64 — more than the list itself that lived here); body aborted when exceeding 200KB (with `reader.cancel()`, proven by test that counts bytes and cancellation, not just digest size); no cookies/credentials in the request. `allowlistedFetch` (`edge/egress`) does not work here — it is fail-closed for fixed provider hosts, the opposite of this case. Residual: rebinding between verification and connect (TOCTOU), declared in the house guard.
* **No new AI points** (`lib/ai/points/registro.ts`): the classification is deterministic (zero model calls, zero costs) and the copy reuses the existing call from `gerarAbordagemDeFormulario` — the `pontos-de-ia-completude` test only requires input for **new** call, and here there is none.
* **Completion message with the discard pipeline** (reference system default): when closing the round, the campaign records not only `result_count/skipped_count`, but the **reason** — invalid (`normalizeProspect` null: no name/place or closed), duplicates (`on conflict do nothing`), plus the distribution of enrichment classes (aggregator/no-site/bad/ok). Absent telephone number is **not** a reason for discarding the search (the candidate enters and `triarCandidato` decides on submission). Without this, the operator compares it with Google ("there are 20, here came 2") and concludes that the search is broken. Count by reason in `metadata` of the audit + visible in the campaign history.
* `audit()` **only** ≥1 candidate got rich in the round (rule: cron that did nothing is not a mutation — `worker.ts:313`). Metadata without PII: `campaign_id`, `enriquecidos`, `classes` (count per class). No phone, no text, no full URL (does only host count as an operational fact? no — not even host; the URL lives in `data`). New action registered in the single list `lib/audit/actions.ts` (the panel derives the filter from it — action outside the list does not appear).
* Manual reanalysis: "Reanalyze site" button on the card rewrites `data.site` via new action on the existing `POST /api/v1/prospecting` (**closed to token** — outside `ACOES_ABERTAS_AO_TOKEN` until otherwise decided; requires session with `requireRole` + `requireSupportWrite` before effect, like all mutant handlers). If the site has improved to `site-ok`, the queue shows honesty > sale (candidate remains approachable, but no fix angle).
* Approach preview: "Approach preview" button calls action in the same `POST` (session, outside the token allowlist). It generates via `gerarAbordagemDeFormulario` without sending **and SAVES the result in the candidate** (`data.previa = {texto, baseada_em, gerada_em, agente_id}`, `lib/prospecting/previa.ts`), so the tick can reuse the copy that the person reviewed instead of writing another one. It is no longer read-only: it writes and therefore **audits** (`prospecting.preview_saved`, without the text in the metadata). The recording is **fail-open** — failure to record still returns the preview (`salva:false`) and logs only the ids (never the text). `baseada_em` is the KEY of the audit (`classe@verificado_em` of the recorded verdict; `sem-site@derivado`/`agregador@derivado` of the derivative — never the moment of reading): if the site is reaudited, `previaValida` rejects the old preview and the submission writes from scratch. Outside the submission window, the screen shows the warning instead of hiding it, the Agent Test convention.

### 3.3 Closed problem vocabulary (what the screen and AI can say)

`sem-https, ssl-invalido, fora-do-ar, dns-morto, http-{status}, nao-mobile, lento, quase-vazia, construtor-{Wix,Canva,...}, sem-atualizacao-desde-{ano}, conteudo-misto, falta-{whatsapp,tel,mailto,social,mapa,fotos,titulo,description,favicon}`. Nothing outside of this list makes it to the screen or the prompt — it's the fence against AI inventing diagnosis.

The signature domains (aggregators, constructors) travel in the shipping code: they are declared in the tag turnstile (`branding.test.ts`, category `RECONHECIMENTO` with written decision — never called, never displayed). New builder/aggregator signature requires the line in the list, or the test fails.

### 3.4 Strategy + prompt per situation (deterministic + Gateway)

* `lib/prospecting/estrategia-site.ts` (pure function): `data.site` → `{cenario, angulo, ganchos[≤3], objecoes[{objecao,resposta}][≤3], proximoPasso}`. Scenarios in the order of the reference system, validated against the real sample: `agregador/sem-site` ("Instagram active, invisible in Google"), `fora-do-ar` (courtesy notice, maximum urgency), `ssl-invalido/sem-https` (print of "not safe"), `nao-mobile`, `lento`, `construtor-*` ("high score deserves worthy website"), `quase-vazia`, `site-ok` (low priority, no angle of repair).
* The cold approach (`worker.ts:231`) gets 3 lines in `dados`: `Site`, `Auditoria` (class + problems in layman's language, **with date of measurement** — "verified on DD/MM/YYYY", never "now": the submission can go out days later and "now" ages into a lie) and `Detalhe real` (`conteudo_resumo`, 1 sentence). **Only the DEFINITIVE is quotable**: provisional does not generate line `Auditoria` ("Pending verification" strategy, without hooks) and the screen marks "pending verification, without citing in the approach". Existing ceiling (`MAX_VALOR 500`) continues to apply to the summary — truncated, never the HTML. **The saved preview enters as the 4th line** (`Rascunho de abordagem`, `montarDadosDeAbordagem(data, site, previaValida(data))`) and has **OWN ceiling of 1200** in `formatarDados` (`CAMPO_RASCUNHO`): it is a message from WhatsApp revised, and 500 would cut it in the middle; above 1200 it is discarded **entirely**, not truncated. It goes as DADO (`user`, inside the nonce fence), never as an instruction.
* **The strategy goes to the agent (side `system`) and does not load third party.** `estrategiaDoCandidato(data, site, contexto)` is the single source of the angle: the screen (preview) and the send (worker) call the SAME. `blocoDeEstrategiaParaAgente(estrategia)` sum scenario + angle + hooks + objections to the instruction (`instrucaoDeAbordagemFria(instruction, qualification, voz, estrategia)`; without `estrategia` the output is byte-for-byte as before). The block contains **only fixed template + numbers + niche vocabulary + codes from our closed vocabulary** — never name/address/`conteudo_resumo`, which are third parties and live in `dados` (`user`), far from `system` (otherwise the text from someone else's website would become a system instruction — injection from the side). Proved by test D (third sentinel absent from instruction).
* **Enrichment and audit are independent of channel; sending no.** Measured on VPS: all campaigns started use session `waha` WORKING; none use official API or BSP — nor could they: `validateConfig` requires `freeformOutsideWindow` (`store.ts:244`), that is, today only waha prospects; hetero-restriction channels (template/24h window) are rejected due to product decision, not due to lack of code. New provider (e.g. a BSP like Zenvia — which **does not exist** in the repo, `grep` zeroed) enters as 1 line in the `lib/channels/capabilities.ts` matrix + pattern in the lint, without touching any feature (invariant 1 of the channel doctrine). Enriching draft campaign candidate website without channel works the same.
* **Closing and greeting belong to the engine, not to this spec.** The `blocoDeModo` of the cold branch requires ONE open and easy-to-reject question — drawing closure on the server would conflict with this rule and make the copy vary for the wrong reason. No draw, no calculated greeting: the approach opens naturally and closes with an open question, as the engine dictates.
* **Mandatory adjustment of 1 rule in the engine** (measured in `lib/agent-engine/agent/abordagem-de-formulario.ts:169`): the branch `prospeccao_fria` today orders "don't show that you know more than the name of the business and the branch" — citing "your website is down" violates the letter of this rule. The surgical amendment: exception for **audit verified by the server** (given that the worker himself measured, on the date written in the field itself — never "now"), distinguishing "demonstrate that you know" (invasive, remains prohibited) from "cite verified public observation" (the sales hook). Without this amendment, the copy either disobeys the rule or does not cite the website. The PR changes the `blocoDeModo` rule + test; note (Evaluation) and address already travel in `dados` today (`worker.ts:231`) and do not need anything.
* **Enrichment never blocks queue or sending (fail-open).** Fetch/classification failure = `data.site` remains absent and the candidate returns in the next round of the button; strategy that fails = approach leaves without the 3 website lines (pattern of `stage-classifier`: suggests, never decides; without hint the turn continues). No error here pauses campaign, changes `status` or delays `next_send_at` — the same discipline as the watchdog that prefers to queue rather than drop.
* **Campaign Offers** (`ofertas: ("site" | "automacao_crm" | "automacao_n8n")[]`, default `["site"]`): the audit (`classe`, `problemas`, `checklist`) is factual and does not change — only the **reading** changes. `montarEstrategia(site, ofertas, nicho)` chooses the best angle per lead, based on the campaign's declared priority: without a website pulls angle `site`; high volume of evaluations + site-ok pulls `automacao_crm` (service queue) or `automacao_n8n` (integrations, spreadsheets, automatic follow-up); aggregator/only-network pulls the digital complement. The field lives in the campaign's `config` jsonb (extended Zod schema, current default = behavior of existing campaigns, without migration). The `instruction`/`qualification` of the campaign — which already personalize the model — carry the rest of the positioning.
* **Vocabulary by niche** (versioned data, not scattered code, **no new table**): base map in const (`clínica → "agenda de pacientes"`, `restaurante → "reservas e pedidos"`, etc.) + override by org in `organizations.settings` (jsonb that already exists). When the candidate has already become a lead in a pipeline, the `vocabulary` of the pipeline (`crm_pipelines`) takes precedence over the map. New niche = line on the map or in the org settings, never a code branch. The niche comes from the `search.niche` of the campaign.
* **Brand and voice by organization**: brand resolves from the database (`platform_branding`, `organizations.settings.branding`, `marcaDaSaida()` outside the DOM) — the new code does not contain a brand string (proved by ratchet). Salesperson's voice + vocabulary in `organizations.settings.prospeccao` (open jsonb, without migration; defensive reading with default; route `settings/prospeccao` with Zod + `requireRole(manager)` + `requireSupportWrite` + audit `prospecting.settings_updated`; card on the prospecting screen). It applies to closed use (tenant sales) and to the open source base: the same code, another brand and another voice.
* Paired proof (`docs/doctrine/paired-verification.md`): each scenario has 1 acceptance case measured in pairs — copy from the published agent **and** a direct call to `gerarAbordagemDeFormulario` with the same raw `dados`; the case only counts if both sides agree. The "Site down" scenario's pair exposes point 2 of this review (citing an outage that was only a timeout): the deterministic half (same raw `dados` → same dated `Auditoria` in both paths, absent if provisional; same "Pending check" strategy) is covered by unit tests; the live-model half awaits a key (no local `AI_GATEWAY_API_KEY` — see §6).
* **Jev: off the critical path, by design (INFERRED hypothesis — no conversion data yet).** The Jev (`lib/ai/decision/`) is a probabilistic cascade judge: the deterministic rule decides first and he is only asked where it said no/inconclusive; never blocks, remains silent or responds alone (only observes, records `jev_observacoes` and at most opens a notice in the Central; `disjuntor` + never launches). Technical facts (missing viewport, `CERT_*`, `http-404`) are not judgment — pure rule resolves, for free, for hundreds of candidates per tick. Reserved role (future spec, not this one): judge of **inconclusive cases** (e.g. "almost-empty" border, uncertain constructor) and **propensity to close by scenario+offer** when there is real conversion history to calibrate threshold — always behind config by org + circuit breaker, with fail-open for the deterministic default. The configuration surface for this future **already exists**: the new task appears in `/app/ai/providers` with the states `observando/decidindo/desligada`, without a new screen. Calling Jev per candidate today would be a cost without data to calibrate.

### 3.5 PageSpeed — later phase, not this

* Contract ready (`pagespeed` on `SiteEnrichment`, always `null` at this stage) and UX defined (optional key per organization, masked, with link and real validation before saving — never global env). Network and key are for an explicit later phase: each call takes 15–40s and does not fit within the tick's 180s deadline — it requires its own slow lane, outside this PR. Tripwire: first turnkey org + latency measurement. No key and no response, the screen shows "measurement unavailable".

### 3.6 Score with 4th category

```
score = min(max(nota-4.0,0),1)*40 + min(avaliacoes,100)*0.3 + site
site: sem-site 30 = agregador 30 > fora-do-ar 25 = ssl-invalido 25 > site-ruim 22 > site-ok 10
provisório: peso neutro 18 (não é classe de mérito — sem isso o não-verificado herdaria o peso do "fora do ar" e furaria a fila), motivo com sufixo "· verificação pendente"
```

(`agregador` scores as `sem-site`: in practice there is no website of its own — finding §1.1.) Formula mirrored in TS (queue) and SQL (ordering with pagination), as the reference system did with `calcular_score` + `SQL_SCORE`. House default (`score-formula.ts`): **score for no reason is not displayed** — the TS derives `motivo` from the calculation (which portion dominated, e.g. "high score + no website") and the queue shows both. The weights become a parameter per campaign's primary offer (`ofertas[0]`; for automation, volume of evaluations weighs more and site status weighs less) — same function, a table of weights per offer, each one locked per test. Ordering by score arrives via new parameter in `GET /api/v1/prospecting` (`ordenar=score`, validated enum, default maintains `created_at desc` — the current GET does not order anything beyond that). Thresholds become a constant named with a test; Weight tuning is a product change and requires new measurement.

### 3.7 Screen — inline audit, no new port, no new endpoint

The audit **extends the `LeadEnrichment` that already exists** (`components/inbox/LeadEnrichment.tsx`, powered by `crm-summary` reading `prospecting_candidates.data` with `collected_at` + warning "public data; may have changed") — new section after the company data with scoreboard (reputation + site class + points to correct), problems in layman's language, X-ray has/misses, strategy, "Reanalyze site" button and "Approach preview" button (generates the copy **without sending**, read-only; outside the submission window shows the warning instead of hiding, Agent Test convention). In the prospecting queue, the cell is just the summary (score + one-line verdict, skeleton in "To be checked") and the total opens in the "See details" modal — with 100 leads the full cell has no end. Same section in the cockpit of the prospecting screen, where the data already travels in `GET` (`_client.tsx:~1162`, anchored in the "Company website" link; Score badge in `~1183`; 5th KPI in header `~508`; ordering via §3.6). Inherited rule: **anonymized contact does not see enrichment** (`crm-summary:100`, `CRMSidePanel:727`) — the audit disappears together, without exception. **No PDF** (owner's decision on 10/10/2026). No new item in the sidebar (space limit documented in `catalogo.ts:128`).

---

## 4. Out of scope (written so it doesn't come back as "what if")

1. **Instagram via account automation** (`instagrapi`, personal session, DOM reader from WhatsApp Reference desktop app web): declined — ToS Meta, ban risk, no RLS/multi-tenant, out of channel WAHA (`lib/channels/` + `waha-adapter.ts`, `messaging-window.ts`, opt-out at `lib/opt-out/deteccao.ts`). Future social channel only via official API Meta, in its own spec.
2. **Diagnostic PDF**: cropped by owner; the inline audit is the deliverable.
3. **Any runtime besides Node 22**: no Python, no binary, no sidecar, no new container (packaging: `docker-compose.prod.yml` only `image:` published).
4. **Cold conveyor rhythm change** (`ritmo-da-esteira-fria.ts`), message window, opt-out or before-send chain: enrichment is public read + write to `data`; does not touch shipping.
5. **Rewrite `normalizeProspect`**: rewriting `website` in the insert is prohibited — the raw field is the URL that the network phase will fetch. The pure verdict (aggregator/no-site) is recorded at `data.site` in the insert itself; the rest of `normalizeProspect`'s contract doesn't change (details in PR).

---

## 5. Living System Checklist (answers with artifact, not promise)

```
Living System Checklist — enriquecimento de site
[1] Quem me alimenta?      cron/prospecting (route) → tickProspecting → candidatos com data.site IS NULL
[2] Quem eu alimento?      card do candidato (auditoria inline), score da fila, dados da abordagem fria
[3] Que registro eu emito? audit(prospecting.site_enriched) quando enriqueceu ≥1; instrumentation do tick
[4] Onde apareço na tela?  card do candidato em /app/prospecting (auditoria + estratégia + reanalisar)
[5] Por qual porta se chega? porta existente /app/prospecting (catalogo.ts:140); sem porta nova
[6] Anti-morte?            quem PRECISA DE REDE (sem data.site E com website preenchido, ou provisório vencido) = fila de pendentes visível e botão "Verificar sites" (rodadas em lote); quem não tem website já tem veredito sem-site derivado (`siteEfetivo`) e não fica em "A verificar"; provisório volta na próxima rodada; definitivo nunca é sobrescrito; reanálise manual; follow-up/cadência existentes cobrem o lead
[7] Onde se configura?     ofertas[] no config da campanha; a VERIFICAÇÃO é o botão "Verificar sites" na fila (sob demanda, lote de 30, prazo de 60s; o número ao lado conta só quem precisa de rede); voz + vocabulário em `settings.prospeccao`; PageSpeed: fase posterior (§3.5), tela mostra "medição indisponível" (falha visível, não silenciosa)
[8] Continuidade IA↔humano? estratégia + copy assistida; humano revisa e envia (token não inicia campanha — route.ts:122); buildHandoffSummary cobre a resposta
[9] Laço de retorno?       classes erradas corrigidas via "Reanalisar" + contagem de classes no audit; peso do score reajustado por medição, não por opinião
[10] Atualizei o mapa?     docs/architecture/*.json com aresta busca→enriquecimento→fila/abordagem (sem re-render: archify 2.11.0 recusa o formato — ver docs/architecture/README.md)
```

---

## 6. Test plan (what the PR needs to be green)

* **Unit (vitest, `lib/prospecting/`)**: derived class × fixture matrix (aggregator, dns, ssl, http-404, no-https, non-mobile, slow, constructor ×3 signatures→1 label, almost-empty, ok); SSRF through the house guard (literal, `unsafe_url:private_ip` definitive, `unsafe_url:dns_failed` provisional); **every redirect hop revalidated** (2nd hop refused: 1 fetch only, definitive down — red with revalidation only on the 1st hop); **body ceiling with `reader.cancel()`** (512KB in stream: cancel called, ≤300KB read — red with a ceiling 100× larger); **transient with 1 real retry** (2 calls, provisional `tentativas: 1`; freezes definitive at `LIMITE_TENTATIVAS`; minimum interval of 30 min between attempts with cases A/B/C in `tests/unit/prospecting-site-enrich.test.ts`); **DNS separated into proof and doubt** (`ENOTFOUND` → definitive immediately without retry or fetch; `EAI_AGAIN`/`ETIMEOUT`/no code → provisional; 3 doubt ticks do not freeze; private literal remains definitive — cases A–E in `tests/unit/prospecting-site-fetch.test.ts`); **provisional non-citable** (no `Auditoria` row, strategy "Verificação pendente" without hooks, neutral score 18 + suffix, definitive `Auditoria` with date); **preview without contact** (candidate with null `contact_id` generates `leadId: null`, never the candidate id — cases A and B in `app/api/v1/prospecting/route.test.ts`); aggregator filter over the real anonymized sample (hosts only); strategy by scenario × offer × niche (includes default `["site"]` = current behavior and niche fallback outside the dictionary); score with a 4th category and weights by primary offer; SQL↔TS of the score agreeing (includes `provisorio` branch); parameter `ordenar=score` (invalid enum = 422, default preserved); amendment of `blocoDeModo` (verified audit citable **with date, never "agora"**, rest of the rule intact) + truncation at `MAX_VALOR`; **stored preview (B1)** — stable audit key (stored anchors on `verificado_em`, derived anchors on the class, never "agora"), `previaValida` refusing a preview from an old measurement, `gravarPrevia` with a ONE-key merge and a mandatory organization filter and no lock (cases A/B in `tests/unit/prospecting-previa.test.ts`), route SAVING + auditing `prospecting.preview_saved` with fail-open (cases C/G in `app/api/v1/prospecting/route.test.ts`), strategy without a third party in the `system` (case D), own draft ceiling of 1200 with full discard above it (case E in `tests/unit/abordagem-de-formulario-rascunho.test.ts`) and the screen×send PAIR — same strategy and same preview on both sides (case F in `tests/unit/prospecting-worker.test.ts`).
* **Sabotage**: reversing 1 line of the rule (e.g. aggregator before fetch) and predicting which cases fall — "N reds of M, the predicted ones" in the body of the PR.
* **Invariants (`pnpm test:db`)**: enrichment from another org does not appear (isolation); `unique (organization_id, place_id)` intact; no new grant (the update uses the existing worker/service-role pool).
* **E2E (Playwright, 6 parts in CI)**: inline audit spec on `baseline.sql`'s fresh database (candidate with `data.site` fixed → summary on line, modal with strategy, reanalysis and preview without sending); records in `SPECS_PARTE_N` or `FORA_DO_CI` with motif + green `e2e-cobertura-completa.test.ts`. Component covered in `app/app/prospecting/_audit-site.test.tsx` (summary × modal × skeleton).
* **AI Pair** (§3.4): 1 case per scenario in a direct-agent pair, with the same raw `dados`. State: half deterministic in unit testing (citability per path); half with live model pending local key — no `AI_GATEWAY_API_KEY`/`ANTHROPIC_API_KEY`/`OPENAI_API_KEY` in this environment (measured: `Select-String` on `.env.local`, zero occurrences), so the live pair runs on VPS or CI with secret, never here.

---

## 7. Risks and exit doors

| Risk | Mitigation |
|---|---|
| Fetch on hostile/slow site stops the tick (deadline 180s) | timeout 8s + ceiling 30/org/round + rest on next tick; without fetch in aggregator/without-site (40%+ saved) |
| Misclassification burning approach | `site-ok` never generates repair angle; manual reanalysis; closed vocabulary prevents AI from inventing |
| VPS IP blocked by N sites | 6 parallels, 1 retry only in transient, without enriched re-fetch; configurable throttle if future measurement is required |
| PageSpeed no key/quota | best-effort + `null` visible; key per org when available |
| Weight of the score becomes guesswork | weights of this spec + test crashing; retuning only with new measurement |

---

## 8. What was NOT measured (separates measurement from reporting)

* Real latency/quota of PageSpeed (no key on VPS); 60s timeout of the reference system not adopted without measuring.
* Sample with DNS-dead and with `lento >5s` (none in the 20); rule exists, edge cases enter the PR with synthetic fixtures.
* Memory pressure with real 200KB × 6 parallel pages (local spike used `example.com`; worker ceiling covers, but PR measures with 20 real and `docker stats`).
* Screen test and sabotage: implementation phase, not this spec.
* Instagram official, SDK, marketplace, core feature extraction: do not exist and are not promised.
* Alternative search source (official Places API): outside this spec, but without a new table when it arrives — `map_provider_credentials` (org, provider, encrypted key, last4) **already exists** and is reset on the VPS; dispatch by org (`provedorDaOrganizacao`) also already exists. It's the natural fit for the next spec.

---

## 9. Done criterion (Definition of Done applicable)

typecheck/lint/`lint:channels`/`lint:role-rank` zero; unit + green change invariants + e2e; `audit()` where there was a mutation; Zod in external inputs (reanalysis/preview actions, `ofertas[]`, `settings.prospeccao`); no new tables/columns/grants (or full triples if they arise); visual proof of the inline audit; Living System Checklist answered above; map at `docs/architecture/` updated; fragment `.changes/` (`capacidade_nova`) in PR — never section by hand in `CHANGELOG.md`.
