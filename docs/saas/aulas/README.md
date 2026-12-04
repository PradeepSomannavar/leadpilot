# Class scripts: your SaaS with DeskcommCRM

Five classes, in order of [dealer journey](../README.md). Each script says what the class
delivery, what to prepare before recording, the scenes, what to show on the screen, the mistake that is worth
worth showing what is happening and the student's task.

The scripts **do not repeat** the steps: they point to the guide who is the source, and who records
Follow the on-screen guide. When the guide changes, the lesson changes along with it, without duplicate text to
grow old.

| # | Class | Reference Guide |
|---|---|---|
| 1 | [From empty server to Coolify](01-servidor-e-coolify.md) | [`../coolify.md`](../coolify.md), Steps 0 to 4 |
| 2 | [CRM and the bank in the air](02-instalar-o-crm.md) | [`../coolify.md`](../coolify.md), Steps 5 and 6 |
| 3 | [First day as owner and first customer](03-primeiro-cliente.md) | [`../README.md`](../README.md), steps 1, 3 and 4 |
| 4 | [Charge: plans, Stripe or Asaas, ruler](04-cobrar.md) | [`../cobranca.md`](../cobranca.md) |
| 5 | [Maintain: cost, update, backup and contract](05-manter.md) | [`../coolify.md`](../coolify.md) and [`../contrato-e-lgpd.md`](../contrato-e-lgpd.md) |

## Before recording any class

- Use a **test VPS** and **test domain**. No on-screen production.
- **Never show** password, API key, token, the installer's "Initial Credentials" block,
nor the file `.env`. If one appears, cut the scene and change the key.
- Charging keys on the screen: only the **test** ones (`sk_test_`, `rk_test_`, `$aact_hmlg_`), and
even those blurries.
- Check the version you will show: `curl -s https://SEU_DOMINIO/api/v1/health` returns
`"version"`. Say this version in class: screens change between versions.
