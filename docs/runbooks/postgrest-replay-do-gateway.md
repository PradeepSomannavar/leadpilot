# PostgREST on 503 PGRST002 with healthy bank — Supabase gateway replay

Incident 2026-09-11 (production VPS, project Supabase `kkffykiqbjamvopnrhaa`).
Conserto estrutural: migration `0237_guarda_contra_replay_do_gateway`.

## Sintoma

- All screen in "Something went wrong"; the app log repeats in all routes and crons:
  `PGRST002 Could not query the database for the schema cache. Retrying.`
- `psql` by pooler responds in milliseconds. The bank is not the problem.
- `curl "$SUPABASE_URL/rest/v1/<qualquer tabela>"` → 503 with the same `PGRST002`.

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

## Diagnosis (each line is a command, not a statement)

Rollbacks per second — replay signature is "thousands per second with app idle":

```bash
psql_vps -Atc "select xact_rollback, xact_commit from pg_stat_database where datname=current_database()"
sleep 10
psql_vps -Atc "select xact_rollback from pg_stat_database where datname=current_database()"
```

Who is having an abortion (measured: only `fn_followup_patch` and `fn_google_appointment`, both ending in `40001`):

```bash
psql_vps -Atc "select state, left(query,120) from pg_stat_activity where usename='authenticator' and state<>'idle'"
```

Proof that the VPS is NOT the source (57 packets on port 443 in 14 seconds against 31,839 rollbacks):

```bash
timeout 12 tcpdump -ni any -w /tmp/cap.pcap "port 443"; tcpdump -nr /tmp/cap.pcap "tcp dst port 443" | wc -l
```

Who is the origin — `sb-request-id` is UUIDv7 and the initial 48 bits are the instant at which the gateway accepted the request.
To see it without stopping anything, expose it to `application_name` inside the reexecuted function for a few seconds
(`perform set_config('application_name', left(current_setting('request.headers',true)::jsonb->>'sb-request-id',63), true)`),
sample `pg_stat_activity` and RESTORE the original body (`pg_get_functiondef` before, `diff` after). Decode:

```bash
python3 -c 'import datetime;h="01a08690-28dd";print(datetime.datetime.fromtimestamp(int(h.replace("-",""),16)/1000,datetime.UTC))'
```

If the instant is hours or days ago and the same `cf-ray` is repeated in all samples, it is the gateway re-executing —
the client that originated it no longer exists.

## Mechanism

1. `raise exception ... using errcode='40001'` (benign revision conflict) → PostgREST maps class 40 to HTTP **500**.
2. The Supabase gateway (Envoy/worker in front of PostgREST) reruns 5xx without limit, with the same `sb-request-id`.
3. Eight looped requests occupy the entire pool; loading schema cache does not get connection and fails.
4. At `AppState.hs`, loading failed ⇒ cache `Nothing` ⇒ **every** request responds 503 `PGRST002`.

## Conserto

The hook `pgrst.db_pre_request = public.fn_pgrst_recusar_replay_do_gateway` responds `PT409` (HTTP 409) to the request
whose `sb-request-id` is more than 5 minutes long. 4xx is not re-executed. Check that you are registered:

```bash
psql_vps -Atc "select rolconfig from pg_roles where rolname='authenticator'"   # contém pgrst.db_pre_request=...
psql_vps -Atc "select sum(calls) from pg_stat_statements s join pg_roles r on r.oid=s.userid where r.rolname='authenticator' and query ilike '%fn_pgrst_recusar_replay_do_gateway%'"  # cresce a cada requisição
```

**Installing the hook IN THE MIDDLE of the storm is not enough:** `NOTIFY pgrst, 'reload config'` also needs a connection from
pool, and PostgREST doesn't try again when it fails. Emergency unlocking is to call the guard from inside the
functions that are being reexecuted (a `perform public.fn_pgrst_recusar_replay_do_gateway();` line right after the
`begin`), wait for the rollbacks to reset, send `NOTIFY` again and RESTORE the original bodies with empty `diff`.

## Other branch: out of memory/IO (NOT gateway replay)

The symptom is the same 503 `PGRST002`, the mechanism is different — and changing the diagnosis here wastes hours. Before
suspect replay, confirm that **the hook is registered and the pool is empty**; if it is, this is the other branch.

Measured on Supabase installation **free, compute Nano (0.5 GB)** on 10/29: 100% of `/rest/v1` calls on 522 per
~6 h, with no one using it, and only came back with *Restart project* manual.

**As the cache is lost without anyone asking for anything.** The Nano goes into swap (the panel showed ~480–600 MB and commitment of
1.49 GB the day before) and consumes the *Disk IO Budget* (58% balance; exhausted = 5 MB/s). With the slow disk, everything goes wrong.
`statement_timeout=8s` from paper `authenticator` — including PostgREST schema cache introspection
(`WITH -- Recursively get the base types of domains …`), which with the healthy bank takes ~722 ms in this scheme
(213 tables, 584 functions, 684 policies, 759 indexes, 222 triggers). Without caching, every request becomes `PGRST002`, which
PostgREST tries again, introspection pops again — and stays in this loop for hours.

**Diagnostics (each step is a command or an exact path on the panel, not an assertion):**

1. **Has introspection broken through the roof?** It's the most direct signal in this branch, and it **doesn't** read by `psql`:
`postgres_logs` is a source from the panel's *Logs Explorer*, not a database table (at `psql` gives
`relation "postgres_logs" does not exist`). In the panel: **Logs → Logs Explorer**, and run:

   ```sql
   select timestamp, event_message from postgres_logs
   where regexp_contains(event_message, 'base types of domains')
     and regexp_contains(event_message, 'statement timeout')
   order by timestamp desc limit 20
   ```

**Zero lines does not discard this branch.** This probe was not measured against a project in the loop: at `postgres_logs`,
the query text can come in another field (the `metadata`), and not in the line
`canceling statement due to statement timeout`. If it gives zero, run it again, matching only
`regexp_contains(event_message, 'statement timeout')` and open the `metadata` of the lines in the drop window to see
which appointment was cancelled.

2. **Is the replay hook actually registered?** If so, this is NOT the replay branch:

   ```bash
   psql_vps -Atc "select rolconfig from pg_roles where rolname='authenticator'"
   ```

3. **Is the disk at capacity?** In the panel: **Project Settings → Infrastructure → Disk IO Budget**.

**Fix:** *Restart project* in the Supabase panel (it is the only way that returns the cache without waiting for the launch window
IO). If the project comes to a standstill again, compute is the bottleneck: see `supabase-compute-insuficiente-free.md` for what
measure before getting on the Nano.

## Follow-up (not done here)

Benign conflict shouldn't come out as 5xx. Change `40001` to a code `PTxxx` (409) in the 25 functions / 71 points of
`raise` and the ~20 client points that read `code === "40001"` is class improvement; the hook is the network that holds
while this doesn't happen — and afterwards too, because any 5xx (new bug, timeout) becomes re-executable again.
