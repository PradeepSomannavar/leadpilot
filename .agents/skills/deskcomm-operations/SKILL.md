---
name: deskcomm-operations
description: 'Daily operations guide for users who already have the system installed and need to find screens, understand workflows, configure everyday features, or get help using the product without changing code. Use when someone asks "where is it?", "how do I use it?", "how do I configure it in the UI?", "what does this menu do?", or "what is the right order of operations?", or needs a product map covering Inbox, CRM, AI, Channels, Analytics, and Organization. Route installation, new-customer setup, prompts, metrics, and development to the relevant specialized guides.'
metadata:
  publico: operator, manager, implementer
  escopo: daily use through the UI
---

# Day-to-day operations

This guide is the starting point for product-use questions after installation is up and running.
It avoids answering from memory: it finds the right area, checks current documentation, and routes
questions to a specialized guide when they go beyond everyday operations.

## How to act

1. Identify what the user wants before giving commands.
2. Prefer the UI when the task can be done there.
3. Give the path as `Grupo → Tela → Ação`.
4. Explain the effect of the action and any prerequisites.
5. For behavior that may have changed, check `README.md`, `docs/current-state.md`,
   `docs/index.md`, `CHANGELOG.md`, and the current code.
6. Do not invent fields, buttons, states, or permissions.
7. Never ask for a secret in chat or repeat keys/tokens in your response.

## When to use another skill

- Installation, updates, VPS, domain, Supabase, broken WhatsApp, or recovery:
  `deskcomm-install`.
- Setting up the CRM for a customer/niche, configuring agents, routers, follow-ups, and knowledge:
  `deskcomm-new-customer`.
- The agent responds incorrectly, escalates too often, or does not use tools:
  `deskcomm-prompt`.
- Conversion, performance, cost, pipeline, and reports:
  `deskcomm-metrics`.
- Changing/reviewing code:
  `deskcomm-doctrine`.
- Contributing/opening a PR:
  `deskcomm-contribute`.
- Creating a niche extension/module:
  `deskcomm-extension`.

Do not duplicate the specialized procedure here; load the guide responsible for that topic.

## Interface map

Use `references/mapa-da-interface.md` to answer questions such as:
- "where do I see conversations?"
- "where do I change the pipeline?"
- "where do I configure AI?"
- "where do I connect channels?"
- "where do I see metrics?"
- "where do I manage the team and organization?"

## Looking things up on the spot

The map above can become outdated; this command checks the menu and CHANGELOG in real time.
Paths are relative to this skill's directory. Use `bash scripts/buscar.sh --menu` to list the
current screens, and `bash scripts/buscar.sh <palavra>` to find where something lives (for
example, `buscar.sh pausar`, `buscar.sh videochamada`, `buscar.sh "planos de tarefa"`).
You can type with or without accents: `prospecao` finds `Prospecção`.
The command result takes precedence over the files; if they disagree, follow the command and note
that the file is out of date.

## Feature map

Details by area are in `references/funcionalidades/` (each file summarizes what is available):
- `atendimento.md`: the conversation screen, calendar, radar, and alerts that reach service staff.
- `crm.md`: pipeline, contacts, companies, tasks, campaigns, products, proposals, and calls.
- `ia.md`: agents, follow-ups, workflows, routers, knowledge, and supervision.
- `canais.md`: connections, Webhooks, integrations, and sending protections.
- `analise.md`: performance, reports, revenue, and trails.
- `organizacao.md`: account, company, team, access, LGPD, and conversions.
- `admin-e-plataforma.md`: `/admin` screens and what only the VPS owner sees or configures.
- `so-api-ou-sem-tela.md`: what exists only through a route, token, variable, or routine, with no screen.
- `citado-e-nao-encontrado.md`: what the CHANGELOG mentions but was not found in the menu or
  code; it may have been renamed, moved, or removed — do not claim it exists.

Each feature includes "since <version>" (the version in which it appeared; baseline version 1.0.0
is included).

## Standard answer for "where is X?"

Respond in this order:

1. **Path:** group → screen → action.
2. **Purpose:** one sentence.
3. **Prerequisite:** only if applicable.
4. **Afterward:** what changes/where to verify it.
5. **If it does not appear:** which permission, setting, or state to check.

## Standard answer for "how do I do X?"

1. Confirm the goal.
2. List only the UI steps that are necessary.
3. Point out any irreversible action or anything that publishes/enables something.
4. Explain how to verify that it worked.
5. If the task requires infrastructure, code, or customer setup, route it to the relevant guide.

## Source of truth

Precedence when sources disagree:

1. the search command (`bash scripts/buscar.sh`, relative to the skill directory);
2. `lib/navigation/catalogo.ts` (screens) and `CHANGELOG.md` (releases);
3. current repository code and state;
4. current documentation (`docs/current-state.md`, specs, and runbooks);
5. the area's specialized guide;
6. README and help text.

If two sources disagree, explain the difference and follow the higher-priority source.
