# Sabotage — #3514 (predicted BEFORE running)

Rules that delivery promises, and the sabotage that proves each one. Each leg is
sabotaged on both sides: the BANK (the door) and the ACTION (the use of the door).

Arquivos: `lib/automation/actions/assign-owner.ts` and `supabase/baseline.sql`.
Restoration by copy of `.bak` + `sha256` given for each sabotage.

## Leg 1 — the contact's wallet

### S1 · bank: the function returns to rejecting null actor (the 0799 window does not exist)
`supabase/baseline.sql`: the `if v_ator is null then ... if v_origem <> 'automacao'` block
returns to `if v_ator is null then raise exception 'carteira_sem_ator'`.

**Prediction:** the invariant fails in ONE case — "without actor and with origin `automacao`,
the system records the wallet".

**Measured:** **3 failed** out of 7 (`carteira_sem_ator` in all). Beyond the case
expected, the next two — "viewer/revoked" and "contact from another org" — also
fail, and it is CORRECT: they call the same port with null actor and wait for refusal
SPECIFIC (`carteira_dono_invalido`, `carteira_contato_de_outra_organizacao`);
with the door closed the reason arrives changed. The forecast got the number wrong, not the
ruler: the sabotage is caught, and the two extra failures point to the same hole.

### S2 · action: action sends the human origin rather than the system origin
`p_origem: "automacao"` → `p_origem: "manual"`.

**Prediction:** the unitary "with `contato` on…" fails in the assertion of arguments.
**Measured:** exactly 1 fail out of 11, that one. ✅

## Leg 2 — open conversations

### S3 · action: also passes the conversation WITHOUT owner (queue/AI)
`conversa.assigned_to_user_id !== null &&` comes out of the filter.

**Forecast:** the conversation unit fails due to an MORE call.
**Measured:** exactly 1 fail out of 11, that one. ✅

### S4 · action: exits the status filter — the CLOSED conversation becomes reachable again
`.not("status", "in", ...)` comes out.

**Prediction:** the same unit fails the filter assertion.
**Measured:** exactly 1 fail out of 11, that one. ✅

### S5 · action: the passage is no longer opt-in (the design defect that the issue prohibits)
`opcoesDePassagem` returns `{ contato: true, conversas: true }` always.

**Prediction:** disapprove "with both options turned off" and the explicit `false`.
**Measured:** **7 failed** out of 11 — the two predicted and five more, because forcing
passing changes the `detail` of all cases with the speakers turned off. The ruler
catches the defect; the higher number just shows its reach. ✅

## What sabotage DID NOT cover
- A closed conversation at the BANK: the filter is for the consultation, not for `fn_conversation_assign`;
the bank side of the assignment was already covered by `rodizio`/`assignment` before this
delivery and has not changed.
- Real competition in transfer (`p_expected_assignee`): the stuntman returns what the
function would return; the behavior of the function has not changed.
