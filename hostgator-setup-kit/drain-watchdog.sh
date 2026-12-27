#!/bin/sh
# ── THE EVENT DRAIN WATCHMAN ────────────────────── ───────────────────────
#
# Called by HOST's crontab, from 15 to 15 minutes (compose's `scheduler`
# calls the same drain every minute). The report in issue #2235 measured the
# defect: `event-log-drain` was running TWICE per minute — once via the
# `scheduler` container, once via this host line — and ~62% of `service_role`
# calls to PostgREST were from `event_log`, the egress endpoint # 1 from a stopped kit.
#
# What is NOT lost: if `scheduler` goes down (container stopped, image broken,
# `docker compose up` without service), the drain cannot stop — without it,
# all automation, webhook and media derivation stops silently. That's why the
# host line is not removed: it becomes WATCH, and only hits the drain when
# `scheduler` is NOT standing. Healthy installation pays ~4 calls/hour instead of 60.
#
# The failure rule is OPEN, on purpose: `docker` missing, not allowed on the
# socket or compose with another project name ⇒ the watchman CANNOT prove that
# the scheduler is alive, so he runs the drain. When in doubt, the event
# arrives — in the worst case we return to the old behavior for a few hours,
# never to a stopped drain (which is the promise of the product that breaks silently).
#
# usage: drain-watchdog.sh <cron-url> <header-file> <compose-project>
set -u

url="${1:-}"
cabecalho="${2:-}"
projeto="${3:-}"

if [ -z "$url" ] || [ -z "$cabecalho" ]; then
  echo "drain-watchdog: the URL or the secret file is missing — I didn't trigger the drain." >&2
  exit 2
fi

# `com.docker.compose.service` and `.project` are labels that compose writes to
# every container it creates; filtering by them finds the scheduler for this
# installation without depending on WHICH compose file it uses (prod, single-server
# or local) nor on the working directory of this script. `docker ps` without `-a`
# only lists what is RUNNING — a stationary container does not count as a standing drain.
if command -v docker >/dev/null 2>&1 && [ -n "$projeto" ]; then
  vivo="$(docker ps -q \
    --filter "label=com.docker.compose.project=$projeto" \
    --filter "label=com.docker.compose.service=scheduler" 2>/dev/null)"
  if [ -n "$vivo" ]; then
    exit 0
  fi
fi

exec curl -fsS -m 45 -H @"$cabecalho" "$url" >/dev/null 2>&1
