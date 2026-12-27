# Features — Analytics

This file covers performance, reports, billing, and audit trails.
Extracted from the CHANGELOG through 1.79.0 and checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file; to see subsequent changes, use
`bash scripts/buscar.sh <palavra>` (from the skill directory).

### Análise → Atividades

- **Por etiqueta tab** — Reports gain a tab with conversations, average wait time, and the share by tag for the period. (API since 1.63.0). Where: Análise → Atividades → Por etiqueta. _(since 1.63.0)_
- **Activity report** — Atividades separates team, AI, and automated actions into charts, rankings, and a list. _(since 1.15.0)_

### Análise → Audit Log

- **Retention cleanup reports batches and fails independently** — If cleanup is interrupted, it preserves counts for completed batches (the report and audit no longer show zero for data already deleted). A cleanup failure no longer skips the day's anonymization or erases other counts: each task fails independently and is named in the report, and LGPD follow-up still runs. Where: Análise → Audit Log (`data-retention` run). _(since 1.79.0)_
- **Audit log shows before and after** — The log now includes previous and new values for amount, currency, owner, and date. _(since 1.73.0)_
- **Persistent audit log** — Every action is recorded and retained for five years. _(since 1.0.0)_

### Análise → Desempenho

- **By channel board** — Metrics gain a row per number, with conversations, first human reply, and unanswered conversations. _(since 1.77.0)_
- **Automation attribution** — Atrito distinguishes agent messages from messages sent by automation, with a separate label. Where: Análise → Desempenho → atrito. _(since 1.36.0)_
- **Friction Index** — Desempenho measures the system's purpose using its own criteria. Where: Análise → Desempenho → atrito. _(since 1.2.0)_
- **Silent losses are counted** — Abandonment, repeated questions, and silent waiting are measured. Where: Análise → Desempenho → atrito. _(since 1.2.0)_
- **Metrics by agent** — Desempenho separates each person's activity. _(since 1.0.0)_

### Análise → Faturamento

- **Record transactions outside a comanda** — Record income or an expense and pay it later; a paid transaction can only be reversed with a counter-entry. Where: Análise → Faturamento → lançar. _(since 1.41.0)_
- **Billing report** — Faturamento reports income, balance, average ticket, and commission by person and period. _(since 1.41.0)_
- **Billing by service** — Lists show the ten services and customers that support the business. Where: Análise → Faturamento → listas. _(since 1.41.0)_

### Análise → Honorários

- **Honorários module** — The screen records contracts and installments; the AI can answer questions about billing and payment. _(since 1.61.0)_

### Análise → Hub "Ver tudo em Análise"

- **Ver tudo em Análise hub** — The overview lists all five with a summary; the menu keeps the three weekly views. _(since 1.15.0)_

### Análise → Meta Ads

- **Meta Ads in the CRM** — The screen fetches campaigns with cost and reach when Atualizar is clicked; it does not store anything. (Connect rate column in 1.34.0). _(since 1.15.0)_
