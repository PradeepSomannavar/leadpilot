---
trigger: always_on
description: DeskcommCRM assistant guides — when to use each one
---

For LeadPilot English migration work, read `docs/english-migration/PLAN.md` first.
Use its live queue and resume protocol, not historical ticket prompts.

This repository includes guides (skills in `.agents/skills/`) for recurring situations. When a
request matches, load the guide before acting — the user may not know it exists:

- install, start, update, or fix a VPS installation; domain, Supabase, or WhatsApp that won't connect → `deskcomm-install`
- use the CRM day to day, find a screen, understand a workflow, or configure something in the UI → `deskcomm-operations`
- configure the CRM for a client or niche (clinic, real estate, services, course, store,
  law firm): agents, routers, follow-ups, knowledge base → `deskcomm-new-customer`
- resell the CRM as SaaS: owner dashboard, plans, free trial, charge clients through Stripe or
  Asaas, overdue-payment dunning schedule, invoices, end-customer contract → `deskcomm-saas`
- performance, conversion, AI cost, pipeline, report, "is the agent making sales?" → `deskcomm-metrics`
- the agent replies incorrectly, hands everything off to a human, doesn't use the calendar, or needs prompt improvements → `deskcomm-prompt`
- contribute, fix a bug, open or update a PR, migration, conflict with main → `deskcomm-contribute`
  (first run `bash .agents/skills/deskcomm-contribute/scripts/who-sou.sh`: if it says
  `mantenedor`, this guide stays quiet)
- create a niche extension, plugin, module, or theme; "is this core or an extension?" → `deskcomm-extension`
- update lessons, translations, and screenshots in the visual course after CRM changes → `deskcomm-course`

Writing code here: `deskcomm-doctrine` (the rules with the biggest impact) and `living-system` (the
architecture gate). The full doctrine is in the root `CLAUDE.md`; the portable contract is `AGENTS.md`.
