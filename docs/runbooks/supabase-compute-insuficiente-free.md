# Insufficient compute on Supabase's free plan — project crashes with PGRST002/522

> This runbook covers **another cause** of the same appearance. If you arrived here
> looking for Supabase gateway case **reexecuting** old requests
> (rollbacks per second, `fn_followup_patch` looped, `sb-request-id` repeated),
> **this is NOT your case** — use
> [`docs/runbooks/postgrest-replay-do-gateway.md`](./postgrest-replay-do-gateway.md).
> That one has a healthy bank (responds in ms to a `select 1`) and VPS is not the
> origin. Here the bank/project **is** unavailable due to lack of computing.

## When to use

- Installation on the **free** plan (compute Nano, 0.5 GB) from Supabase.
- `/api/v1/health` reports `supabase: down` with `reason: projeto_indisponivel`
(or, before this fix, generic `tempo_esgotado`).
- Calls to `/rest/v1/*` return **522** (Cloudflare does not reach origin) or
  **503 `PGRST002`** ("Could not query the database for the schema cache.
  Retrying.").
- With no one using the system, for hours.

## Before running — the folder and `psql`

Everything below runs **on the VPS, via SSH**, from within the installation folder, and the
`psql` is the one in the container: the VPS installed by the kit does not bring a client from Postgres
on the host. Run this block once in the session and the following commands work
copying and pasting. Why each line is in
[`rodar-sql-na-vps.md`](./rodar-sql-na-vps.md).

```bash
P="$(find /root /opt /home /var/www -maxdepth 4 -name docker-compose.prod.yml 2>/dev/null | head -1)"
if [ -n "$P" ]; then cd "$(dirname "$P")" && pwd; else echo "instalação não encontrada"; fi
psql_vps() { bash -c 'source hostgator-setup-kit/_common.sh && load_env .env && psql_run "$@"' _ "$@"; }
psql_vps -c 'select 1'   # tem de responder 1
```

## Sintoma

- 100% of `/rest/v1` calls return 522 for long periods (measured: ~6 h).
- The app responds "Something went wrong" on all screens.
- It only comes back with **Restart project** manual on the Supabase panel.
- `psql` by the pooler may be slow or unresponsive — unlike the case of
replay, in which the bank responds in ms (the test is the `select 1` of the block
[*Before running*](#antes-de-rodar--a-pasta-e-o-psql)).

## How to confirm

### 1. Dashboard — Infrastructure

In the project dashboard: **Project Settings → Infrastructure** (or
**Reports → Database**). Verifique:

- Compute size atual (Nano / 0,5 GB no free).
- CPU and memory through the roof for long periods.
- Active connections close to limit.

If CPU/memory becomes saturated without user load, it is insufficient compute.

### 2. `pg_stat_activity` — who is consuming

```bash
psql_vps -c \
  "select count(*) as total,
          count(*) filter (where state = 'active') as ativos,
          count(*) filter (where state = 'idle in transaction') as idle_em_tx
     from pg_stat_activity
    where datname = current_database();"
```

And who are they:

```bash
psql_vps -c \
  "select usename, state, count(*) as n, left(query, 80) as consulta
     from pg_stat_activity
    where datname = current_database()
    group by usename, state, left(query, 80)
    order by n desc limit 20;"
```

In case of insufficient compute, the number of active connections is low and there is no
replay/loop — the problem is the capacity, not the storm.

### 3. `pg_settings` — plan limits

```bash
psql_vps -c \
  "select name, setting, unit
     from pg_settings
    where name in ('max_connections', 'shared_buffers', 'work_mem',
                   'effective_cache_size', 'maintenance_work_mem');"
```

Confirm that the values correspond to the compute on the free plan (Nano). If the
The project has already grown, and the minimum supported compute is not the free one.

The reference values per compute are those from the Supabase doc
([*Compute and Disk*](https://supabase.com/docs/guides/platform/compute-and-disk),
**Database Max Connections** table): this is where the number is checked, because it
changes with the plan — this runbook does not repeat them from memory.

### 4. Difference for gateway replay

| Signal | Compute insufficient (this runbook) | Gateway Replay |
|---|---|---|
| `psql` respond? | slow or not | yes, in ms |
| Rollbacks/s | normal | thousands |
| Traffic origin | the project itself | gateway rerunning |
| `sb-request-id` repeated? | no | yes |
| Structural repair | increase compute / Restart | hook `fn_pgrst_recusar_replay_do_gateway` |

## Recovery

1. **Restart project** in the Supabase panel (Project Settings → General →
   Restart project). It is the immediate unlocking measured in production.
2. After returning, monitor CPU/memory. If it saturates again without load, the
   compute on the free plan (Nano, 0.5 GB) is insufficient for the volume.
3. **If it stops again**, increase the compute to **Micro (1 GB)** on the panel
   Supabase's compute system is the next step to test: it gives twice as much memory to the
   schema cache introspection. **It is not measured that it resolves:** in the only
   measured installation (29/10), the person who returned the service was *Restart project*.
   It is also not expected that the Nano will fail like this in every installation; the plan
   free remains the documented installation path.

   **Micro only exists in a paid plan, and subscribing does not change the compute.** The plan
   free runs the Nano and the Micro is from the paid plans, so this step is two
   atos: sign up for a paid plan and then change the project's compute. The project
   that came from free can continue on Nano (0.5 GB) within the paid plan,
   charged at the Micro price, until you switch. Supabase does not change on its own
   because the change causes a drop, generally less than 2 minutes according to the doc
   ([*Compute and Disk*](https://supabase.com/docs/guides/platform/compute-and-disk)).

   The plan and $10/month in compute credits belong to the organization, not
   each project: the credit covers one project in Micro, and each additional project adds up
   his compute. **Example read in the official doc on 11/05/2026**, not budget:
   Pro $25/month + Micro ~$10/month − $10 credit ≈ **$25/month** with
   a project; with two projects on Micro, ≈ **US$35/month**. Price and credit
   change; check the values and what the credit covers in
   <https://supabase.com/docs/guides/platform/manage-your-usage/compute> before
   change the compute.
4. If the project was paused due to inactivity (free pause after 1 week), use
   **Restore project** instead of Restart.

## What NOT to do

- Don't confuse it with the gateway replay: installing the replay hook doesn't solve it
  lack of computing.
- Don't run `VACUUM FULL` or heavy migrations during saturation — it gets worse.
- Do not increase the app's connection pool: do not create a CPU that does not exist.

## References

- [`docs/runbooks/postgrest-replay-do-gateway.md`](./postgrest-replay-do-gateway.md) —
  the other case, with a different mechanism.
- [`docs/runbooks/custo-e-cota-do-supabase.md`](./custo-e-cota-do-supabase.md) —
egress/space quotas in free.
