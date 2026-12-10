# Spec 29 — The agent knows what the campaign sells

Status: **PROPOSAL**. Measured on a 1.89.0 installation in production, on 10/26/2026
between 11:30 am and 11:50 am (Brasília), read only and filtered by `organization_id`.
References checked in main `40db34708` (10/24/2026).

QA status of the adaptation: [proof prepared and acceptance limits](../testing/ofertas-da-campanha.md).
Registration does not change the PROPOSAL status. The side of the pair with real model is marked
NAO_ALCANCAVEL: No session reads provider key, and this has not been measured.

## The problem, in one sentence

The prospecting campaign screen has "What this campaign sells" (Website
professional, Service automation (CRM), Automations and integrations (N8N)),
but the agent who responds to the answers **never learns** about these choices, and the
strategy that the system sets up only uses automation in a narrow case; the result
It's a conversation to only offer a website even with the three boxes checked.

## What was measured

- Real case: campaign with `config.ofertas = ["site","automacao_crm","automacao_n8n"]`.
  The company approached has a Linktree (`classe = agregador`, scenario
  "Social network only") and there is no rating or number of reviews in the register. In
  response at 11:28 am, the agent only offered a website.
- **The strategy ignores offers outside of a case.** `montarEstrategia`
  (`lib/prospecting/estrategia-site.ts`): `querAutomacao` only changes the angle
  within the branch `classe === "site-ok"` **e** `numAvaliacoes >= 50` ("Site ok,
  high demand"). On branches `agregador`/`sem-site`, `fora-do-ar`, unsafe,
  non-mobile, slow, constructor and "with problems" the angle, the hooks and the
  objections are website-only, with any combination of offers.
- **Agent does not receive offers.** The tool
  `crm_get_prospecting_site_audit` (`lib/mcp/tools/prospeccao-site.ts`) returns
  `estrategia_de_abordagem` (scenario, angle, hooks, objections, next step)
  calculated with `campanha.ofertas`, but does not return the list of offers. O
  context that the turn pastes in every response (`prospectingConversationContext`,
  `lib/prospecting/context.ts`) brings `instruction` and `qualification` from
  campaign and also does not bring offers.
- Today the only way for the agent to know is for the operator to repeat the offers in the text
  free from instruction — what the screen doesn't ask for and no one does by default.

## What changes

### 1. Offers reach the agent

- `prospectingConversationContext` adds a line with the marked offers,
  on the screen labels, in priority order: "What does this campaign sell, in
  ordem: Professional website; Service automation (CRM); Automations and
  integrations (N8N)." Campaign without the key = `["site"]` (today's default), and
  only `["site"]` doesn't win the line: the boxes are born with a marked website, and whoever
  Sells something else through the free field, you can't read what the website sells.
- `crm_get_prospecting_site_audit` returns `ofertas_da_campanha` (the same
  labels) next to `estrategia_de_abordagem`.
- The labels come from a single constant next to `OFERTAS_DA_CAMPANHA`
  (`lib/prospecting/schema.ts`), also used by the screen, for the three places not
  diverge.

### 2. The strategy uses the other offers in every scenario

- `EstrategiaDoLead` wins `complementar: string | null` — an angle phrase
  for the secondary offering. Populated when the campaign sells automation
  (`automacao_crm` or `automacao_n8n`) and the main angle is from the site, in
  any class: "In addition to the website, [the automated service responds to anyone
  calls out of turn / automation takes away repeated work], without changing
  no one on the team." The "Site ok, high demand" branch remains the same (there the
  automation is already the main angle).
- With no automation offer marked, `complementar` is `null` and everything remains as it is today.
- When the website is not among the selected offers, the complementary phrase speaks
  only for marked automations, without the prefix "Beyond the website". This does not change the
  main site angle that the engine already calculated before this slice.
- `complementar` comes out in the tool (`estrategia_de_abordagem.complementar`) and in the
  preview of the screen (`estrategiaDoCandidato`), which already uses the same function.

## Outside this spec

- The text of each organization's skills and prompt (configuration).
- Change the ruler of 50 reviews for the "Site ok, high demand" branch.

## Slices (one PR, one commit per slice)

1. `feat(prospeccao): o agente recebe o que a campanha vende` — constant of
   labels, shift context, tool output, screen reading constant.
2. `feat(prospeccao): a estratégia traz o ângulo da automação junto do site` —
   `complementar` in `montarEstrategia`, tool and preview.

## How to prove it

- **Unit, with sabotage:**
  - `prospectingConversationContext` with `ofertas` of three items brings the line
    with the three labels in order; without the key or just with the website, it doesn't bring the line.
  - The tool returns `ofertas_da_campanha` equal to the config.
  - Isolated automation and the two automations without a website do not announce a website in the sentence
    complementary; All of these combinations have Spanish coverage.
  - `montarEstrategia` with `classe = agregador` and offers with automation brings
    `complementar` filled in; only `["site"]` brings `null`; "Website ok, demand
    high" remains the same.
  - Isolation: the tool reads the campaign from the conversation with `organization_id`
    (test with two organizations) — as it is today.
- **By the agent × tool pair:** in the same test conversation, the tool
  shows `ofertas_da_campanha` and `complementar`, and the agent's response quotes the
  automation in a sentence after website.

## Destino

**Core.** No new key, no migration, no new screen; campaign without offers
marked behaves as it does today.

— Paulo Lima Jr
