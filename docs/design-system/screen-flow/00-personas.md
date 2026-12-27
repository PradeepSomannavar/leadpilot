---
title: Personas — focused on UX
parent: README.md
fonte: docs/prd/00-prd-master.md §3
version: 0.1
date: 2026-04-28
---

# 00 — Personas (UX lens)

> Synthetic refresh of the 5 personas of PRD-Mestre §3, focused on product decisions: who is on the screen, what they want to do, what hurts, and how we measure success.

## P1 — BPO operator (operator attendant) — **PRIMARY MVP**

Operating company employee serving **multiple tenants** simultaneously via cross-tenant inbox. MVP head: 80% of his time determines the product. Works 8–12h/day on laptop ≥1280px, switches between WhatsApp conversations and CRM dashboard constantly. No time to read tutorials.

| JTBD | Frustration | Success Metric |
|---|---|---|
| View unified cross-tenant queue in 1 click | Switch tabs/session between tenants | TTI inbox < 1s |
| Answer in <30s from the notification toast | Forget customer context (last order, history) | Time until 1st human response < 5min |
| Reuse AI response when it can be continued | Repeat question already in history | Quick reply rate used > 40% |
| Mark conversation as resolved and follow | Not knowing if AI has already answered what it needs | Individual resolution rate / hour |
| Flag problematic case to manager | It takes time to assign / pass on to a colleague | Reassign rate < 10% |

Additional JTBD: view last order without changing screen; see sentiment_score in real time; open ticket without losing the current conversation.

## P2 — Platform super-admin (partner/operational leader) — **PRIMARY MVP**

Partner or leader of the BPO operator. Access via `admin.deskcomm.com`. **Not on the passive panel** — most of the time is on the cross-tenant inbox operating as an operator, but with screening and supervision powers. MFA TOTP required.

| JTBD | Frustration | Success Metric |
|---|---|---|
| Cross-tenant rapid screening: what's popping now? | No unified SLA visibility per tenant | Time to detect incident WAHA < 5min |
| Identify tenant close to ban WAHA | Not knowing which number is at risk | Bans/month = 0 |
| Assign/Reassign Agent in Bulk | Manually distribute load on a conversation-by-conversation basis | Conversations "Without guardian" < 5/h |
| Audit suspicious action (who saw what) | Huge audit log without filters | Audit query p95 < 2s |
| Impersonate tenant to reproduce bug | Request customer credentials | 0 incidents resolved with shared login |

## P3 — Tenant admin (retailer / e-commerce manager) — **secondary MVP, primary SaaS**

Owner or manager of the e-commerce client. **very little** enters the MVP (operator answers on his behalf); what it does: configure AI, approve LGPD requests, view KPIs of the month. In the future SaaS becomes a dominant persona.

| JTBD | Frustration | Success Metric |
|---|---|---|
| Set up AI prompt + no-code knowledge base | Change files / call support | IA setup time < 15min |
| Approve request LGPD without falling into PDF | Obscure legal bureaucracy | SLA D+7 fulfilled at ≥99% |
| See AI cost for the month on one screen | Surprise on the invoice | NPS billing > 70 |
| Connect Nuvemshop in ≤4 clicks | OAuth breaks and he doesn't know why | Connection success rate > 95% |
| Invite new attendant | 30min manual onboarding | Invitation → 1st response attendant < 24h |

## P4 — Tenant Agent (Phase 2 SaaS)

Customer e-commerce employee operating their own CRM. UI **identical** to BPO operator, but scope of 1 tenant. You don't see the cross-tenant inbox, you don't see the tenant selection dropdown.

| JTBD | Frustration | Success Metric |
|---|---|---|
| Serve store customers with full context | Repeat question that customer has already answered | Same as P1 (scope 1 tenant) |
| Knowing when a customer is a VIP | Treat like a novice attendant | NPS > 80 |
| Receive notification only of what is his | Wrong Tenant Toast | Notification noise < 5/day |
| See the presence of colleagues | Send to someone offline | Blind reassign = 0 |
| Change status (online/busy/offline) | System does not respect pause | Interrupted sessions < 2/day |

## P5 — End customer (e-commerce buyer) — **north star, DOES NOT access UI**

Individual who purchased or is purchasing. **Does not access CRM**; is served via WhatsApp. It's the "customer's customer", and every CRM UX decision needs to optimize their **experience indirectly**.

| JTBD | Frustration | Success metric (measured in service) |
|---|---|---|
| Get an answer in <30s for a simple question | Wait 30+ min without response | Average time until 1st response < 30s (AI) / 5min (human) |
| Talk to human when AI crashes | Loop bot | Handoff rate due to uncertainty in line with expectations |
| Do not repeat history when changing attendants | Re-explain everything from scratch | Repeat-question rate < 5% |
| Know order status without clicking on link | "Where's my order?" no clear answer | First-message resolved by IA > 60% |
| Receive human response on WhatsApp normally | Cold Templates | Post-conversation NPS ≥ 75 |

## Compact table — who sees which UI

| Persona | Main layout | Cross-tenant? | MFA? | Kanban? | Inbox? | LGPDadmin? |
|---|---|---|---|---|---|---|
| P1 BPO Operator | `/app` (with tenant selector via super-admin) | yes (via P2) | recommended | reading | writing | no |
| P2 Super-admin | `/admin` + `/app` (as impersonate) | yes | mandatory | writing | writing | yes cross-tenant |
| P3 Tenant admin | `/app` (1 tenant) | no | mandatory | writing | writing | tenant sim |
| P4 Tenant attendant | `/app` (1 tenant) | no | recommended | writing | writing | no |
| P5 Cliente final | WhatsApp | n/a | n/a | n/a | n/a | n/a |
