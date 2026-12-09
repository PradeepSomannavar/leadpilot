# Spec 25 — External bank ready recipes: from WhatsApp to the pipeline (phase 2)

Status: **PROPOSAL**. CONFIRMED base on Spec 20, Spec 23 and the code mentioned;
the rest is proposed decision, not existing behavior.

References to the code cite the symbol; when they bring line, it has been checked
in main `330ead5ca` (16/10/2026) and you can use any merge — look for
symbol. The `external` origin convention for orders (`external`, id
`<plataforma>:<id>`) is that of section 1.79.0 of `CHANGELOG.md`.

Prerequisite: Spec 23 (MySQL dialect + released sources) accepted and merged.
This spec is the product layer on top of the engine — with two explicit revisions
to Spec 23, marked in "Revisions to Spec 23" (accepted by the maintainer on 10/16/2026:
revenues per family in the nucleus, within the external bank module, which is born disconnected), not reopening
silent.

## Objective

A lay user — real estate owner at WordPress, store owner at WooCommerce,
car retailer in a PHP system — connects the bank, chooses a ready-made recipe,
and the agent starts responding on WhatsApp with live data ("3 apartments of
2 rooms in Asa Norte up to 600 thousand", one per message, photo with caption). When
the customer shows interest, the agent moves the conversation into the pipeline and the
service begins. It's a CRM: reading that doesn't become a lead is window dressing.

What changes in relation to Spec 23, in one sentence: the VIEW at the origin is no longer the
single path and turns advanced mode; the default becomes the ready recipe
(pre-written and revised JOIN) + parameters filled in on screen and in conversation.

## Not measured (measure before implementing)

| # | What is not known | Test that measures |
|---|---|---|
| C1 | The real dialect of each family. ACF and JetEngine change between versions: `meta_key` names, relationship format (loose ID vs. serialized), own relationship tables. **NOT MEASURED**. | Integration against real copy of WP+ACF and WP+JetEngine (fixed versions): runs each recipe and checks lines, photos and taxonomies. Revenue that was not approved here will not be released. |
| C2 | How much does a recipe answer cost in tokens (rows × columns × photos). **NOT MEASURED** — INFERRED that 3–4 properties with photos overwhelm the context if they come in one piece. | Measures tokens per response in each recipe and sets the ceiling of items and bytes per item from that measured. |
| C3 | What submission accepts per image via URL (type, size, time). **MEASURED on 11/10/2026** on the number connected by QR Code: jpg, png and webp accepted, from small to 99.7% of the ceiling (see "C3 measured" in R4). The official Meta channel remains unmeasured. | Actual sending via adapter with URLs of recipes (jpg/png/webp, up to the ceiling of D7); records accepted/refused and time. |
| C4 | How many items per turn do not irritate (2? 3?). Arm "4" is out: it would require changing the send knob. **NOT MEASURED**. | Test in pairs with real people: 2 and 3 items; records which volume generated response vs. silence. The test design first resolves the shipping budget (I4 of the review): the test measures irritation, not the ceiling. |
| C5 | How long does the execution trail keep the result of the recipe and in what wording. **NOT MEASURED**. | Reads `lib/ai/runtime/serialize.ts:53-66` + configured retention; the finding becomes an explicit rule in D8. |
| C6 | If photo URL can become SSRF (photo pointing to internal IP). **NOT MEASURED**. | Test with photo URL for internal host: send must refuse before fetch. |
| C7 | MariaDB. It remains outside, as in the Spec 23 D1. | — |

## Decisions

| # | Theme | Decision |
|---|---|---|
| D1 | Phase scope | Ready-made recipes per family (standard) + VIEW at the source (advanced) + photo per validated URL (proposal; confirmation goes to the PR of the party sending the photo) + trip to the pipeline via `crm_create_lead`. No free SQL in v1. |
| D2 | v1 Families | `woocommerce` (products/orders), `wordpress` (the **content of any type of post** — properties, vehicles, courses, menu; ACF or JetEngine standard mode), `tabela-direta` (flat tables, column = data; the JetEngine CCT is a **model** of this recipe, not a separate recipe). Artisanal system with its own relationship: no recipe — falls into advanced (VIEW). |
| D3 | Where the recipe lives | Template + parameter schema in **code** (versioned, reviewed, shipped in `update.sh`). The **instance** (recipe X + parameters filled in on the screen) is recorded in our Postgres, on the connection row (`jsonb`, RLS per org — same mechanics as the `sources` of Spec 23 D3/Slice 2a). A new column proposal follows the triple (migration with `-- manifest:`, idempotent appendix in `baseline.sql` with `add column if not exists`, new columns at the END of any view list, `revoke`/`grant` reissued if `_safe` changes, no line in `MANIFEST.md`, `pnpm checar:colisao-de-migration`); its own table only through the ADR-0002 provisioning function — maintainer decision. Precedent of the `sources`: the `receitas` column stays **outside** the `_safe` view and the `COLUNAS_SEGURAS` lists (only the count is exposed); the array is read only by the server with `organization_id` in the filter. |
| D4 | Execution | Template + validated parameters (Zod) → linked placeholders, never concatenation. SELECT-only validator + tables allowed before running. The recipe JOIN tables go through the same list of sources released as Spec 23 D7, at the same single point of application (`tabelaLiberada`/`colunasLiberadas`/`aplicarAoCatalogo` in `lib/external-db/fontes.ts`, applied in `criarDialetoPostgres`, `lib/external-db/dialeto.ts`): table outside the list → `fonte_nao_liberada`; the recipe never steals from the list. Execution in the dialect armature: read-only transaction + timeouts (`lib/external-db/conexao.ts:127-147`, CONFIRMED) and ceilings (`max_rows`/`max_filters`/`max_response_bytes` at `lib/external-db/credenciais.ts`, cell truncation at `lib/external-db/leitura.ts:23`, tool byte ceiling — CONFIRMED). Nothing from the origin is persisted as an entity: the result returns to the turn and what remains is the trace of the execution under the rules of D8; audit with no values (default `dados-externos.ts:17-22`, CONFIRMED). |
| D5 | ACF vs. JetEngine | Recipes separated by family; the system **suggests** through heuristics (existing tables + `meta_key` sample), the final word belongs to the admin on the screen. The heuristic runs only in the admin preview path (read-only); in a tie (both present, remains of `meta_key` legacies), suggest both and the admin chooses. No recipe is released without the green C1 in that family/version. |
| D6 | Flow WhatsApp → pipeline | Up to the C4 ceiling (initial proposal: **2** — the sending ceiling per turn is 3, `DEFAULT_MAX_SENDS_PER_TURN` in `lib/agent-engine/agent/inbound-turn.ts`, CONFIRMED, and each item consumes one sending; 4 items require changing the knob, outside of v1), one item per message `send_message` (photo + caption; diverges from the internal pattern of N photos in a message in `lib/agent-engine/agent/fotos-do-produto.ts:100-111` — here one item = a mappable interest; friction with the anti-ban enters the test). Explicit interest → `crm_create_lead` (`lib/mcp/tools/leads.ts:236-260`, CONFIRMED: `pipeline_id` + `stage_id` required). PROPOSED contract (maintainer's decision): `source: "external"`, reference in unique format `<familia>:<id>` (e.g.: `acf:4821`) in `description` + note in the lead; target pipeline/step = default configured in the recipe instance (no default, warning in Central instead of lead — checklist item 4); repeated interest in the same item updates instead of duplicating (contact+reference dedup rule, to be designed in R5). |
| D7 | Photo by URL | External fetch canonical guard: `assertUrlDeMidiaSegura` (`lib/messaging/media/url-de-midia-externa.ts:34`, CONFIRMED — textual + destination resolved, with the exception of signed Storage) + size ceiling + C3 timeout; C6 is the gate. No host equality (bank `localhost`/container vs. photos on domain/CDN — equality would kill the layman's case); without canonical custody, without sending. Media failure never takes down the text (send without photo and register). Caption inherits `LIMITE_DA_LEGENDA = 1024` (`lib/agent-engine/agent/fotos-do-produto.ts:23-24`, CONFIRMED): overflow comes out as text before the photo. WhatsApp doesn't have a "card": photo with caption is the format. Revised in R4: see "Revisions to D7 and out of scope". |
| D8 | LGPD/trace | The result of the recipe goes through the execution trail (`ai_agent_runs.tool_calls`, writing by key + cut — point raised in the #2527 screening). The fixed spec: what is redacted, the slice by field, and the retention — explicit before the first slice. |

## D8 scope rule (written in R1)

What was measured before writing the code:

- `lib/ai/runtime/serialize.ts:16-29` (`redactValue`): writes only by the keys `authorization`, `api_key`, `token`, `password`, `cpf` and cuts long string at 500 + `...[truncated]`. **Does not cover** `email`, `telefone`, `endereço`, `hash` — and **does not cover** the `linhas` field of an external bank query. A product line with price, SKU, inventory and title would go in one piece to `ai_agent_runs.tool_calls`.
- `lib/ai/runtime/serialize.ts:53-76` (`serializeSteps`): records `result: redactValue(result)` of each tool. If the `crm_consultar_receita` tool returned the lines, they would go to the trail.
- `lib/retention/politica.ts`: there is no purge for `ai_agent_runs` time (migration 0587 purges seven other tables without touching `ai_agent_runs`, checked in its file). What exists is contact writing (`fn_lgpd_redigir_tool_calls`, baseline:43935-43960), which leaves the skeleton (`{step, tool_name, redacted}`) and removes the content.

A regra, escrita na R1:

> The trace of `crm_consultar_receita` stores the arguments **without the search parameter values** (just the names) and the result **ONLY as count of rows + columns + `truncado`. No lines from the source go to the trace.**

How it is implemented (not just in the text):

- `lib/ai/runtime/serialize.ts` won the set `RESULTADO_RESUMIDO` with the key `linhas` (`serialize.ts:16-17`). Any tool result with a key in this set has the array replaced by `[N itens resumidos pelo rastro]` (`serialize.ts:23-27`), never the contents. This goes for `crm_consultar_receita` and for any other tool that returns `linhas`.
- The tool `crm_consultar_receita` (`lib/mcp/tools/receitas-externas.ts`) returns the lines already serialized and truncated by the dialect to the model, but in the trace (`serializeSteps`) the field `linhas` is replaced by the summary — so the serialized JSON of `ai_agent_runs.tool_calls` **does not contain any line values**.

Teste: `lib/ai/runtime/serialize.test.ts` takes a single sentinel value (`__SENTINELA_WOOCOMMERCE_42__`) on a line and proves that it does **not** appear in `serializeSteps`'s serialized JSON.

## Revisions to Spec 23 (accepted by maintainer on 10/16/2026)

Two, explicit — in the precedent of the "Spec 20 D6 Revision" block of the same
Spec 23:

1. **Code per family in core.** Spec 23 D2/D6 prohibits "connector WordPress"
with `if` by provider and send recipes in documents. JOIN templates by family in
`lib/external-db/receitas/<familia>.ts` are specific code per provider in the
core — defensible evolution (the revised JOIN is the product), but revision, not
continuity. Possible opt-out: Revenues as out-of-core data — without
own executor, which makes D4 unfeasible; registered here for the decision to be
   informada.
2. **Saved query arrives.** Spec 23 put "saved query by source" in out of
scope; the recorded instance (D3) is this item arriving, restricted to templates
revised (no free SQL — that one is still out).

## The flow of the apartment (if accepted)

1. Client at WhatsApp: "I want a 2-bedroom apartment in Asa Norte for up to 600 thousand".
2. Agent runs the `wordpress-conteudo` instance of the connection to these filters, live, read-only.
3. Respond to up to 2 messages, one per property: photo + caption (address, price, rooms).
4. Customer: "I'm interested this second" → `crm_create_lead` (`source: "external"`, `acf:4821` in the description + note, pipeline/default stage of the instance) → service continues in the pipeline.
5. Same script applies to product (WooCommerce) and car (direct table).

## Surface (proposal)

- `lib/external-db/receitas/<familia>.ts` (new): template, parameter schema, allowed tables (including family taxonomy ones: `wp_terms`/`wp_term_taxonomy`/`wp_term_relationships` in WordPress, Woo taxonomies wherever applicable — the meta-vs-taxonomy point decided in the C1 of each family; the R2 of WordPress already resolves the point: the category is included in the recipe, and the administrator chooses whether the data comes from the field or from category), photo field, ceiling.
- Column `receitas jsonb` in `external_db_connections` (triple) + central Zod validation (never loose path in the UI — anti-pattern 6 of `CLAUDE.md`).
- Agent tool `crm_consultar_receita` (discover instances + execute with params) + catalog entry with `modulo: "banco_externo"` (defect 1 of #2527 screening is not repeated).
- `send_message` wins `imagem_url` (optional, under D7 rules); `produto_codigo` (internal catalog, `inbound-turn.ts`, CONFIRMED) remains as is.
- Screen at `/app/integracao-dados`: choose recipe, fill in parameters, mark sources, preview (preview with real data only for `admin` — `requireRole("admin")` — audited by counts, never values; preview crosses sources or declares exemption).

## Out of scope

- Writing in the external bank; Free SQL typed by admin (future, with review and allowlist of tables).
- Seamless sync for CRM entities; batch media copy to our Storage. The photo of a submission is saved in the conversation from R4 (see "Revisions to D7 and out of scope").
- MariaDB; WP-REST/application password (future HTTP family, as in 23).
- Artisan system with its own relationship (advanced copper mode).

## Tests and proof

- Unit: SELECT-only validator (sabotages: `INSERT`, `;--`, table outside the list, parameter pasted), render of each template with invalid params.
- Integration (real MySQL/WP): C1 per family + C3 + C6.
- Isolation: instance of another org is not found (gap 1 in the #2527 screening, applied here since day 1).
- Pair test (doctrine `docs/doctrine/prova-em-par.md`): C4 with people + e2e from the apartment flow (question → 3 photos → interest → lead in the pipeline with external reference).

## Delivery order (one PR per slice)

| Slice | What delivers |
|---|---|
| R1 | Recipe `woocommerce` + instance + tool (no photo, no pipeline; requires written D8 scope rule) |
| R2 | Recipe `wordpress-conteudo` (the content of ANY post type; requires green C1 — measured on 10/21/2026) |
| R3 | Recipe `jetengine-imoveis` (Custom Content Types) + `tabela-direta` |
| R4 | `imagem_url` on shipping (requires C3/C6 green) |
| R5 | Trip to the pipeline (D6: contract, destination pattern, dedup) + apartment e2e |
| R6 | Layman's Runbook (D8 scope rule already entered before R1) |

## Living System Checklist — recipes (summary)

1. Nothing is an island: recipe without an instance does not appear to the agent; instance without marked sources returns `sem_fontes_liberadas`, never silence.
2. Human↔AI continuity: the grid shows what the assistant sees; the lead carries the external reference for the human to continue where the robot left off.
3. Universal and visible log: audited execution without values; failed media recorded.
4. No demand without a next step: interest without a configured pipeline becomes a notice in the Central, not a hole.
5. Information with purpose: C2 item/byte ceiling — the model receives what fits the decision, not the bank.
6. Configuration with surface: parameters in Portuguese on the screen; no SQL in the eyes of the layman.
7. Every loop closes: a photo that doesn't load, a recipe without results and an unavailable pipeline have a response and a record — all three.

## R1 delivered: what changed

Slice R1 (recipe `woocommerce` + instance + tool) delivers:

- `lib/external-db/receitas/tipos.ts` — `DefinicaoDeReceita` and `InstanciaDeReceita`
- `lib/external-db/receitas/woocommerce.ts` — recipe `woocommerce-produtos` (JOIN posts+postmeta, parameters `termos`/`preco_max`/`so_em_estoque`/`limite`/`ordem`; each term accepts plural and also searches the summary `post_excerpt`; ceiling = limit × terms, up to 20)
- parameter `ordem` of recipe `woocommerce-produtos`: `antigos` is the default; `recentes` becomes `order by ID desc` and `desc` is fixed in the code, it never comes from the agent
- `lib/external-db/receitas/sql-mysql.ts` — `quotarIdentificadorMysql` and `escaparLikeMysql` in a single file (backticks and LIKE), reused by all recipe families; R2/R3 matter from here
- `lib/external-db/receitas/registro.ts` — map `RECEITAS` and `receitaDe(id)`
- `lib/external-db/receitas/validador.ts` — `validarConsultaDeReceita` (SELECT-only, no `;`/`--`/`INTO`/`SLEEP(`/etc., tables allowed)
- `lib/external-db/receitas/instancias.ts` — `instanciaDeReceitaSchema`, `lerReceitasDoBanco`, `validarFixosDaReceita`
- `lib/external-db/dialeto.ts` — `Dialeto.executarReceita` + checking `tabelaLiberada` on `criarDialetoDeLeitura`
- `lib/external-db/dialetos/mysql/dialeto.ts` + `leitura.ts` — `executarReceitaMysql` (armor `consultarMysql`, serialization `0x`, cut by items and bytes)
- `supabase/migrations/20261022120000_0706_banco_externo_receitas.sql` — column `receitas jsonb`, shape CHECK, view `_safe` with `receitas_count`
- `supabase/baseline.sql` — idempotent appendix of 0706 before end
- `lib/external-db/receitas/instancias.ts` + routes `PUT /recipes` and `POST /recipes/preview` (admin, audit counts only)
- `lib/audit/actions.ts` — `external_db_recipes.updated` and `external_db_recipes.previewed`
- `lib/mcp/tools/receitas-externas.ts` — tool `crm_consultar_receita` (list/execute, `ctx` organization)
- `lib/mcp/tools/catalogo/receitas-externas.ts` + `index.ts` — catalog entry with `modulo: "banco_externo"`
- `lib/mcp/tools/index.ts` — `crmConsultarReceita` in `allTools`
- `lib/ai/runtime/serialize.ts` — `RESULTADO_RESUMIDO` with `linhas` (rule D8)
- `app/app/integracao-dados/[id]/_components/ReceitasProntas.tsx` — "Ready recipes" section (MySQL only)
- `app/app/integracao-dados/[id]/page.tsx` — passes `db_type` and renders `ReceitasProntas`
- `lib/i18n/dicionario.ts` — Spanish entries for new texts
- `lib/hooks/external-db/useReceitasDaConexao.ts` — read/save/preview hook
- `docs/architecture/banco-de-dados-externo.architecture.json` — new parts with ≥2 edges
- `docs/threat-model.md` — new surface entry (preview + tool)
- `.changes/banco-externo-receitas-woocommerce.md` — `impacto: capacidade_nova`, `secao: adicionado`
- Tests: `validador.test.ts`, `woocommerce.test.ts`, `serialize.test.ts`, `receitas-externas.test.ts`, `dialeto.test.ts` (executarReceita not released), `apendice-0706-banco-externo-receitas.test.ts`
- Spec 25: section D8 written and this list
- e2e: `tests/e2e/banco-externo-receitas.spec.ts` registered in `SPECS_PARTE_1` of `.github/workflows/e2e.yml` (not run here — CI verdict)

Destino: core, inside the external bank module, which is born offline (revision 1 of Spec 25, accepted by the maintainer).

## R2 delivered: WordPress content, from any niche

The R2 slice delivers the recipe **`wordpress-conteudo`** — the content of a website
WordPress, from **any type of post** — plus the "Properties" model and the screen that
assemble the configuration.

### The owner's decision (21/10/2026): the recipe is no longer from ONE niche

**What was measured.** In a real WordPress — **ACF 6.8.10** (free) +
**JetEngine 3.5.8**, MySQL **8.0.45** —, the typical registration of a real estate agency
(16 properties) keep **neighborhood and city only as CATEGORY**: taxonomy
hierarchical `localizacao` (City › Neighborhood), plus `tipo_imovel` and
`finalidade`. The price, rent, rooms and situation are fields
(`meta_key`).

**What the previous recipe returned: ZERO properties.** Four causes, all
measurements:

| # | Causa | Efeito |
|---|---|---|
| 1 | the neighborhood was a **mandatory** junction and only came from `meta_key` | no property had the field → the list was empty |
| 2 | the price was **obligatory** joining | rental-only property (no sale price) disappeared |
| 3 | the situation **was not filtered** | property sold was offered to the customer |
| 4 | type and purpose **were not read** | the search for "house" or "for sale" did not filter |

**The decision.** The recipe becomes **"WordPress content (any type of
post)"**, and the administrator is the one who says the type of post, which fields the site
guard and where each one comes from. Three reasons, all written down:

1. **A vehicle, course or menu website stores its data
way** (post type + `wp_postmeta` + categories) and I couldn't use the
   receita: the real estate fields were fixed in the code.
2. **A recipe from a niche only tends to be an EXTENSION, not a core**
(`docs/doctrine/extensoes.md`). The core remains useful with zero extensions.
3. **The "Properties" continues to exist — as a MODEL**: a configuration that
pre-populates the screen (one click), no niche code in the recipe.

**What R2 preserves** (measured on 10/21/2026: 10 correct searches in each
realistic registration, by engine and screen — Preview): LEFT JOIN by
field (no field is required — the rental-only property is not priced
sale), the `precoNumero`, the child/root level rule, the purpose per
**equality**, "hide", `group_concat` (a property with two terms in the
same taxonomy comes out ONCE), term tables released only when there is
category mapped, and the field deleted = key removed.

### The new revenue contract `wordpress-conteudo`

**Fixed (the admin, on the screen)** — `.strict()`, all validated by regex:

```
prefixo: string (default "wp_")
post_type: string
campos: Array<{
  chave: /^[a-z][a-z0-9_]{0,31}$/,
  rotulo: string (1..40),
  meta_key: /^[A-Za-z0-9_\-]{1,64}$/,
  tipo: "texto" | "numero" | "preco",
  filtro: "nenhum" | "contem" | "minimo" | "maximo"
}> (1..15)
categorias: Array<{
  chave: /^[a-z][a-z0-9_]{0,31}$/,
  rotulo: string (1..40),
  taxonomia: /^[a-z0-9_-]{1,32}$/,
  nivel: "qualquer" | "filho" | "raiz" (default "qualquer"),
  filtro: "nenhum" | "contem" | "igual"
}> (0..6)
esconder?: { meta_key: (regex), valores: string[] (1..10) }
```

Zod rules, with readable message in Portuguese:

- the **key** is unique across fields and categories, and unlike `id`,
`titulo` and `link` — the output already uses these names;
- a **key is born from the label** (without accent, lower case, `_`): whoever operates it does not
enter the key. It remains editable in the "advanced" screen, and a label
repeated does not become the same data twice (`preco`, `preco_2`);
- filter **`contém` only in `tipo: "texto"`**; **`mínimo`/`máximo` only in
`numero`/`preco`** — a number does not match per piece of text, and a text does not
has "minimum";
- a **category** matches `contém` (the piece of text) or **`igual`**
(the name OR the slug, for equality — is the current behavior of the purpose);
- `esconder`: the `not exists` on the field, with the values to hide.

**Search (the agent)** — `.strict()`: `{ filtros?: Record<string, string|number>, limite?: 1..5 }`.
O teto continua 5.

The **set of keys is instance dependent**, and this is the new part:

- a filter that the instance **does not have** is **readable ERROR**
(`ErroDeFiltroDesconhecido`), never silence: return the entire list
as if the filter had been applied, delivers to the customer what he ordered
to **not** see;
- a filter that the instance has but **does not filter** (the data is mapped without
filter) is also an error — for the same reason;
- the value must be of the **type that the filter requests**: number for `mínimo` and
`máximo`, text for `contém` and `igual`.

**Output**: `id, titulo, <cada campo pela chave>, <cada categoria pela chave>,
link`. No image (`imagem_url` is R4, as in R1).

**The filters that the instance accepts** are included in the tool's list
`crm_consultar_receita`, derived from the fixed: "available filters: year (Year,
minimum); mark (Marca, contains)". Without this line, the agent guesses the name of the
filter — and get it wrong.

### The "Property" model (data only)

`lib/external-db/receitas/modelos-wordpress.ts` — MODEL is **configuration**,
not code: it pre-populates the screen and nothing else. "Blank" is the other
template (no suggested post type: each person's site calls it what they
flame).

- **fields**: `codigo` (Code, text, none), `preco` (Selling price, price,
maximum), `aluguel` (Rent, price, maximum), `condominio` (Condominium, price,
none), `quartos` (Rooms, number, minimum), `suites` (Suites, number,
minimum), `banheiros` (Bathrooms, number, none), `vagas` (Vacancies, number,
minimum), `area` (Area, number, minimum);
- **categories**: `bairro` (Neighborhood, `localizacao`, child, contains), `cidade`
(City, `localizacao`, root, contains), `tipo` (Type, `tipo_imovel`, any,
  contains), `finalidade` (Purpose, `finalidade`, any, equal);
- **hide**: `status_imovel` → sold, rented.

The `meta_key` and taxonomies are **suggestion**: each person's website names the
things her way, and the administrator adjusts it on the screen.

### The screen

`app/app/integracao-dados/[id]/_components/ReceitasProntas.tsx`:

- **"Add recipe" CHOOSE the recipe** (label + short description). O
  The defect was "add" taking the first one from the list and always creating the
  WooCommerce. Editing a saved instance does **not** change the recipe — and
  revenue can have **several** instances in the same connection (real estate and vehicles
  on the same website), so the list no longer hides recipes already registered;
- to `wordpress-conteudo`: "Post type", "Start from a template"
  (Properties and Blank — only exchange with confirmation if there is already something
  typed), the editable list of **fields** (label, site field, type,
  filter; add and remove) and **categories** (label, category in
  site, level, filter), and "Hide items" (field + values);
- the key comes from the label and is editable in "advanced";
- o 422 shows the human-readable label of the failed path — now with the **index
  of the line** ("campos.1.key"), so the screen knows which data to correct.

### What R2 delivers (files)

- `lib/external-db/receitas/wordpress-conteudo.ts` — the recipe: SQL, Zod
  of fixed and search, validation of filters against the instance and
  description of filters;
- `lib/external-db/receitas/modelos-wordpress.ts` — the "Property" model and the
  "Blank" (data only);
- `lib/external-db/receitas/erros.ts` — `ErroDeFiltroDesconhecido`;
- `lib/external-db/receitas/taxonomia.ts` — no longer knows the fixed set
  of categories (the category becomes a LIST, with the key and taxonomy
  of each);
- `lib/external-db/receitas/tipos.ts` — the `wordpress` family and the
  `descreverFiltros`;
- `lib/external-db/receitas/registro.ts` — the recipe enters the register;
- `lib/external-db/receitas/instancias.ts` — Zod's motif in 422 becomes
  bring the line index;
- `lib/mcp/tools/receitas-externas.ts` — the list shows the filters for each
  instance, and an invalid filter comes back as a readable error;
- `app/app/integracao-dados/[id]/_components/ReceitasProntas.tsx` — the screen;
- `lib/i18n/dicionario.ts` — new texts in Spanish;
- Tests: `wordpress-conteudo.unit.test.ts` (real estate SQL **E** of
  vehicles, the Zod, the filters, the errors), `instancias.unit.test.ts` (the path
  with index), `receitas-externas-listagem.test.ts` (the filters in the listing),
  `ReceitasProntas.wordpress.test.tsx` (the new screen) and
  `tests/mysql/receita-wordpress-conteudo.test.ts` (real MySQL 8: a
real estate agency and vehicle store, in BOTH formats — ACF with the pair
  `_campo` and JetEngine in standard mode with another `post_type`);
- `.changes/banco-externo-receitas-wordpress-conteudo.md`.

Destino: core, inside the external bank module, which is born switched off.

### The measurement of 10/21/2026 (the one that supports the contract)

> **C1 (ACF) measured on 10/21/2026** against WordPress 6.x + **ACF 6.8.10 (free)** + MySQL **8.0.45**,
> post type `imovel` and fields created by ACF's own API (`acf_import_post_type`,
> `acf_import_field_group`) and values recorded with `update_field()` — the same screen path.
> Real recording: each field becomes the pair `wp_postmeta` (`preco` = `650000`, `_preco` = `field_preco`), field
> `number` keeps the pure number, `select` keeps the key (`venda`). The code recipe was executed by
> production path (`montar` → `validarConsultaDeReceita` → `executarReceitaMysql`) with a MySQL user
> with `SELECT` only on `wp_posts` and `wp_postmeta`, TLS `require`. 8 cases, all with the expected result:
> no filter (5 published; the draft does not appear), neighborhood `centro` (finds `Centro` and `centro`),
> `quartos_min` 3, `preco_max` 500000, city `votorantim`, neighborhood with literal `_` and `%`, neighborhood `_`
> alone (does not become a wildcard: 1 line), `limite` 2. ACF Pro is not necessary: the recipe only reads fields
> simple.

> **JetEngine in standard mode (post type, CPT) measured on the same day**, JetEngine 3.5.8: post type
> `imovel_jet` and 6 fields created by the JetEngine screen; a property saved by the WordPress edit screen
> writes each field as a single line to `wp_postmeta` (`preco` = `520000`, `imagem` = `17`, the attachment id),
> equal to ACF minus the pair `_campo`. The same recipe, with `post_type` = `imovel_jet`, got the same 8 correct
> cases (4 published, hidden draft). That's why the label is "Content of WordPress (any type of
> post)": the id `wordpress-conteudo` covers both. Recipe `jetengine-imoveis` (R3) is now only for
> Custom Content Types (CCT). Unmetered: JetEngine's "Custom Meta Storage (Beta)" option, which stores
> fields in their own table. For R4: at JetEngine the photo usually stays in its own media field (id
> in the attachment), not in the featured image — the photo field must be chosen by the admin.

> **CATEGORY C1 (21/10/2026)** was measured in the same environment: the three term tables of WordPress
> (`wp_terms`, `wp_term_taxonomy`, `wp_term_relationships`) with the hierarchical `localizacao` taxonomy
> (Sorocaba › Center; Votorantim › Center). With the neighborhood and city read from CATEGORY, the recipe finds the
> property by neighborhood (`exists` on `term_relationships`), by level (neighborhood = term that has a term
> above; city = term that does not have), and by purpose (name **or** slug of the term — the measurement of 10/21
> matched by piece of text; delivery home for **equality**, and the difference is in the limitation below). O
> property with TWO terms in the same taxonomy comes out **once** once, with both names in the same cell (`group_concat`).

**Stated limitations (measured, not estimated):**

- the filter for **unmapped** data does not apply: the search returns what it has,
  and incomplete mapping is the administrator's decision (Zod refuses to
  source duplicity, not absence);
- `link` comes from `wp_posts.guid`, which WordPress **doesn't** update when the site
  changes domain: the content link continues to point to the old domain;
- `meta_key` repeated in the same post (migrated base) **repeats the content** in
  lista: the recipe makes a join per field and does not deduplicate the post;
- the purpose by category matches **equality** of the name or slug: the term
  it must be called exactly "Sale"/"Rent" (or have the slug "sale"/"rent").
  A term "Sale and Rent" is **neither** "sale" nor "rent" — nor is it "Lease."
It's on purpose: marrying a piece of text used the term "Sale and Rent"
  entering both searches, and the client received property for the wrong purpose.

What R2 **doesn't** bring (and continues in the following sections): photo/`imagem_url`
(R4), JetEngine CCT and direct table (R3), trip to the pipeline and automatic suggestion
of fields (R5), layman's runbook (R6).

## R3 delivered: direct table (any flat table) + model JetEngine CCT

Recipe `tabela-direta` reads a flat table from the external bank: one row =
one item, one column = one piece of data. The administrator says the table, the id column,
the title column, and maps each piece of data (label → column, type text/number/
price, filter none/contains/minimum/maximum/equal). It's the SAME editor
"Fields" from R2 (`CampoMapeado`, same reserved keys, `chaveDoRotulo`/
`chaveUnica`, item ceiling 5), no JOIN, no taxonomy, no category, no
photo (it's the R4). Optional: "only show when <coluna> = <valor>" (e.g.: `
cct_status = publish`) e "esconder quando <coluna> in <valores>" (ex.: `
situacao = vendido`).

The JetEngine CCT became a **model** for this recipe ("JetEngine — type of content
(CCT)"): fills in the table `<prefixo>jet_cct_<slug>`, the id `_ID`, the
title column `titulo`, "only published" `cct_status = publish` and the fields
of real estate. There is no longer a recipe `jetengine-imoveis` separated with fields
fixos: the CCT is a direct-table model, and the "Blank" model is also
exists.

### What changed
- `lib/external-db/receitas/tipos.ts` — family `tabela-direta` added to `FamiliaReceita`.
- `lib/external-db/receitas/tabela-direta.ts` — `RECEITA_TABELA_DIRETA` (id `tabela-direta`, family `tabela-direta`): Zod of fixed and search, `tabelas()` = only the table informed, `colunas()` = the mapped columns (lock of sources/columns released — D4), `montar()` with `?` always, identifiers with `quotarIdentificadorMysql`, output nickname quoted, price with `precoNumero`, unknown filter = error (same pattern as `validarFiltrosDaBusca` from R2).
- `lib/external-db/receitas/modelos-tabela-direta.ts` — model JetEngine CCT (real estate) and "Blank".
- `lib/external-db/receitas/registro.ts` — the revenue `tabela-direta` recorded in the revenue map.
- `app/app/integracao-dados/[id]/_components/ReceitasProntas.tsx` — "Add recipe" offers all three recipes; direct table editor with the same components/fields style as R2 + table, id column, title column, "only show when" and "hide when"; model applies with 1 click and asks before deleting what has already been typed.
- `lib/i18n/dicionario.ts` — new sentences with translation `es` (without repeating key).
- `lib/mcp/tools/receitas-externas.ts` and catalog — the new recipe appears with the filters that the instance declared (`descreverFiltrosDaInstanciaTabelaDireta`). D8 continues: the trail only keeps count.
- `lib/external-db/receitas/tabela-direta.unit.test.ts` — unit (SQL, `?` = values, quoting, unknown filter, validator with and without freed table, unfreed column refused).
- `app/app/integracao-dados/[id]/_components/ReceitasProntas.tabela-direta.test.tsx` — screen (choose recipe, CCT model, edit, PUT).
- `tests/mysql/receita-tabela-direta.test.ts` — real MySQL 8: real CCT table (`_ID`, `cct_status`, `titulo`, `preco`, `quartos`, `bairro`, `cidade`, `area`, ...) and another different niche table (`carros`); try filters, "only published", "hide" and which neighborhood/city/rooms come out on the line.

### What is NOT included in this slice
- Photo/`imagem_url`: it's R4.
- Go to the pipeline and automatically suggest fields: it's R5.
- Layman's runbook: it's the R6.

Destino: core, inside the external bank module, which is born switched off.

## R4 delivered: `imagem_url` on agent submission

`send_message` wins `imagem_url` (https URL of a jpg, png or webp image
that a data tool returned in the same turn). The CRM
download the image from the network itself, check it, save it in the conversation's Storage and
send the channel just `storagePath`, like the photo in the catalogue. The gateway
messenger never receives the source URL. Exits through the same chain `before_send`
of the text (pacing, LGPD, opt-out, shift sending ceiling).

### Revisions to D7 and out of scope (accepted in screening on 10/22/2026)

Three, explicit, read in the PR screening #3276 and confirmed in the one on 11/06/2026.
There is no decision by the owner about them; what this text attributed to him had no trace.

1. **Copy of photo to Storage.** Out of scope excluded "copy of media to Storage.
   our Storage". R4 stores a photo of a submission in the conversation and sends only the
   `storagePath`, so the source URL does not reach the gateway. Sync or copy
   batch media remains out of scope.
2. **The fetch guard.** D7 mentions `assertUrlDeMidiaSegura`, and R4 doesn't call it: it uses
   the two pieces underneath it, `assertSafeOutboundUrl` and `ipEhEspecial`. That one
   function validates the destination and does not return the IP, and the download needs to connect to the IP that
   validated. The Signed Storage exception does not apply here.
3. **"Media failure never drops the text" is worth the guard.** Failed to download,
   conference or guard leaves the message with text only. With the photo saved, the body
   becomes a subtitle (`enviarComFotos`) and there is no indentation for text: if the channel refuses, the
   outcome is `failed`, the return brings `envio_falhou` and the text does not appear in that sending.
   The photo in the catalog behaves the same. It is this path that C3 measures.

### What changed
- `lib/agent-engine/agent/baixar-imagem-segura.ts` (new) — `baixarImagemSegura`:
  form and extension (`formatoDeImagemPorUrl`), output textual guard
  (`assertSafeOutboundUrl`), DNS resolved ONCE and refuses if any address
  is special (`ipEhEspecial`), connection ONLY to the IP validated by the option
  `lookup` from `node:https` (hostname of the URL remains that of the SNI and the Host),
  never follows redirect (any 3xx is `redirect_recusado`), only status 200,
  5 MB ceiling read in chunks (stops when passing, `imagem_grande_demais`),
  total timeout of 8 s, content-type equal to the extension's MIME and magic bytes
  checked (`conteudo_nao_e_imagem`). `guardarImagemNaConversa` writes to
  `whatsapp-media/<tenant>/<conversa>/externa-<hash>.<ext>` (name by content;
  409 is success) and refuses to exit the conversation (`isMediaPathOwnedBy`).
- `lib/agent-engine/agent/imagem-por-url.ts` — `formatoDeImagemPorUrl` (also
  used by the preview), `descreverSemQuery` (the log takes host + path, never the
  query) and `criarProcedenciaDeImagens` (see "URL provenance").
- `lib/agent-engine/agent/inbound-turn.ts` — `send_message` schema with
  `imagem_url`; `produto_codigo` + `imagem_url` together they give back
  `imagem_e_produto_juntos` and release `dupTrava`'s reservation; download and save
  run before the chain and outside the preview; Failure in either of the two leaves the
  message with text only and the return brings `foto_recusada`; the result brings `foto_enviada`.
  The `tenantId` that goes on the path is the one on the shift.
- `lib/agent-engine/agent/preview.ts` — in the preview NOTHING is fetched, downloaded or
  stored; only the format and origin are checked (without network) and the return brings
  `foto_enviada: false` and `foto_prevista`.
- `lib/agent-engine/agent/fotos-do-produto.ts` — no change (returns to original).
- Tests: `lib/agent-engine/agent/baixar-imagem-segura.test.ts`,
  `lib/agent-engine/agent/imagem-por-url.test.ts`,
`lib/agent-engine/agent/preview-imagem-por-url.test.ts`,
  `tests/unit/send-message-manda-imagem-por-url.test.ts`.

### What is NOT included in this slice
- The ready-made recipes for WordPress and WooCommerce still do not return photo URLs.
  Resolve attachment → URL is slice apart. A photo column mapped to the recipe
  direct table, or read by `crm_query_external_data`, already reaches `imagem_url`.
- Cell with multiple addresses (comma separated gallery or `|`) does not authorize
  none of them: the photo is rejected. Separating the list is the same slice.
- Photo from the catalog (`produto_codigo`) remains as it was.
- Assisted mode: the draft only saves the text, so the photo does not go with it. The
  neither does the catalogue; `foto_prevista` says what the actual send would do.
- Trace: `ai_agent_runs.tool_calls` stores `imagem_url` in its entirety, with the query.
  `descreverSemQuery` only covers the log, and this table does not have time purge.
- No new migrations, screens or environment variables.

### C3 measured on 11/10/2026
Six real shipments, one per shape and size, in a test number of ours connected by
QR Code (WAHA 2026.7.2), for the number itself. The code is from head `b572115882` of
PR #3276, called directly, without the model and without the message handler:
`baixarImagemSegura` → `guardarImagemNaConversa` → 600s signed URL (same as
handler) → `wahaAdapter.send` with `wahaSendPlanFor('image')`. Images are neutral
(gradient with noise), served by public https (Cloudflare tunnel) from the
testing machine, with the content-type of each format.

| Case | Bytes | Download via CRM | Save in Storage | Channel (gateway downloads and WhatsApp accepts) | Total | Outcome |
|---|---|---|---|---|---|---|
| jpg pequena (800×600) | 115.039 | 105 ms | 20 ms | 1.701 ms | 1.832 ms | aceita |
| png pequena (800×600) | 875.052 | 226 ms | 38 ms | 1.489 ms | 1.758 ms | aceita |
| webp pequena (800×600) | 99.084 | 88 ms | 23 ms | 1.066 ms | 1.183 ms | aceita |
| large jpg (3132×2349) | 5,227,303 | 1,241 ms | 62ms | 3,569 ms | 4,883 ms | accepted |
| large png (1613×1210) | 5,189,292 | 1,625 ms | 46ms | 2,338 ms | 4,014 ms | accepted |
| large webp (3216×2412) | 5,186,192 | 1,278 ms | 51 ms | 2,850 ms | 4,184 ms | accepted |

- **No declines.** The largest photo is 99.7% of the 5 MB ceiling (5,242,880 bytes).
- **"Accepted"** means: the gateway returned the message id, and WhatsApp confirmed the
reception on the server (ack `SERVER`) in the first query, 3 s after sending.
The six were registered as `imageMessage` with the original type (`image/jpeg`,
`image/png`, `image/webp`): the webp comes out as a photo, not as a sticker.
- The gateway downloaded each signed URL once, in its entirety (test server log).
- The worst total was 4.9 s, below the download timeout (8 s), which only applies to the one-way trip
to the source. The channel time depends on the network between the gateway and Storage; here they
they were on different machines, connected via the internet.

### NOT MEASURED
- C3 on the official Meta channel: the measurement above only covers the number connected by QR Code.
- Delivery to someone else's device (ack `DEVICE`): the recipient was the person themselves
number, which does not generate this receipt.
- C4: volume of items per shift with photos (continues in the test with people).
- That the fixed `lookup` works with other CDNs (TLS and SNI): measured against
`www.gstatic.com` and, when measuring C3, against Cloudflare (`trycloudflare.com`),
in real download, without pool (`agent: false`).
- If the gateway blocks something that the CRM has already downloaded: we don't know, because the gateway
no longer receives the URL.

### URL origin
`send_message` only searches for a `imagem_url` that is equal to the integer value of a
result field of `crm_consultar_receita` or `crm_query_external_data` in the same
shift. Address in the middle of a text does not count. Other than that, nothing is downloaded: the message
It comes out with just the text and the return brings `foto_recusada: url_fora_dos_resultados`. The preview
check the same rule and notify (`imagem_recusada`). Result from another tool
account, because it can repeat what the contact wrote, and address that was already in the
neither do call arguments. `crm_search_products` is left out because he returns
just the count of `fotos`; the photo in the catalog is `produto_codigo`.
No new standard for anyone: the field is born with the guard, and no installation
used `imagem_url` before her.

The guard checks where the address came from; destination and content are checked by the
download. What an external table stores is the organization's data, and it responds for it.
