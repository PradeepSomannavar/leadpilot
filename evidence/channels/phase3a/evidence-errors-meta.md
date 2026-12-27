# Empirical proof of the two Meta parameter errors

Measured against the real Graph API on 2026-07-28. WABA test `2434045433735175`,
number `+1 555-632-0979` (`1103328999528818`), registered recipient.

Contexto: validates the design of `lib/channels/meta/template-contract.ts` and the
"rule that kills mismatch" in `docs/doctrine/channel-restriction.md`.

| # | Shipping | Result |
|---|---|---|
| 1 | `jaspers_market_image_cta_v1` (header IMAGE) **without** `components` | **132012** — `header: Format mismatch, expected IMAGE, received UNKNOWN` |
| 2 | `jaspers_market_order_confirmation_v1` (3 params) com **2** | **132000** — `body: number of localizable_params (2) does not match the expected number of params (3)` |
| 3 | ditto with the correct **3** | **OK** — `wamid.HBgMNTUzMTk4OTY2Mzk4…` (message actually delivered) |

## What does this prove

1. **Media header It is a mandatory parameter**, even without `{{n}}` in the template. Was
structural inference so far; experiment 1 confirmed it.
2. **There are two different errors, with different codes** — count (132000) and format
(132012). Treating them as one produces the wrong error message to the operator.
3. **Counting `{{n}}` only prevents 132000.** It is blind to 132012 by construction: there is no
placeholder to count in a `format: IMAGE` header. In the 5 real templates of this
WABA, naive counting finds 3 parameters; the derivation finds 6.

## How to reproduce

`pnpm exec tsx scripts/spike-template-contract.ts` prints the contract derived from the 5
templates (actual fixture in `tests/fixtures/meta/message-templates.json`).
Tests live in `tests/unit/meta-template-contract.test.ts`.
