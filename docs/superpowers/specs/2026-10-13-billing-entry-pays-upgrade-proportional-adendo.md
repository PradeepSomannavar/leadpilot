# Approved addendum — paid entry and prorated upgrade

Addendum approved by the product owner in doc 146 (option B, 10/15/2026). Revises D-3 of the `2026-09-29-cobranca-do-revendedor-design.md` specification: upgrade after testing applies after confirmation of proportional charging, maintaining the renewal date; downgrade applies to the next paid renewal, without proportional credit. The historical record of the original revision remains in section 3.8 of the canonical specification.

## Entrada paga

- In the public register, when billing is turned on, the person can select a plan offered. The chosen identifier is validated on the server and again by the trigger that creates the signature.
- Plan with positive test days maintains the existing trial period.
- Zero-day trial plan creates the subscription as pending and suspends the organization until the provider confirms the first payment. Renewal forbearance does not open initial access.
- With charging turned on, every new company is born with a plan: the chosen one or, without a choice, the default. Without a standard and with a plan offered, registration without a choice is refused (`plano_obrigatorio`) and "Enter with Google" disappears from the registration, because it does not include a choice.
- Exception (doc 146, option B): the reseller that does not have any plan — neither standard nor offered — continues as before. The company is exempt and the "Enter with Google" appears. The exception does not apply to those who offer plans without standard, otherwise Google and registration without choice would skip the paid entry. The same criteria is in the trigger (`fn_trial_na_criacao_da_org`, migration 0679) and in `lib/billing/registration.ts`.
- A chosen plan that was no longer offered (or was archived) between registration and email confirmation is considered as having no choice: the company was born according to the standard.
- Ports without a selector also follow the rule: order approval (approval mode) takes the plan chosen in registration; recovery at `/get-started` shows the selector (this is where anyone who entered via Google exits on the login screen); integration `/api/v1/tenants/provision` receives `409 plano_obrigatorio`.
- With charging turned off, nothing changes: no company is born with a plan.

## Switch plans

- Upgrade requested by the company during the paid period: calculate `round((preço_novo - preço_atual) × fração_restante_do_período)`, issue a separate charge by the provider and maintain the current price and limits until confirmation.
- With confirmation, update the recurring price of the existing subscription and apply the new plan. Preserve the current customer and renewal anchor.
- Downgrade, difference below R$5.00 and every exchange made by the owner maintains the current plan and limits until the next paid renewal; There is no proportional refund on this delivery.
- The difference is charged until the end of the calculation period: pay later, the plan is only valid on the next paid renewal; unpaid, it is expired at the provider.
- If the reliable start/end of the period is missing, reject the calculation and keep the current plan. Never estimate the value from the date the organization was created.
- The panel compares price, range, seats, channels and monthly AI ceiling before confirmation and informs the estimated value and next renewal date.

## Decisions applied

- Upgrades are applied after the provider confirms the proportional payment (Pix/card/boleto); renewal maintains the current date.
- Downgrades do not generate credit and only apply to the next paid renewal.
- The initial paid entry is separate from the renewal tolerance: access only opens after the first confirmed payment when the plan does not offer a trial.
- The application does not return a link if it fails to persist the payment reference; attempts to invalidate the created charge. With a pending charge, requesting another plan will expire at the provider sooner; already paid, refuse.
