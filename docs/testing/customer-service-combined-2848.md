# Joint service — integration of PR 2848

Fonte: @webtecnica, head `8d28e3762f867a45a30bf4d6f76e055b3f35c844`; scope decided in issue #2542. The invitation allows reading and response without replacing the person responsible. Viewer retains its usual reading, without inviting or sending via the API. Notification and new AI guard continue outside this slice.

## Actual test of the integrated candidate

The [E2E3](https://github.com/melgarafael/DeskcommCRM/actions/runs/40426519144/job/121935888949) measured `cefb0475cb9cf9199f6ebacab27cbf294e5449c1`, checkout CI `6288e3ee360e6bdddc66230eed83e064cc45f19f`, with main `7f1` integrated. The case itself passed in **51.9 s**; the part ended with **97 cases passing and one skip**. The four PNGs are in [artifact 12702035532](https://github.com/melgarafael/DeskcommCRM/actions/runs/40426519144/artifacts/12702035532) and persistent evidence of the operation.

The journey uses four synthetic accounts and neighboring tenant. Without reloading, the invitation appears in My Account and removing it removes access to the other open session. Counting by real API and screen prove 0→1→0; the zero badge is omitted. The guest responds without taking over, with authorship preserved in the database and a single output in the controlled HTTP receiver. Viewer does not send, colleague without invitation does not see/send, invited does not close or change status. Reinvite reuses the link and retains accountability, status and auditability. The local receiver does not prove external delivery by the provider.

The same candidate's [PG17](https://github.com/melgarafael/DeskcommCRM/actions/runs/40426519119/job/121935478126) ran 13 `atendimento-conjunto-participantes.test.ts` and 16 `participante-nao-herda-controle-da-conversa.test.ts` cases, all passing. The full job failed in two `claim-respeita-hold-do-numero.test.ts` cases on the 10pm boundary; it is not counted as overall PASS.

## Central Fixture and Schema Preservation

The commit `7c14d268a30e8a8defac4989d17864efae11c122` ([PR #3530](https://github.com/melgarafael/DeskcommCRM/pull/3530), doc222=A) is merged normally. There are exactly eight lines in the retention fixture, with a 24-hour window in UTC only on its three channels and scoped cleanup; no assertion, clock or product rule changes. The patch passed the same 12 cases in PG17 real with install/update and checking the kit. The original also aired after 10pm; the valid RED remains the CI registered above.

The entire dependency 0563 precedes the entire 9016 and the final scan. Your blocks hold SHA256 `459565b5483f0a61fa4c00d4e3756f047a344dac3653d12784b228005fa35d44` and `607ebe43a4e93310728a04ef8a2f0a95f6ba2cf023db785b999a7083b4bd6b8f`. Migrations 0563/0661/9016 and previously authorized protected additions remain intact.

## Integer types generated from the database

The raw CI/CLI 2.117 was preserved and rejected: omitted `conversations.Row.tags_do_contato`. In disposable PG17.11, the SHA256 `a7f5c88e327c7c9ab556d53178012146c749bac636c39ca8dbe99693c19ba363` candidate baseline received canonical prelude and install/update with `ON_ERROR_STOP=1`. CLI 2.122.0 generated the public schema twice, byte-for-byte identical: raw SHA256 `34d0520f6d43cc14fe9275e068b2dee90a1863c8c49d86e3f1d3a36d56e28907`.

The entire output was mechanically formatted with Prettier 3.9.10: SHA256 `cdccb2698f42fe8e4173b33c75bb3b504e8ba988ad01aa7479aca6bf9766fb79`. AST: 207 tables and 248 functions; participants, proposals and computed field present; no lost canonical objects or fields. The only addition against main's types is `conversation_participants`. The central merge did not change the measured baseline. No type was written by hand; raws, commands and origin remain on the transaction receipt.

## Accept from final head

The head that incorporates central fixture and types still needs the final five checks before leaving the draft. The above evidence belongs only to the stated sources. No Ready or auto-merge.

Entrada: Inbox header and `/api/v1/conversations/[id]/participants`. Registration: `conversation.invited` and `conversation.participant_removed`. Preserves responsible, RLS, visibility preferences, and Assume. Map: `docs/architecture/customer-service-combined.architecture.json`.

Future CI collection fixes CLI 2.122.0 in isolation through its own helper, without changing dependencies, lock or stack version. The local numeric DSN is validated before appending `sslmode=disable` with URLSearchParams. AST checks the own table, proposals and the computed field; gross 2,122 passed and gross 2,117 without the field was refused. External transport does not receive this TLS exception.
