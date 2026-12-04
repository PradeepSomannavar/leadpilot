# LGPD — proof of the anonymization cycle · 2026-07-24

Evidence produced by **@QAVivo**. Two fronts: the **rehearsal** (completed, 9/9) and the
**real proof** (blocked by a bug found along the way).

## Test result — 9/9 PASS

`tests/capture-lgpd-ensaio-tenant-b.ts`, in the disposable tenant, with `store_redact`.

| # | Verification | Result |
|---|---|---|
| 1 | UI: approval screen **opens** | PASS |
| 2 | UI: approval transitions the order | PASS — `received` → `processing` |
| 3 | Worker from LGPD performed | PASS — 1 event, `tenant_completed` |
| | **what MUST disappear** | |
| 4 | Anonymized contact | PASS — `Cliente Anonimizado #877bfe4f` |
| 5 | `activity.reason` → NULL | PASS — it was text with the holder’s phone number |
| 6 | `activity.payload` / `metadata` reset | PASS — `{}` and `{}` |
| | **what CANNOT disappear** | |
| 7 | `activity.evidence` survived | PASS — identical before/after |
| 8 | `activity.actor_kind` survived | PASS — `ai` → `ai` |
| 9 | `created_at` preserved | PASS |

**The doctrine is confirmed in practice:** Cascade erases what is PII and preserves what is
audit. It doesn't erase too much or too little — and only the test on **both sides** shows this.

## Two bugs found, both in the screen path

### 1. The approval screen drops — divergent vocabulary

`ApproveButton.tsx` does `VARIANT_LABELS[requestType].button`.

| | values |
|---|---|
| What **UI** knows | `customer_data_request` · `customer_redact` · `store_redact` |
| What the **bank** accepts (`lgpd_requests_request_type_check`) | `data_request` · `redact` · `store_redact` |
| Intersection | **just `store_redact`** |

A request `redact` (anonymize **a customer**) causes `VARIANT_LABELS['redact']` to be
`undefined`, `.button` throws, and the entire page falls into the error boundary.

**Of the three types, two break** — and it is precisely the two that deal with **a holder**.
You can't even create a request in the UI vocabulary: the bank **rejects** `customer_redact`.

### 2. The filter hides the order — same root, worse effect

Filtering by "Customer anonymization" **returns nothing** (control: filter by another type
also hides, proving that the filter actually applies). The list still shows the raw type
(`redact`) instead of the human label.

> **The breaking screen screams; the filter you don't think is silent.** The admin filters, sees the list
> empty, concludes "there is no pending order" and leaves — with the legal deadline running.

Re-test criteria: it is not enough for the screen to open — **the filter has to find it**.

## Registered debit (not built)

**There is no runner per handler.** `processLgpdRedact` is a pure function without `main`, and the only
worker script is the generic one, which loads **all** handlers — including the sending ones.

Real operational consequence, in addition to this delivery: in production **it is not possible to process a
event class alone**, nor **reprocess a specific event** after a
incident. In a system that promises an SLA of LGPD, this is an operational limitation, not a detail.

The runner of this test (surgical scope: only `lgpd.redact_received`, only the target org, with
guard who refuses anything outside of that) resolves the essay — **does not** replace what
lack of production.

## What the environment prevented

- **No worker running**: `healthz` 8787 mute and **139 pending send events**
  (`message.sent` / `message.outbound`), some from **April 29**. Upload the generic worker
  would trigger message from three months ago for real contact.
- **Out-of-trial messages**: Disposable tenant does not have `channel_session`, and create a
  would be to invent a non-existent WhatsApp number. The essay covers contact + activities;
  Message coverage comes into the real test.

## Method note — the scope defines the risk

`store_redact` anonymizes the **entire tenant**: in the test org there would be **55 contacts, 132
messages and 51 leads**, irreversible. That's why the test was on the disposable tenant.

But the **real proof doesn't need this**: `redact` is *contact-scoped* — only touches the holder
target. When the vocabulary is aligned, it runs directly in the test org, without risk.

**The rule is not "proof of LGPD requires separate tenant". It is: what defines the risk is the scope
of the operation, not the subject of it.**
