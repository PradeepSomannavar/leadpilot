# Review of the fields read in the document — #3476

Fonte: [E2E workflow 40400799649](https://github.com/melgarafael/DeskcommCRM/actions/runs/40400799649),
part 7, [job 121847899398](https://github.com/melgarafael/DeskcommCRM/actions/runs/40400799649/job/121847899398).
**42 cases passed; six are from this delivery.** PR HEAD:
`0a52385384baf59f9bc0135789c91168bf9f91bc`. The compiled checkout was the merge
`111bbf7581aeedca43a5525692683a9259b51b81`. Product comparison, baseline,
spec, seeds and workflow between these commits is empty.

The environment was Supabase new location, checkout baseline, canonical seeds,
Production Next and real Chromium. The data are synthetic fixtures.

| Capture | What allows you to check |
| --- | --- |
| [Review before deciding](01-revisao-sintetica.png) | Actual value, proposal, stretch and decision controls together. |
| [Review closed](02-decidida-sintetica.png) | The review has disappeared and the business form remains open. |
| [Viewer reading](03-leitura-sintetica.png) | Proposals visible without decision controls. |

The spec actually calls `/api/mcp` with the controlled text `1,234`: the tool
returns `1.234`, without changing the card. The manager confirms on the screen, and the assertion of the
form measures `1.234`, the same as the database. Another case corrects to `9,876`; other
preserves the 409 message in an old revision. Viewer receives 403 when trying
decide directly. The dispute between two decisions uses a real line lock
and only requires a 200; expiration wins a confirmation already in progress and gives 409.

In the second capture, the Measure field is below the visible area: the image shows
the closure of the review; the confirmed value was measured by the assertion in the
form. The test now rolls to this field before the next capture. Don't
attributes this improvement to the image preserved here.

The collection only accepted the `evidencia-parte-7` artifact from this run. Checked
PR, head, run, job, six green cases in the log, expiration, digest and the exact names
of three PNGs. IDs, hashes, dimensions and log lines are in [manifest](manifest.json).

After this execution, only the unexpected error branch of the decision handler
changed in the product: it keeps the rollback to pending and returns JSON 500
generic. `RevisaoDoDocumento`, `LeadDossier` and `LeadFieldsForm` maintain the blobs
measured. The complementary proof
is unitary: the new case failed with the exception escaping (1 failure/15 successes) and
passed with canonical return (16 successes), including control of `ApiError`
422. The five final candidate checks are still mandatory before the merge.

Then `main` also entered `63dfc0fda`, including migration 0793.
baseline conflict was resolved by fully preserving blocks 0793 and
0797 before function scan; the final policy 0807 remained. This required
new generation of types in an empty Postgres 17.11, limited to 1 GiB and one processor:
canonical prelude, installation and reapplication of the baseline with `ON_ERROR_STOP=1`,
two identical generations by CLI 2.122.0 and Prettier. The only difference generated is the
`fn_go_live_solta_numero_formado` signature; it remains unexecuted for
`anon`, `authenticated` or `service_role`. The temporary bench has been removed. THE
manifest separates the hashes of the UI proof from the hashes of this integrated candidate.

The proof measures MCP → queue → review → canonical edition. Does not measure model by reading PDF,
upload/attachment nor external delivery. The free reason for refusal does not feed
automatic learning; this consumer does not exist in this delivery.

The origin of @webtecnica `f1e104bdc92edb403739291dc7d771861cf52498` remains
ancestral. The [diff authorized in decision 209](invariantes-autorizados.diff), without context lines,
adds only 6 and 20 lines, without deletions. These files have not changed between
the authorized source `c987ddaa` and the revision `f1e104bd`. The original 0772 migration
has been preserved; the corrections below are 0797 and 0807. Database tests, types and
reproduction are in [QA report](../../docs/testing/propostas-de-campos-3476.md).
