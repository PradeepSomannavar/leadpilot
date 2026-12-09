# Evidence of automation rescue #3267 / #3522

The authorial source `7ca04fa958186e9471f8723ae9698ae3b7dc7e64` remains in the story. Decision 203A authorizes only the three protected diffs already examined; these files remain the same as the source. Normal integration preserves main `3b3bec7d66acea1299fb09baaea8797c7b691913`, including field proposals from #3476.

## Tipos reais

The [generation receipt](../../evidence/automations-3267/typegen-real-3522.json) declares the two parents of the merge, the combined baseline hash, and the raw and formatted hashes. A new Postgres 17.11 applied the canonical prelude and the full baseline in installation and upgrade, both with `ON_ERROR_STOP=1`. CLI Supabase 2.122.0 generated `public` twice with identical bytes; both outputs were formatted with candidate Prettier before full copying to `lib/database.types.ts`.

Against the main types, the delta is 67 added lines: `automation_rule_contact_claims`, `automation_rule_runs.contact_id` nullable and their relationship. The remaining public contracts and the full member `lead_field_proposals` remain identical. The database itself had a limit of 1 GiB, one CPU and port only on localhost; container and door were removed when finished. No type was adjusted by hand.

## Harness failures and repairs

In the source head `d4c35ceb0c37c7065e38f84c83c02788b36f4585`, [verify](https://github.com/melgarafael/DeskcommCRM/actions/runs/40422574182/job/121920325929) stopped because the native `fetch` exposes `ok` as boolean. The test now reads this property; `APIResponse.ok()` calls from Playwright remain with their original API.

[E2E part 3](https://github.com/melgarafael/DeskcommCRM/actions/runs/40422574146/job/121921396931) declined `trace` and `video` within `describe`. Derivation of `test` at file scope turns off these registers only in the scenario that emits synthetic bearers. The explicit screenshot and all assertions remain. The collection by Playwright installed 1.64.1, with its own configuration and synthetic credentials, reproduced the refusal and started to list both cases; did not start browser, server or seed.

[PG15](https://github.com/melgarafael/DeskcommCRM/actions/runs/40422574182/job/121924084076) and [PG17](https://github.com/melgarafael/DeskcommCRM/actions/runs/40422574182/job/121924084070) had a parser failure in the new historical receipt invariant. A real check of `json_agg` on Postgres confirmed legitimate newline between the records. The parser now reads the full JSON between the receipt and audit markers, preserving both records and both passes. The product's SQL and content, concurrency, and audit assertions have not changed.

## Limites atuais

The 22 files driven by types, readers and automations passed: 217 tests, one worker and 1536 MiB heap. ESLint of the two tests repaired and `git diff --check` passed. The parser controls reject invalid JSON and demonstrate the failure of the old reader with the actual raw output.

Actual navigation, visual capture and complete final candidate database matrices remain dependent on the next official CI. Test collection and type generation are not visual proof. There was no local build, installation of dependencies, Docker on Mac, environment change or website publishing.
