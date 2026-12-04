# Each cell phone warning turns on and off by itself (PR #4310, by @mbiero)

**Type:** REGENERATED. Both captures come from `tests/e2e/notificacoes-cada-tipo-no-push.spec.ts`
with each execution (function `captura`), through the **Settings › Notifications** screen, with permission and
`PushManager` from the browser dubbed (headless Chromium responds `denied` and there is no FCM in the runner).
The screen, the route `/api/v1/notifications/push`, the session and the bank are real.

| Archive | What proves |
|---|---|
| `01-antes.png` | The screen before moving: all types with their Push switch turned on, and the two new types ("The AI passed a conversation to the team" and "Business has entered a stage that warns") only with Push — within the app they are the Notice Center. |
| `02-so-lead-atribuido.png` | After turning off "New message", the AI passage and the step: "Lead assigned to you" remain on and clickable, and the phrase says that each warning turns on and off by itself. The spec confirms that no DELETE of the registration was carried out. |

**To play:** `pnpm test:e2e tests/e2e/notificacoes-cada-tipo-no-push.spec.ts` (same
`notificacoes-diz-o-que-falta.spec.ts` prerequisites).

**Not measured by these captures:** the warning actually arriving on a cell phone, and the server failing to
send the guy silent. The second is covered by `lib/notifications/web_push.test.ts`
("the device chooses the types of warnings").
