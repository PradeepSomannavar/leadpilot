---
title: Specs Reconciliation Log
version: 1.1
status: active
date: 2026-04-28
owner: Rafael Melgaço
---

# Specs Reconciliation Log

> Canonical record of reconciliations between Specs/Epics when conflicts are detected during consolidation passes. Decisions here **overwrite** conflicting text in individual files — old text remains in history but edits were applied in-place.

## R-01 — Nomenclatura de canal Realtime: plural

**Conflict**: Spec 04 §4.2 used `useChannelSession` with channel named `org-{orgId}-channel-session` (singular). Spec 09 §6 standardized plural aligned to table name.

**Canonical decision**: channel is `channel-sessions-{orgId}` (plural).

**Application**: Spec 04 §4.2 updated in-place.

---

## R-02 — Canonical error code for "no valid credential"

**Conflito**: Spec 01 §7.5 catalogou `auth_required` (401). Specs informais usaram `unauthenticated`.

**Canonical decision**: **`auth_required`** is the only error code accepted for HTTP 401. `unauthenticated` is prohibited as a code.

**Application**: Spec 01 §7.5 — canonical note added.

---

## R-03 — Error codes missing in Spec 01 §7.5

**Conflict**: Specs 02, 04 and 09 referenced codes that were not in the canonical catalog.

**Canonical ruling**: 6 new error codes added to Spec 01 §7.5: `conversation_already_claimed`, `pipeline_immutable_use_clone`, `lost_reason_required`, `lost_reason_invalid`, `phone_must_be_e164`, `merge_irreversible`.

**Application**: Spec 01 §7.5 — expanded table.

---

## R-04 — OCC with `expected_updated_at` in lead mutations

**Conflict**: Spec 02 suggested OCC via `If-Unmodified-Since` or body `expected_updated_at`. Question: does the column exist and is it reliable?

**Canonical decision**: **CONFIRMED**. `crm_leads.updated_at` exists via migration 0003 with trigger `fn_set_updated_at`. Can be used as an OCC token. In conflict, returns 409 with error code `concurrent_update`.

**Application**: no change in code/spec — behavior already correct.

---

## R-05 — `connectNuvemshop` como Server Action

**Conflito**: Spec 06 §4.2 documentou OAuth start como rota REST. Spec 09 ADR-02 prescreveu Server Actions.

**Canonical decision**: **Server Action `connectNuvemshop()` is the default UI path**. The REST route remains as a legacy fallback.

**Application**: Spec 06 §4.2 updated + Spec 09 §11 listed Server Actions catalog.

---

## R-06 — EPIC-09 ↔ EPIC-10 dependency cycle

**Conflict**: During the consolidation pass of epics (2026-04-28), EPIC-09 (Team) and EPIC-10 (Audit + Settings) declared each other as `depends_on`, creating cycle:
- EPIC-09 declared `depends_on: [EPIC-00, EPIC-01, EPIC-10]` on the grounds that it needed the `auditLog()` helper
- EPIC-10 declared `depends_on: [EPIC-01, EPIC-09]` (no structural justification — audit log viewer does not depend on Team)

**Root cause**: helper `auditLog()` is a low-level utility (INSERT in `api_audit_log`). It's not a Settings capability — it's a **foundation** layer that many epics consume.

**Canonical decision**: helper `auditLog()` (SQL + TS wrapper) is exposed by the **EPIC-01 Auth & App Shell** (makes sense — it's where the auth + audit infrastructure is wired) and is available to everyone from then on.

**Application**:
- ✅ EPIC-09 — `depends_on: [EPIC-00, EPIC-01]` (removeu EPIC-10)
- ✅ EPIC-10 — `depends_on: [EPIC-00, EPIC-01]` (removeu EPIC-09)
- 🔁 EPIC-01 should expose `lib/audit/auditLog.ts` as a utility (cover in one of its 12 stories — probably in S-01.06 when drawing `useAuth` + audit context, or dedicated story if necessary)

**Justification**: breaks the cycle, maintains topological order, allows EPIC-09 and EPIC-10 to run in parallel after EPIC-01.

---

## Policy for future reconciliations

1. Conflicts detected during implementation must be logged here with sequential IDs (R-07, R-08, ...)
2. Canonical decisions **overwrite** text in individual files — in-place editing + crossnote
3. Wave implementation that touches a conflicted area **must** read this log before coding
4. Reconciliations that change public contracts version the changelog at `CHANGELOG.md`

## Next expected reconciliations (to be checked)

- Naming de hooks (`useFoo` vs `useFooQuery` vs `useFooMutation`) — ADR a registrar
- Slug convention for dynamic routes (`[id]` vs `[fooId]`) — register when first screen is implemented
- Cache policy TanStack Query (`staleTime`, `gcTime`) by resource type
