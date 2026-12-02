# Screen test — turn on appointment notification

**Ruler:** worktree `/Users/rafaelmelgaco/wt/rsky` (unique), branch
`resgate/rafaesky` @ `cb388641`, clean tree. Cool VPS-style environment:
Supabase project location `deskcomm-crm` with migration chain moved to
outside and **only `supabase/baseline.sql`** applied (`ON_ERROR_STOP=1`) — the same
that the `install.sh` of the kit applies —, `scripts/seed-e2e-credentials.ts`,
**production** (`pnpm e2e:build` + `next start`) on 3007. Login using the form,
click navigation, as a layman would do.

## O buraco

Cron `agenda-reminder` (`99c33257`) reads `calendar_event_types.reminder_enabled`
and `reminder_minutes_before` since he was born. Neither of them existed in the
`criarSchema`, `alterarSchema` or the GET projection of
`app/api/v1/agenda/tipos/route.ts`, nem em `app/app/settings/tenant/agenda/`.
No one could turn on the warning—the scan returned zero lines across the board.
installation.

## What the screen shows now

![the list says who notifies, without opening anything](lembrete-ligado.png)

On line `Lembrete E2E 037319`: **"notify the customer 60 minutes before"**, next to the
duration and location. Message that goes out alone to a customer's phone
can live hidden behind a click on "Edit" — and the other eight lines of the
The same capture, which does not have the warning turned on, does not display anything. The status appears
because it is a state, not because it is an ornament.

## What does the case of Playwright exert, measured by tool

`tests/e2e/agenda-tipos-de-agendamento.spec.ts` — "I turn on the appointment notice
on the screen, and it stays on" (registered to `SPECS_PARTE_2` of
`.github/workflows/e2e.yml`, along with the other four cases in the file):

```
o tipo NASCE desligado          getByTestId(/^lembrete-ligado-/) → toHaveCount(0)
campo de minutos travado        toBeDisabled()   ← com a caixa desmarcada
marco a caixa                   toBeEnabled()    ← e só então destrava
salvo, a lista conta            "avisa o cliente 60 min antes"
recarrego a página              o texto continua lá  ← não é estado de React
```

Result of the entire file, in a single run: **5 passed (44.7s)**.

And the bank line, after the run — because green screen is not recording:

```
$ psql … -c "select name, reminder_enabled, reminder_minutes_before
             from calendar_event_types where name like 'Lembrete E2E%';"
 Lembrete E2E 037319 | t | 60
```

## What was NOT proven on screen

The **shipping** itself. Turning on the warning is what this delivery closes; get the message out
depends on WAHA standing up, having phone contact and opening the channel window — and that's what
`app/api/v1/cron/agenda-reminder/route.test.ts` covers without a bank, plus the
`vps-fresh-onboarding` (the P0 that remains outside the CI due to external dependency).
