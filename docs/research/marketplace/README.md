# Marketplace and Extensions — architectural research

**17/Sep/2026.** Three parallel and independent investigations into the epic *Marketplace and Extensions*.

- **Worktree:** `/Users/rafaelmelgaco/wt/marketplace-ext` · **Branch:** `feat/marketplace-de-extensoes`
- **base SHA:** `8ad4e2572` (real top of `origin/main` at 10pm on Sep 17)
- **Ruler:** **CONFIRMED/MEASURED** (I read the code or ran the command, with evidence cited),
  **INFERRED** (derived from reading) and **PROPOSED** (drawing) have separate meanings.
  Evidence of reading is not proof of execution.

| Front | Question |
|---|---|
| [01 — What impacts](01-o-que-impacta.md) | What existing bases condition the marketplace, and what they require or prohibit |
| [02 — What will be impacted](02-the-that-will-be-impactado.md) | What works today, changes behavior or is at risk of regression |
| [03 — What could impact](03-the-that-can-impactar.md) | What turns the epic into a problem: failures, attack, cost, impossible promises |

The summary to follow without reading all three is in **PROG-030**, in the folder `Decisão Implementações`.
The choices that depend on the product owner are in **DEC-007**.

## The five conclusions that changed the plan

1. **The public page lives in another repository** (`deskcomm-site`), outside this CI, and this
repository does not generate static page. The public storefront is a second pull request.
2. **Installing is the act of the installation administrator**, not the tenant user: requires
`is_platform_admin`, scope `full` and no support session (`lib/extensions/http.ts:43-70`).
A store that confuses the two audiences becomes a catalog where every button returns 403.
3. **The package never provides a URL** — it names a capability, and the server resolves to a
   constant destination (`app/api/v1/extensions/[id]/open/route.ts:44`), which the client rechecks
(`components/extensions/ExtensionGuide.tsx:149`). Any expansion of capacity must
preserve that property, and it needs a test that affirms it **as property**.
4. **A shell command that talked to the database would lose everything**: origin policy, DNS binding,
two-step verification, strict parser, and the entire audit trail — the actions of
audit are written in the service, not in the database. A command is only safe as a thin HTTP client.
5. **A download counter records IP by default** in any infrastructure, and this rebuilds
adoption — exactly what the metrics policy refused. The measurement needs to be decided.
