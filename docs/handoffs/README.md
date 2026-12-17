# Archived Handoffs

All of DeskcommCRM's **process** documentation is in this folder. Handoff is the
diary of an epic: what was attempted, what was measured, what remained open. It is
*process* documentation, not product contract — **treat as state, not
as true**. What is true is in [`../index.md`](../index.md) and in the
code.

## The convention

The repository root **no longer** holds `HANDOFF*.md`. Every handoff lives here,
closed or not. Until September 2026, the previous rule was valid ("living epic
keeps the handoff at the root, epic over goes here"), and she failed: 12
files accumulated at the root, the convention list cited 3 of them, and four
carried production identifier in a public repository. A handoff of
epic closed at the root becomes product documentation without review — the root is the
directory that the world reads first.

The gate that prevents the return is
[`tests/unit/handoff-in-root-not-return.test.ts`](../../tests/unit/handoff-in-root-not-return.test.ts):
it fails `HANDOFF*` in the root **and** fails production identifier in the
files in this folder. Being in this folder does not make the file safe — the contents
continues to be read.

## About customer data

When a handoff records a real playback, the record is **pseudonymized**:
the **format** of the identifier survives (it is what maintains the defect
reproducible and is what gives the gate what to match), the **value** is not. One
Synthetic `remoteJidAlt`, a UUID-nil, a `@exemplo-ficcao.invalid`. Delete the
whole line is also not the answer: the documented defect is evidence of the
product, and to lose it is to lose the only memory of why the fix exists.

Pseudonymization is deliberately **visible**: whoever reads the file sees the label and
You know the value isn’t there. Data hidden in a public repository is the
defect, not mitigation.

## What's here

Files that were already in this folder before [#638](../../../../issues) and the 12
that came from the root are equally indexed.

| Document | Subject |
|---|---|
| [`HANDOFF-official-channels.md`](HANDOFF-official-channels.md) | HANDOFF — WhatsApp API Oficial (seam de canais) |
| [`HANDOFF-human-cases.md`](HANDOFF-human-cases.md) | HANDOFF — Human Cases |
| [`HANDOFF-conversation-becomes-lead.md`](HANDOFF-conversation-becomes-lead.md) | HANDOFF — A conversa vira lead (spec 17) |
| [`HANDOFF-crm-live.md`](HANDOFF-crm-live.md) | HANDOFF — CRM Vivo |
| [`HANDOFF-followup-live.md`](HANDOFF-followup-live.md) | HANDOFF — Follow-up Vivo |
| [`HANDOFF-fv-w1-queue.md`](HANDOFF-fv-w1-queue.md) | FV-W1-FILA — the follow-up dossier and human intervention |
| [`HANDOFF-HANDOFF-notifies-the-lead.md`](HANDOFF-HANDOFF-notifies-the-lead.md) | HANDOFF — handoff notifies the lead before silencing |
| [`HANDOFF-harness-evolution.md`](HANDOFF-harness-evolution.md) | HANDOFF — Epic Harness Evolution |
| [`HANDOFF-ai-360.md`](HANDOFF-ai-360.md) | HANDOFF — IA 360 |
| [`HANDOFF-inbox-multimodal.md`](HANDOFF-inbox-multimodal.md) | HANDOFF — Epic "Inbox Multimodal + Sales Agent" (6 waves) |
| [`HANDOFF-atrito-index.md`](HANDOFF-atrito-index.md) | HANDOFF — Friction Index (spec 17) |
| [`HANDOFF-lgpd.md`](HANDOFF-lgpd.md) | HANDOFF — LGPD · achados e estado |
| [`HANDOFF-white-label.md`](HANDOFF-white-label.md) | HANDOFF — Private Brand (whitelabel) |
| [`HANDOFF.md`](HANDOFF.md) | HANDOFF — Intelligent Follow-up System |
| [`HANDOFF-visible-operations.md`](HANDOFF-visible-operations.md) | HANDOFF — Epic "Operation Visible" (agent transparency screens) |
| [`HANDOFF-ai-providers.md`](HANDOFF-ai-providers.md) | HANDOFF — AI Providers: Dashboard, Logs and OpenRouter |
| [`HANDOFF-silence-human-resume-not-gruda.md`](HANDOFF-silence-human-resume-not-gruda.md) | HANDOFF — the 3-hour silence of human recovery doesn't stick to the database |
| [`HANDOFF-living-system-consertos.md`](HANDOFF-living-system-consertos.md) | HANDOFF — Repairs under the doctrine of the Living System |
| [`HANDOFF-three-roles.md`](HANDOFF-three-roles.md) | HANDOFF — The three roles of the agent (Chatter · Operator · Security) |
| [`HANDOFF-wave1-devvivo.md`](HANDOFF-wave1-devvivo.md) | Waves 1 e 2 — DevVivo · 2026-07-24 |

Also here: [`BRIEFING-*.md`](.) and [`CONTRACT-wave5.md`](CONTRACT-wave5.md) (briefing and wave contract), [`waves/`](waves/) (one file per wave) and
[`2026-08-24-history-of-lead-capture-and-outreach-by-ai.md`](2026-08-24-history-of-lead-capture-and-outreach-by-ai.md).

## New document

Write the epic handoff **here**, from day one, and record it in the table
above. The gate charges both halves: the file in this folder and the line in the index.
