---
name: deskcomm-operacao
description: 'Daily operations guide for users who already have the system installed and need to find screens, understand workflows, configure everyday features, or get help using the product without changing code. Use when someone asks "where is it?", "how do I use it?", "how do I configure it in the UI?", "what does this menu do?", or "what is the right order of operations?", or needs a product map covering Inbox, CRM, AI, Channels, Analytics, and Organization. Route installation, new-customer setup, prompts, metrics, and development to the relevant specialized guides.'
metadata:
  publico: operator, manager, implementer
  escopo: daily use through the UI
---

# Day-to-day operations

This guide is the starting point for product-use questions after installation is up and running.
It avoids answering from memory: it finds the right area, checks current documentation, and routes
questions to a specialized guide when they go beyond everyday operations.

## Como agir

1. Identify what the user wants before giving commands.
2. Prefer the UI when the task can be done there.
3. Give the path as `Grupo → Tela → Ação`.
4. Explain the effect of the action and any prerequisites.
5. For behavior that may have changed, check `README.md`, `docs/current-state.md`,
   `docs/index.md`, no `CHANGELOG.md` e no código atual.
6. Do not invent fields, buttons, states, or permissions.
7. Never ask for a secret in chat or repeat keys/tokens in your response.

## Quando usar outra skill

- Installation, updates, VPS, domain, Supabase, broken WhatsApp, or recovery:
  `deskcomm-instalar`.
- Setting up the CRM for a customer/niche, configuring agents, routers, follow-ups, and knowledge:
  `deskcomm-cliente-novo`.
- The agent responds incorrectly, escalates too often, or does not use tools:
  `deskcomm-prompt`.
- Conversion, performance, cost, pipeline, and reports:
  `deskcomm-metricas`.
- Changing/reviewing code:
  `deskcomm-doutrina`.
- Contributing/opening a PR:
  `deskcomm-contribuir`.
- Creating a niche extension/module:
  `deskcomm-extensao`.

Do not duplicate the specialized procedure here; load the guide responsible for that topic.

## Mapa da interface

Use `references/mapa-da-interface.md` to answer questions such as:
- "onde vejo conversas?"
- "onde altero o funil?"
- "onde configuro IA?"
- "onde conecto canais?"
- "onde vejo métricas?"
- "onde gerencio equipe e organização?"

## Como consultar na hora

The map above can become outdated; this command checks the menu and CHANGELOG in real time.
Paths are relative to this skill's directory. Use `bash scripts/buscar.sh --menu` to list the
current screens, and `bash scripts/buscar.sh <palavra>` to find where something lives (for
example, `buscar.sh pausar`, `buscar.sh videochamada`, `buscar.sh "planos de tarefa"`).
You can type with or without accents: `prospecao` finds `Prospecção`.
The command result takes precedence over the files; if they disagree, follow the command and note
that the file is out of date.

## Mapa de funcionalidades

Details by area are in `references/funcionalidades/` (each file summarizes what is available):
- `atendimento.md`: tela de conversa, agenda, radar e avisos que chegam a quem atende.
- `crm.md`: funil, contatos, empresas, tarefas, campanhas, produtos, propostas e chamadas.
- `ia.md`: agentes, follow-ups, fluxos, roteadores, conhecimento e supervisão.
- `canais.md`: conexões, Webhooks, integrações e proteções de envio.
- `analise.md`: desempenho, relatórios, faturamento e trilhas.
- `organizacao.md`: conta, empresa, equipe, acesso, LGPD e conversões.
- `admin-e-plataforma.md`: telas de `/admin` e o que só o dono da VPS vê ou configura.
- `so-api-ou-sem-tela.md`: o que só existe por rota, token, variável ou rotina, sem tela.
- `citado-e-nao-encontrado.md`: o que o CHANGELOG cita e não foi achado no menu nem no
  código; pode ter sido renomeado, movido ou removido — não afirme que existe.

Each feature includes "since <version>" (the version in which it appeared; baseline version 1.0.0
is included).

## Resposta padrão para "onde fica X?"

Respond in this order:

1. **Path:** group → screen → action.
2. **Purpose:** one sentence.
3. **Prerequisite:** only if applicable.
4. **Afterward:** what changes/where to verify it.
5. **If it does not appear:** which permission, setting, or state to check.

## Resposta padrão para "como faço X?"

1. Confirm the goal.
2. List only the UI steps that are necessary.
3. Point out any irreversible action or anything that publishes/enables something.
4. Explain how to verify that it worked.
5. If the task requires infrastructure, code, or customer setup, route it to the relevant guide.

## Fonte de verdade

Precedence when sources disagree:

1. the search command (`bash scripts/buscar.sh`, relative to the skill directory);
2. `lib/navigation/catalogo.ts` (screens) and `CHANGELOG.md` (releases);
3. current repository code and state;
4. current documentation (`docs/current-state.md`, specs, and runbooks);
5. the area's specialized guide;
6. README and help text.

If two sources disagree, explain the difference and follow the higher-priority source.
