# Campaign offers — proof

Saving #3503 preserves @paulolimajr77's commits and the proposal
[Spec 29](../specs/29-spec-agent-sabe-the-that-to-campaign-sells.md). This record
does not promote the spec to the accepted decision. The first approach and the legacy main angle remain outside the cutout.

## Screen and controlled threading

`tests/e2e/prospecting-site-audit.spec.ts` retains previous controls
and the ceiling of 120s. Its final section prepares exclusive features: published agent,
channel, pipeline/stages, contact/conversation, paused campaign and aggregating candidate. A
validated configuration contains three offers; they are not copied to the free prompt.
After reloading, the modal needs to show the literal complement and preview
enabled. The preview is not clicked. New configuration readings require absence
of the add-on in site-only and the phrase without “In addition to the site” in the two automations without
website. The absence applies to the new phrase, not to the entire legacy audit.

Physical captures and receipts will be written to `evidence/prospeccao-ofertas`
after the statements. The receipt separates controls and cleaning; cleaning ends and
joins the child before withdrawing only his own resources. The organization and the
seed agent are not replaced. Measured on 11/07/2026 in a new installation of
baseline: the entire case took 14.1s, versus 5.4 to 6.0s before this section. Lists,
CI ceilings, workers and retries remain intact.

The `tests/e2e/helpers/offers-in-turn.ts` helper persists the raw synthetic text,
executes the normal inbound (not the preview), acquires only its job and calls the tool
real directly over the same conversation. The tool has arguments `{}`; your contact
comes from the trusted context. The controlled provider checks the received context and
the equality of the tool's result before producing the answer. Handler, SQL and tools
are real; channel model and delivery are controlled. This measures chaining until
the adapter and no response from a real model, outbound persistence, reading the
response in Inbox or delivery to device. The receipt retains `semantica_aprovada=false`.

The new invariant `prospeccao-ofertas-da-conversa-isoladas.test.ts` prepares A with
three offers and B with N8N, own positives, crossed contacts/conversations and the
site-only/site-free controls. `pgComoSupabase` runs real SQL but uses paper
postgres: This proof measures explicit filters, not RLS nor PostgREST transport.
The old isolation invariant is left intact.

## What was measured on 11/07/2026

- Invariant A/B at Postgres real: 3 of 3 green.
- Screen, in production build on new baseline database: the three variants pass,
  and the new phrase fits in the modal at 1280px and 375px, without horizontal scrolling of the page.
- What arrives at the model, with `OPENROUTER_BASE_URL` in a local HTTP receiver and the
  real shift handler: the line of offers in the system, the person's raw text and, in
  same conversation, the tool output is the same as the direct call. The receiver responds
  fixed text, so this does not measure how a model uses the offers.

## Real model — NAO_ALCANCAVEL in this delivery

The complete pair of [doctrine](../doctrine/paired-verification.md) also asks for the answer of
a real model. No session of this home reads provider key, and the account
production does not go into testing, so this side **was not measured**. What is proven is the
what the application sends to the model and what the tool returns in the same conversation,
how a model uses these offers when responding. Anyone who has a QA installation with
own model repeats the case with the text above and compares the answer with the tool;
If they disagree, the defect is recorded here.
