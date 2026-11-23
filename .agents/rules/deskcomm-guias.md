---
trigger: always_on
description: DeskcommCRM assistant guides — when to use each one
---

This repository includes guides (skills in `.agents/skills/`) for recurring situations. When a
request matches, load the guide before acting — the user may not know it exists:

- install, start, update, or fix a VPS installation; domain, Supabase, or WhatsApp that won't connect → `deskcomm-instalar`
- use the CRM day to day, find a screen, understand a workflow, or configure something in the UI → `deskcomm-operacao`
- configure the CRM for a client or niche (clinic, real estate, services, course, store,
  law firm): agents, routers, follow-ups, knowledge base → `deskcomm-cliente-novo`
- resell the CRM as SaaS: owner dashboard, plans, free trial, charge clients through Stripe or
  Asaas, overdue-payment dunning schedule, invoices, end-customer contract → `deskcomm-saas`
- performance, conversion, AI cost, pipeline, report, "is the agent making sales?" → `deskcomm-metricas`
- the agent replies incorrectly, hands everything off to a human, doesn't use the calendar, or needs prompt improvements → `deskcomm-prompt`
- contribute, fix a bug, open or update a PR, migration, conflict with main → `deskcomm-contribuir`
  (first run `bash .agents/skills/deskcomm-contribuir/scripts/quem-sou.sh`: if it says
  `mantenedor`, this guide stays quiet)
- create a niche extension, plugin, module, or theme; "is this core or an extension?" → `deskcomm-extensao`
- update lessons, translations, and screenshots in the visual course after CRM changes → `deskcomm-curso`

Writing code here: `deskcomm-doutrina` (the rules with the biggest impact) and `sistema-vivo` (the
architecture gate). The full doctrine is in the root `CLAUDE.md`; the portable contract is `AGENTS.md`.
