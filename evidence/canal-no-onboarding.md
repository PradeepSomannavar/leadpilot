# Phone step asks HOW to connect

**Type:** reproducible — script is `tests/e2e/wizard-do-funcionario.spec.ts`
(in case "the phone step asks HOW to connect before assuming the code") and in
`tests/unit/onboarding-escolhe-como-conecta.test.tsx`.

**Cons:** `bc079649` (main, release v1.4.0) + the branch `feat/canal-no-onboarding`.
**Environment:** Supabase location pg17 with `baseline.sql` applied, `next build` + `next start`
(production), worktree with `node_modules` real. **No WAHA, no AI key, no `META_*`** —
which is the status of someone who has just installed on a VPS.

## What these four screens prove

| Archive | What proves |
|---|---|
| `canal-no-onboarding-1-a-pergunta.png` | The step opens **asking**, with the three shapes that the product supports. Before, it opened by entering the code on the cell phone. The two outputs ("Skip for now", "I connected elsewhere") already exist in this state. |
| `canal-no-onboarding-2-conta-oficial.png` | The official account branch sets up the real Connections form (not a copy), **preceded by the warning** that this server still does not receive via this route — and the warning points to the way out that works today. |
| `canal-no-onboarding-3-provedor-parceiro.png` | The partner's branch sets up his client. The partner's brand **is not entered anywhere** on the wizard screen: it comes from the server. |
| `canal-no-onboarding-4-codigo-no-celular.png` | The code branch, in an environment **without WhatsApp standing** — the actual state of a fresh installation. The screen tells you what happened, shows the technical detail, and offers "Try again" plus the two exits. No alleys. |

## Proof that it is not visual — and it is the one that has teeth

The defect was not the absence of the question: it was the channel **being born without anyone choosing**.
`_client.tsx` would trigger `POST /api/v1/onboarding/whatsapp/session` on the first effect, and the
line in `channel_sessions` is born with the default transport provider by code.

Measured by counting lines in the bank during the journey, in a newly created organization:

```
CANAIS CRIADOS SEM ESCOLHER: 0
CANAIS APOS NAVEGAR PELOS TRES RAMOS: 0
CANAIS APOS ESCOLHER O CODIGO: 1
```

The middle line is what matters: walking through the two credential branches — including opening the form
official and partner — **does not leave the channel hanging**.

## Sabotagem

Green test does not prove that he watches. Returning the `POST` to the screen assembly (the defect
original), `tests/unit/onboarding-escolhe-como-conecta.test.tsx` fails **4 out of 9 cases** —
including "choose official account leads to official channel, and does NOT create code session".

## What this work DID NOT do

There is no warning, neither here nor on the Connections screen, saying "the webhook has not yet been connected
on the other side"**. Anyone who connects via the official account and does not complete the subscription on the
Meta keeps sending and never receiving, in silence. It's a real hole and **previous** to this
change, which applies to both paths — building it only in the wizard would leave the product
inconsistent. It is recorded as work to be done.
