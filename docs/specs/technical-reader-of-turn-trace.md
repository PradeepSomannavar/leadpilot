# Retention and shift trace technical reader

Partial delivery of [issue #3201](https://github.com/melgarafael/DeskcommCRM/issues/3201), originating from PR #3516 of @webtecnica. Decision 218 approved reusing the telemetry configuration and integrating the API first. The screen, its location and its visual proof remain pending in the issue; this delivery does not end it.

## Retention

`AI_TELEMETRY_RETENTION_DAYS` already exists: default 400 days, floor 100, validation by `interpretarRetencao`. There is no new variable. Contributor's unreleased migration has been reconciled to `20261027013000_9021_o_traco_do_turno_tem_prazo.sql`; the body of the function remains the same as the source. The applied migration 0721 and its table/permissions block remain intact, although the baseline block has been shifted by the contribution to exist before the new function.

`fn_expurgar_traco_do_turno_vencido` receives only deadline and batch size, without an organization or line selector. The floor is in the body; only `service_role` executes. Cron reuses the existing loop, isolates failures by pruning and audits when there was an effect. Cleaning is by `created_at`, not `updated_at`.

## GET `/api/v1/ai/turn-traces`

Authentication by cookie, role `manager` or higher. The organization comes from the guard and the session, with explicit filtering in the query and RLS. A `organization_id` parameter does not redirect the reading. The RLS inherited from 0721 isolates memberships; the manager constraint is from this API, not a new global storage constraint.

| Filter | Contract |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| `conversation_id`, `contact_id`, `job_id` | Optional UUID |
| `status` | `completed`, `failed` or `aborted` |
| `tipo` | `real` or `previa` |
| `desde`, `ate` | Existing dates on the calendar, `YYYY-MM-DD`, UTC calendar days inclusive |
| `limite` | Integer between 1 and 200; default 50 |

No dates, query seven calendar days ending today in UTC. With `ate` omitted, the end is today. Impossible dates or start later than end return 422 canonical before traces are queried.

The query uses inclusive start and the start of the next day as exclusive end, preserving the native precision of end-of-day timestamps. The start never goes back beyond `agora - retenção`, even when the cutoff falls in the middle of the day. An order entirely prior to the cutoff returns empty without consulting the expired backlog.

The response keeps `tracos`, `total`, `janela`, `retencao_dias`, `truncado_pela_retencao` and `motivo_do_vazio`, adding `corte_retencao_em` with the ISO instant used in the reading. `total` is the quantity returned, limited by `limite`; it is not a global count. `janela.de`/`ate` are UTC dates, and `dias` counts the calendar days reached. A non-intersecting window has zero days and normalized dates on the cutoff day.

| `motivo_do_vazio` | Meaning |
| ------------------------ | ------------------------------------- |
| `null` | There are receipts in the answer |
| `nenhum_turno_na_janela` | No results in queryable part |
| `fora_da_retencao` | Entire order precedes hold |

There is no inference as to which lines existed or were deleted. The enum does not use `purgado_pela_retencao`.

## Receipt content

The reader does not select `error_message`. Design fields individually; does not spread the line or its JSONs. Maintains IDs, state, counters, cost, latency, dates, and provider/model technical identifiers. Identifiers rejected by format, shared PII standards, or key prefixes are null; this does not promise to anonymize every arbitrary configurable identifier.

Errors are canonical codes or well-known technical names for exceptions; unknown values become `internal_error`. Reasons for abortion are a closed set; the rest are null. Query errors and unexpected exceptions return generic `fail`, without echoing database messages.

`ferramentas` returns only recognized catalog/native name, known state, technical error code and numeric duration. Unknown names/states are null. Does not return arguments, error-free text or extra keys. `skills` returns only `versao_id`; `kb_sources`, only IDs/version, hexadecimal hash and the indicator `ligada`.

The legacy recording may contain free messages and was not rewritten in this delivery. This projection protects the new reader; does not announce retroactive sanitization, RLS change, or new LGPD cascade.

## Verification

New tests reproduce invalid/inverted dates, mid-day border, expired backlog, and synthetic personal/secret content in errors and JSONs. The authorial invariant remains byte-for-byte the same as the source; additional tests use their own file.

The [bank receipt and types](../../evidence/traces-3516/typegen-and-database.json) records the baseline applied in installation and update with high error, two equal raw files from CLI 2.122.0 and full copy after formatting the two outputs. In PG17.11, the ten copyright and three additional cases passed: isolation between two tenants, SQL border before/equal/after cut, and synthetic personal content actually stored in legacy with no way out by receipt. All main contracts remain identical; types add only the purge function. Own container and port were removed.

Main `790b592fbaa79ebf682625637d752aff368ad94d` was incorporated after the local bench. Its migration 9017 changes the body of `fn_conversation_assign`, keeping the signature, return and types of main identical to those of the previous base. The entire generated file remains valid for this contract. **Local proof of installation/upgrade remains restricted to the previous hash declared on the receipt; the integrated baseline will be proven by bench checks from the final head.** The bench was not repeated for an unchanged interface.

The HTTP test between two tenants remains pending from the official CI. The Playwright local collection prepares a case with real A/B manager, viewer and anonymous sessions; collection is not endpoint execution nor screen proofing. No visual capture is claimed in this API slice.
