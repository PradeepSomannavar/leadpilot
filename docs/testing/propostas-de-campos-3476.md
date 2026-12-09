# Proof of revised card completion — #3476

Measured on 10/26/2026: directed bank and types generated in Postgres 17 own in
Test VPS; six review cases in the real Playwright of the IC, with Supabase
fresco aplicado do baseline. A [prova visual](../../evidence/proposals-3476/README.md)
preserves three captures, the artifact manifest and the invariants' authorized diff.

The CI identified five consumer errors of the types generated and a policy
intermediate in the baseline. Consumers now narrow uncast JSON; the
view test monitors generator nullability and maintains title prohibition
guys. The intermediate creation of the policy left the baseline. The fence and the test
da view passed together (24 cases in 2 files). The original migrations and the
final policy of 0807 remain intact.

The measured baseline has SHA256
`04651de6660552895f88858ae8ffc608c90f4272be77a896ae733db0c4a98345`.
It was applied twice to the VPS bench of candidate `8866339`, on the volume
itself preserved, and installed from scratch in part 7 of run `40400799649`. THE
Build attempt on VPS was interrupted due to resource pressure and does not count
as proof of build or UI. The processes, containers, network and listeners themselves
were closed; services unrelated to the course were preserved.

The subsequent integration of `main` into `63dfc0fda` brought 0793. The only conflict
it was the insertion of blocks 0793 and 0797 at the same point; both were preserved,
in that order and before the function scan. Policy 0807 remained intact.
O baseline integrado tem SHA256
`1807cf2be3195d1f642adbc151af35079bb8fa50d1b876a701cad905d2c67197` e recebeu
new installation and reapplication test with `ON_ERROR_STOP=1`, in a Postgres 17.11
empty and proper, without reusing the previous volume. No Next or stack
Supabase complete was started in this round; the 1 GiB container has been removed.

## Bank

The existing CI applies the baseline on installation and reapplication and measures pg15 and pg17.
The new invariants enter it without creating another gate. For the directed round
on the reserved VPS, use the same product command, with a worker:

```sh
TEST_DB_IMAGE=pgvector/pgvector:pg17 pnpm test:db \
  tests/invariants/propostas-de-campos-anonimizam-motivo.test.ts \
  tests/invariants/propostas-de-campos-rls-rbac.test.ts \
  tests/invariants/propostas-de-campos-update-com-dados.test.ts --maxWorkers=1
```

Measured on 2026-10-26: before 0807, **2 failures and 8 successes**. INSERT without
RETURNING accepted organization A with B's business, and the two legacy reasons
remained readable after 0797. After 0807: **10 successes in 3 files**,
with installation and reapplication of the baseline without error and the three checks in the kit
(checkout, v1.89.0 and v1.63.0; 184 rules each) green. The bench was new and only had
synthetic fixtures; it was removed when finished. It's not the entire banking suite.
The same SQL was measured with local number 0801 and renumbered to 0807 before
first publication, due to collision with PR #3485. The change is in the name and heading;
measured SQL commands remain the same. This directed round precedes the
removal of the intermediate policy from the baseline; the final definition has not changed.

0807 reapplies the USING link to WITH CHECK and clears the legacy reason for
two relationships with contact already anonymized. Does not recreate the waterfall: 0797 continues
being the final definition with ACL exclusive to the server. Both migrations
previous ones remain intact. The 0807 appendix comes after the creation of
table 0772; does not create functions and can be left at the end of the baseline.

- Anonymization: formal RPC as `service_role` and record RPC as session
administrative authenticated; direct link and `crm_lead_links`; neighbor in
same organization and another tenant; decision preserved; retry no effect; ACL.
- RLS/RBAC: viewer reads your proposal and does not decide; manager decides himself;
no one reads or decides the other tenant's. INSERT without RETURNING checks the
link between organization and business without hiding the problem through a SELECT policy.
- Update with data: applies the original 0772, creates a proposal, anonymizes and
proves the legacy motif is still legible; applies forward correction and requires
removal by direct and secondary links, with the line, decision and date of
Anonymization preserved. Proposals for live contacts in the same organization
and in another they maintain their contents. This case is also diagnostic:
just changing the function body does not cure already anonymized lines.

## Screen and competition

The spec runs on part 7 of the existing E2E workflow. She sows her pipeline and uses the
canonical seeds of credentials and token MCP; do not read or copy environment values
for the conversation. The target must be local to the test environment. For playback:

```sh
pnpm exec playwright test tests/e2e/propostas-de-campos-do-card.spec.ts --workers=1
```

The actual call to `/api/mcp` receives the controlled textual reading of a document
synthetic. The proposal is born through the production tool and the card remains
intacto. O manager abre o card no quadro, confere trecho/atual/proposto, confirma
`1,234` without changing the scale, fixes another case to `9,876` and discards a field.
The viewer reads it, does not receive a button and has a 403 on the direct POST. An old review receives
409 after another ruling and maintains the card's value.

Two cases use a real row lock to eliminate scheduling luck:
two HTTP requests read `pending` before competing for the UPDATE; only one can win.
In the other, `vencePropostasDeCampo` actually executes a transaction while the
POST still sees the previous version; when releasing expiration, confirm gives 409.
The captures are at `evidence/proposals-3476/`, and the CI also preserves them when
the part passes. They only contain synthetic fixtures.
Model proof is not claimed by reading PDF; the measured seam is the MCP input.

Part 7 of run `40400799649` recorded the above six cases as green
(job `121847899398`, 42 cases in total, 16.5 minutes of testing). The HEAD of the PR was
`0a52385384baf59f9bc0135789c91168bf9f91bc`; the compiled merge checkout was
`111bbf7581aeedca43a5525692683a9259b51b81`. Product comparison, baseline,
spec, seeds and workflow between them is empty. The artifact `12690158434` had the digest
checked before extraction restricted to the three images.

In the closing capture, the Measure field was below the visible area of the
panel; the value was proven by the assertion of the form and the bank, not by
this image. The test has been adjusted to roll to the field on subsequent captures.

After the UI test, the read encountered an unexpected write error that
escaped the edge API. The route now keeps the turn to slope and returns
`fail("internal_error", ... , 500)` with the generic text already used by the sister route
of contacts. Playback turned red (1 failure/15 successes); the repair was
green (16 successes), including control of `ApiError` 422. No
interface has changed; this handler line was not executed in the UI test above.
The three components `RevisaoDoDocumento`, `LeadDossier` and `LeadFieldsForm` also
kept the blobs after integrating `main`; other parts of the product have changed.
The integrated candidate needs the five mandatory checks before the merge.

## Generated types and complete verification

Measured with CLI Supabase 2.122.0 already cached on the VPS. This version generates TypeScript
in the process itself through direct connection, according to your
[effects documentation](https://github.com/supabase/cli/blob/v2.122.0/apps/cli/src/commands/gen/types/SIDE_EFFECTS.md).
The bank received the baseline and evidence above. Two schema generation passes
`public` produced byte-for-byte identical files. Playback command, in
own test folder and with the ephemeral database DSN:

```sh
supabase gen types --db-url "$TEST_DB_CONN" --schema public \
  > /tmp/database-propostas-gerado.types.ts
```

Compare the output and replace `lib/database.types.ts` with the generator result,
with mechanical formatting by Prettier already installed. The raw output remains
saved for comparison. Do not assemble new table types by hand or generate them from
remote project. Regeneration catches up with previous file lag: 170 tables
described become 206 in the real schema, and 146 functions become 248. The delta includes
structures prior to the proposal and requires evaluation in full typing.

After integrating `main`, the two passes over the integrated baseline
produziram o mesmo SHA256 bruto
`09839121c61af8d5788da5c2dcd095eddb8e99933f83d0ddadbb615a37f413e5`.
With mechanical formatting, the published file has SHA256
`d629f5f97ddd145211e43041949852069aa065553242a19c66a53408adf318ea`.
The difference against the first generation is only the function signature 0793;
neither type was assembled by hand. The manifesto records the baseline, prelude and
snapshot of the index used for generation before completing the merge.

After integration, 112 cases passed through four directed files (API of
queue, baseline without intermediate version, view type and cited evidence), in addition
from the ESLint of the six files TypeScript reached and the diff check.

The `0a5238538` CI passed typecheck, lint, pg15/pg17 bank and the other parts of the
verify, but it revealed a fragile textual count at `reabertura-1538.test.ts`:
the generator describes `retomado_de_lead_id` in `Row`, `Insert`, `Update` and also in
`Relationships`. The test now directly validates the three customer types,
with the nullability of each one, and preserves the migration, FK and
MANIFEST. Playback had one failure and 15 successes; the set of 14 files
units that mention the artifact passed 165 cases, with a worker and heap of
1.5 GiB. The search also reached the bank invariants; they were not edited
nor executed by this unitary round. The generated file remained intact.

CI measures full typecheck, lint, full suite, bank in supported majors
and build. Before exiting the draft, reconcile the actual measured HEAD results,
preserving the authorized scope of additions inherited from invariants: only
+6/−0 and +20/−0 in the two identified files, without changing previous assertions.
