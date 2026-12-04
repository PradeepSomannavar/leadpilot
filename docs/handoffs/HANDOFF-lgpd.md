# HANDOFF — LGPD · finds and status

> Separate document by Rafael's decision (2026-07-24): *"LGPD leave it in a handoff doc,
> we'll resolve it later"*. **Nuvemshop has been disconnected — her webhooks are irrelevant.**
>
> These findings emerged **during** the CRM Vivo delivery (see `HANDOFF-crm-vivo.md`), because the
> migration `0071` added columns to `crm_lead_activities` and this forced us to look at the cascade of
> anonymization. **None of them are our regression** — they all already existed.

---

## Executive summary

**The individual holder's LGPD flow did not work at any stage.**

| Step | Before | Status |
|---|---|---|
| **Create** request via API | ❌ the app sent `customer_redact`; the database only accepts `redact` → violated the constraint | ✅ fixed (`090c59e`) |
| **Find** in the list | ❌ filter returned empty, **silent** | ✅ fixed |
| **Approve** via screen | ❌ the page fell into the error boundary | ✅ fixed |
| **Process** in worker | ❌ the worker **refused** the common type with `wrong_request_type` | ✅ fixed |
| **Run** the cascade | ❌ aborted in the 1st stage: wrote in a **generated** column | ✅ fixed (`f33119b`) |

There was a legal SLA (D+15) pointing to a path that **did not complete at any point**.

---

## Finding 1 — cascade aborted (corrected)

`contacts.email_normalized` is `GENERATED ALWAYS AS (lower(trim(email))) STORED`, and
`fn_lgpd_cascade_redact_contact` did `email_normalized = null`. Postgres refuses (*"column can
only be updated to DEFAULT"*), the function **aborted in step 1** and **nothing was anonymized**.

**Correction:** remove the assignment — the column derives from `email`, and the same `UPDATE` already does
`email = null`.

**Premise validated in a real database before accepting:** there was a chance that the expression would produce
**empty string** instead of `null`, which would keep the normalized email **readable** after
anonymization — we would exchange a bug that pops for one that **leaks silently**. Confirmed that it resets.

**Why it was hidden:** the existing test **mocks the RPC** — proves that the call happens,
not that it works.

---

## Finding 2 — vocabulary divergence in 3 layers (corrected)

| Layer | Spoke | Database accepts |
|---|---|---|
| TS type (**3 different statements**) | `customer_redact`, `customer_data_request` | `redact`, `data_request` |
| UI (5 local label maps) | ditto | ditto |
| **Workers** | they only accepted `store_redact` | — |

**Proved with `INSERT` side by side + rollback:** `customer_data_request` **violates** the constraint;
`data_request` enters.

### 🔴 The most serious level — a royal request silently refused

`lgpd-redact-worker` **refused** `redact` (anonymize ONE customer, the common case) with
`wrong_request_type`. **There has been a line `redact` stopped at the database for some time: a request from a holder who
it came in and the processor rejected it.** Nobody knew.

> It's not a screen or type bug. It's a holder exercising a right, and the system saying *"no
> I understand"* **to himself**, in silence, with the deadline ticking away.

**Correction:** both hooks now re-export the canonical type of `lib/lgpd/types.ts`; the label
in pt-BR it comes from `LGPD_REQUEST_TYPE_LABELS` in the same source (instead of 5 local maps). 13
UI/routes/cron files + 2 aligned workers.

---

## ⚠️ UNcorrected debt — same class, ready to explode

`lib/lgpd/types.ts` still declares values that the database rejects:

| Field | Type declares | Database accepts |
|---|---|---|
| `source` | `admin_panel` | `nuvemshop`, `manual`, `api`, `support` |
| `status` | `pending_review` | `received`, `processing`, `completed`, `failed`, `expired` |

**Same mechanics as Finding 2:** a `INSERT` with these values violates the constraint. It hasn't been touched
by scope decision.

---

## Other recorded findings

1. **The list shows the holder as `ctt:5b37994e`**, not by name — someone who operates a flow with a deadline
   legal does not recognize the owner without opening each item.
2. **There is no runner per handler.** `processLgpdRedact` is a pure function without `main`; the only script
   is the **generic** worker, which loads all handlers (including sending). Consequence
   real operational: **it is not possible to process an event class in isolation, nor to reprocess one
   specific event after incident** — in a system that promises an SLA of LGPD.
3. **`nuvemshop_callback_not_implemented`** issued by the worker (irrelevant now: integration
   off).

---

## What has been PROVEN and serves CRM Vivo

Complete test on disposable tenant, **9/9**, with worker in surgical scope (only
`lgpd.redact_received` of that org, with guard refusing another type/org):

**Add, as expected:** anonymized contact (`Cliente Anonimizado #877bfe4f`) · `activity.reason` →
`NULL` (it was text with phone) · `payload`/`metadata` → `{}`.

**Survive, as it should:** **`activity.evidence`** (`run_ids`/`trace_ids` identical before/after) ·
**`activity.actor_kind`** (`ai` → `ai`) · `created_at`.

> **This validates the CORE 2 doctrine decision:** the timeline remains auditable after a
> anonymization request. If `evidence` disappeared together, we would have exchanged PII leaks for
> **track destruction**, and the promise of *"every AI claim has ballast"* would die in the
> first draft.

**Useful note for resumers:** `redact` is **contact-scoped** — only plays the target contact. No
needs separate tenant to test. Tenant B was only needed because `store_redact` is
**tenant-wide** (in the test org it would reach 55 contacts, 132 messages and 51 leads,
irreversibly).

---

## Commits from this front (local, without sending to the remote)

| Commit | What |
|---|---|
| `f33119b` | the anonymization runs again — and the test starts to prove the cycle |
| `090c59e` | LGPD starts speaking the database's vocabulary |

**Reusable asset created:** `scripts/seed-e2e-tenant-b.ts` — full org, admin with TOTP,
pipeline, lead and holder. Used for realtime negatives (already used), destructive tests and
insulation tests. Idempotent.

**Pending:** `tests/capture-lgpd-redact.ts` is ready and stops exactly where the type cycle
`redact` was blocked. With the vocabulary aligned, he should rotate and try both sides **more**
the filter finding.
