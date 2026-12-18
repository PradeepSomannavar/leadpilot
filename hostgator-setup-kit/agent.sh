#!/usr/bin/env bash
# Update agent: runs by cron every 5 minutes on the HOST.
#
# It does NOT receive commands from the app — it receives a boolean. Announces
# the installed version, reads in the response whether someone clicked on
# "Atualizar agora" on the screen and, if so, runs the update.sh of the published
# tag. This is what keeps the CRM in a container without any access to the host's Docker.
source "$(dirname "$0")/_common.sh"
enter_project

SECRET="${INTERNAL_CRON_SECRET:-${INTERNAL_SECRET:-}}"
[ -n "$SECRET" ] || exit 0
[ -n "${NEXT_PUBLIC_APP_URL:-}" ] || exit 0

API="${NEXT_PUBLIC_APP_URL}/api/v1/system/agent"
LOCK="${PROJECT_DIR}/.update.lock"
LOG="${PROJECT_DIR}/.update.log"
# PERSISTENT log (append) of communication/execution failure — distinct from
# the .update.log above, which is overwritten with each run of update.sh. A
# POST that fails silently is the worst failure mode of this feature (the
# symptom becomes "o botão não aparece" and no one knows why); everything that is
# not 2xx (or a command failure that we chose not to kill the script) falls here.
ERRLOG="${PROJECT_DIR}/.update-agent.log"

# _common.sh calls `set -e -o pipefail`. With pipefail, ANY command/pipe
# substitution whose status is not explicitly neutralized kills the script
# right there, without printing anything — even worse after responding to the
# app that is going to run (run "dispatched"): the agent dies, never reports,
# and the run is stuck forever (the unique index of the migration 0090 refuses
# any new request). Rule followed below: NO substitution can overturn the script —
# or the command inside it already has its own "|| true"/"|| echo" (git
# describe/rev-parse), or the entire assignment ends in "|| true" — and value
# resulting void is always handled
# explicitly, never left to `-e` to decide for us.
log_err() {  # log_err <message> — records with timestamp, cuts to ~200 lines
  printf '%s [agent] %s\n' "$(date -u +%FT%TZ)" "$1" >> "$ERRLOG" || true
  { tail -n 200 "$ERRLOG" > "${ERRLOG}.tmp" && mv "${ERRLOG}.tmp" "$ERRLOG"; } 2>/dev/null || true
}

# Before anything else: does this copy of the repo run this project Docker?
#
# Early on purpose — before even ANNOUNCING the version. A copy that is not
# the owner would announce its version of the tree, and the app would offer
# "Atualizar agora" based on a number that does not describe what is in the air.
recusar_projeto_de_outra_arvore log_err || exit 0

# Rotate HERE the scheduled-task password leaked into system logs (#1054)
# when the update came from the screen's button: an `update.sh` controlled
# by agent.sh cannot rotate it (the agent uses the old password until
# completion). This run already uses the new kit — cron rereads the file
# every 5 minutes — and does not yet hold an update lock. Only once: the
# on-disk marker ends this step. After rotation, `setup_event_log_drain_cron`
# rewrites the crontab line (an installation updated through an old update.sh
# still has the password in that line), and this run's SECRET becomes the new value.
if [ ! -e "${PROJECT_DIR}/${MARCA_SEGREDO_DO_CRON_NOME}" ]; then
  if trocar_segredo_do_cron_vazado >/dev/null 2>&1; then
    if [ -n "${SEGREDO_DO_CRON_TROCADO:-}" ]; then
      setup_event_log_drain_cron >/dev/null 2>&1 || true
      log_err "I changed the routines' internal password (the old one was left in the system log by earlier versions of the installer). Recommended: delete the old logs — sudo truncate -s 0 /var/log/syslog && sudo rm -f /var/log/syslog.* && sudo journalctl --rotate && sudo journalctl --vacuum-time=1s"
    fi
  else
    log_err "I couldn't change the routines' internal password in this run — I'll try again next time"
  fi
  SECRET="${INTERNAL_CRON_SECRET:-${INTERNAL_SECRET:-}}"
fi

post() {  # post <json> → response body in 2xx; EMPTY on any failure
  # (whoever calls, e.g. the run_result retry loop, uses "saiu vazio" as a
  # failure signal — that's why the body is only printed in the success branch).
  local out http_code body
  out="$(curl -sS -X POST "$API" \
    -H "Authorization: Bearer ${SECRET}" \
    -H 'Content-Type: application/json' \
    --max-time 20 -d "$1" \
    -w $'\n%{http_code}' 2>&1)" || true
  http_code="${out##*$'\n'}"
  body="${out%$'\n'*}"
  case "$http_code" in
    2[0-9][0-9])
      printf '%s' "$body"
      ;;
    *)
      log_err "POST ${API} -> ${out}"
      ;;
  esac
}

# The lap alone told to the panel (#2757).
#
# The agent already talks to the app via this route (heartbeat and run_result); This is
# the third message, and it exists because the automatic return was invisible to anyone
# using the screen: the record was only in `.update-agent.log` on the VPS, and anyone who
# opened the panel saw the version change without explanation. The body does not carry
# any commands — just the fact (from which version to which, why) —, following the same
# rule as the rest of the route: what crosses the border is information, never instruction.
#
# The message contains the ENDING of the lap (#3271), in a specific field (`ok`).
# Without it, the panel treated the lap that ended well and the one that failed in
# the same way: the screen stated "está no ar agora" in both cases and also
# offered a return button pointing to the version that was already running. The
# reason remains in `reason` (it is the text that anyone who reads it understands),
# but the field decides the outcome: code 0 = the lap is over; any other = not finished.
#
# Failure here DOESN'T knock anything down: the return has already happened, and
# the worst outcome of a warning that doesn't pass is the usual `.update-agent.log`.
avisar_volta_no_painel() {  # avisar_volta_no_painel <where did you return> <version that did not respond> <failures> <return rc>
  local para="${1:-}" falhou="${2:-}" falhas="${3:-}" rc="${4:-0}" ok motivo corpo
  [ -n "$para" ] || return 0
  motivo="the site didn't respond in ${falhas:-2} health checks in a row right after the update"
  if [ "${rc:-0}" = "0" ]; then
    ok="true"
  else
    ok="false"
    motivo="$motivo (the rollback ended with code $rc)"
  fi
  corpo="{\"kind\":\"rollback\",\"returned_to\":\"$(esc "$para")\",\"failed_version\":\"$(esc "$falhou")\",\"ok\":$ok,\"reason\":\"$(esc "$motivo")\"}"
  post "$corpo" >/dev/null 2>&1 || true
  return 0
}

json_field() {  # json_field <body> <field> — no jq, which may not exist on VPS
  printf '%s' "$1" | tr ',' '\n' | grep -o "\"$2\":[^,}]*" | head -1 | cut -d: -f2- | tr -d '" '
}

# Do not confuse the JSON boolean true with the string "true" or another value.
json_bool_true() {
  printf '%s' "$1" | LC_ALL=C grep -E "\"$2\"[[:space:]]*:[[:space:]]*true([[:space:]]*[,}]|[[:space:]]*$)" >/dev/null
}

# Escapes text to fit inside a JSON string, without relying on jq:
# 1) remove controle C0 cru (0x00-0x08, 0x0B-0x0C, 0x0E-0x1F) e DEL — cobre
#    including ANSI sequences (ESC=0x1B), which update.sh ITSELF emits via
#    c_grn/c_ylw/c_red and which therefore actually appear in log_tail, not just
#    in theory; \t and \n are left out of -d because they become placeholders below.
# 2) exchange real tab/newline for placeholder bytes (0x02/0x01 — already removed
#    of the text by step 1, so they do not collide with real content).
# 3) escapes backslash and quotation marks from ORIGINAL content (before reintroducing
#    any new backslash).
# 4) replaces placeholders with real JSON sequences (\t, \n) — via
#    tr/sed over the entire STREAM, never per record (awk 'ORS=...'
#    joins line breaks with a separator added ALWAYS, including after
#    the last record — this created an extra "\n" when the text does not
#    end in a real line break, e.g.: truncation in the middle of a line).
#
# `LC_ALL=C` at EVERY stage: under a UTF-8 locale (the
# Debian/Ubuntu default, including cron), `tr`/`sed`
# validate multibyte input and ABORT with "Illegal byte
# sequence" on an invalid byte — precisely what `head -c`
# can leave when truncating a UTF-8 character (deliberately
# reproduced: the same bug as item 1a, exposed only under
# UTF-8 — works on a tester's LC_ALL=C machine, fails on the
# customer's default UTF-8 VPS). With `LC_ALL=C`, these
# tools process raw bytes and never perform multibyte
# validation, so illegal sequences cannot abort processing on any host.
esc() {
  printf '%s' "$1" \
    | LC_ALL=C tr -d '\000-\010\013\014\015\016-\037\177' \
    | LC_ALL=C tr '\t\n' '\002\001' \
    | LC_ALL=C sed 's/\\/\\\\/g; s/"/\\"/g' \
    | LC_ALL=C sed $'s/\002/\\\\t/g; s/\001/\\\\n/g'
}

# ── 1. What version is installed and what is the latest published? ────────────────
FETCH_OK=1
git fetch --tags --quiet origin 2>/dev/null || FETCH_OK=0

CURRENT_TAG="$(git describe --tags --exact-match HEAD 2>/dev/null || true)"
CURRENT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
# AUTHORITY is the published release, NEVER the biggest tag. See
# `ultima_release_estavel` in _common.sh for the real case that forced the
# change (v1.20.0 existed as a manual tag, without release — and the old
# question asked to install it). The `git fetch --tags` above is still necessary:
# the API decides WHICH tag, git provides the CONTENT of it (changelog, ancestry).
LATEST_TAG="$(ultima_release_estavel)" || true
# "A API não respondeu" is different from "não há release".
# Without this distinction, the app would read silence as good
# news and say "você está em dia" to a delayed installation — the
# same defect that COMPARE_FAILED already avoids on the other side.
if [ -n "$LATEST_TAG" ]; then RELEASE_OK=1; else RELEASE_OK=0; fi

# Saved BEFORE any reset below: "vi uma tag" and "não anunciei" are different
# things. Without this, a fork without ANY `v*` tags arrives at the app with the
# same combination as an installation that already contains the last one
# published (LATEST_TAG zeroed, compare_failed=false) — and the screen has no way
# of knowing if it is ahead of a real release or if there never was a release at all.
if [ -n "$LATEST_TAG" ]; then HAS_KNOWN_RELEASE=true; else HAS_KNOWN_RELEASE=false; fi

if [ -n "$CURRENT_TAG" ]; then
  CURRENT="$CURRENT_TAG"; OFF_RELEASE=false
else
  CURRENT="$CURRENT_SHA";  OFF_RELEASE=true
fi

# The checkout still supplies release notes and update scripts; it does not
# identify containers. An old kit remains compatible, with explicit legacy
# status on the API, until this collector is installed alongside the agent.
RUNTIME_CONFIRMATION=null
RUNTIME_CONFIRMED=false
if [ -f "$(dirname "$0")/_runtime.sh" ]; then
  source "$(dirname "$0")/_runtime.sh"
  collect_runtime_confirmation
  if [ "$RUNTIME_CONFIRMED" = true ]; then
    CURRENT="v$RUNTIME_VERSION"; CURRENT_SHA="$RUNTIME_REVISION"
    CURRENT_TAG="$CURRENT"
    if [ "$RUNTIME_REVISION" = "$RUNTIME_BASE" ]; then OFF_RELEASE=false; else OFF_RELEASE=true; fi
  fi
fi

# A tag that is already CONTAINED in what runs here is not an update — it
# is a throwback, and update.sh refuses to install (without --force).
# Announcing it anyway would light up a button on the screen that the agent
# is forced to refuse later: the same ancestry test on both ends is what
# prevents the app from promising what the host will not fulfill. With no
# advertised tag, the screen says the installation is ahead of the published version.
#
# When in doubt (shallow repository that could not be completed), also DO NOT
# announce: offering the button would be offering what update.sh will refuse on the other side.
#
# But "não anunciei" and "não existe versão nova" are DIFFERENT things, and
# the app has no way of distinguishing one from the other by looking at an
# empty field — it would read silence as good news and say "você está em dia" to a
# delayed installation. That's why "não sei" travels explicitly in the heartbeat.
COMPARE_FAILED=false
if [ -n "$LATEST_TAG" ]; then
  if [ "$RUNTIME_CONFIRMED" = true ]; then
    git merge-base --is-ancestor "$LATEST_TAG" "$RUNTIME_REVISION" 2>/dev/null && CONTIDA=0 || CONTIDA=$?
  elif [ "$RUNTIME_CONFIRMATION" != null ]; then
    CONTIDA=2
  else
    is_already_in_head "$LATEST_TAG" && CONTIDA=0 || CONTIDA=$?
  fi
  case "$CONTIDA" in 0|1) ;; *) CONTIDA=2 ;; esac
  [ "$CONTIDA" = 2 ] && COMPARE_FAILED=true
  [ "$CONTIDA" = 1 ] || LATEST_TAG=""   # 0 = setback, 2 = I don't know: in both, it doesn't announce
fi
# Without any known tag AND without having been able to search: it is also not
# possible to say that there is no new version — we don't even know if there is one published.
[ -z "$LATEST_TAG" ] && [ "$FETCH_OK" = 0 ] && COMPARE_FAILED=true
# Ditto when the one who didn't respond was the releases API: we don't know if there is a
# new version, and to say that there isn't would be lying with the appearance of good news.
[ -z "$LATEST_TAG" ] && [ "$RELEASE_OK" = 0 ] && COMPARE_FAILED=true

# ── THE LABEL MAY COME IN FRONT OF THE IMAGE ─────────────────────────────────
#
# MEASURED in 2026-09-13: the screen offered "Nova versão · 1.17.16" while
# its image was still being built — because this agent decided by JUST
# looking at the tag in Git. It's about six minutes between one thing and another.
#
# Before the services were paused, clicking on that window was a shock: the
# update warned "a versão ainda está publicando" and the system continued to
# run with the old version. Now the app is STOPPED before the database and
# the return uses the NEW image address. Without an image, he won't come back.
#
# ⚠️ And here silence is CHOSEN, unlike everything else in this file. This
# block doesn't light up `COMPARE_FAILED`: that would be inventing a false
# signal, because the comparison worked — what's missing is the image, not the
# answer. And there is no field in the beat for "existe versão nova, mas ainda
# não dá para instalar". Staying silent for a few minutes is the right choice here
# and only here, for three reasons: the state is transient, it heals itself in
# the next pass (5 min), and the alternative is a button that takes down the system.
VEREDITO_IMAGEM=""
if [ -n "$LATEST_TAG" ] && [ "$LATEST_TAG" != "$CURRENT" ]; then
  VEREDITO_IMAGEM="$(veredito_da_imagem_do_app "${LATEST_TAG#v}" "${CURRENT_TAG#v}")" || VEREDITO_IMAGEM=""
  # Only `ausente` shuts up. `indisponivel` is "não consegui perguntar ao
  # registro", and in this case announcing is what preserves the usual behavior — a
  # VPS with poor network output cannot remain without updates forever, in silence.
  [ "$VEREDITO_IMAGEM" = "ausente" ] && LATEST_TAG=""
  # ── And the release has FOUR images? (#1955, criterion 1) ──────────────
  # The verdict above JUST looks at the image of the app. A publication
  # run that dies in the middle leaves the TAG published with the
  # worker (or the scheduler, or the voice) non-existent — and whoever
  # clicks on "Atualizar" finds it in `up -d`, with the CRM stopped and
  # the local build burning up the VPS's memory. A release without all
  # the images ready is not offered: the silence here is transient (the
  # next pass, 5 min, reevaluates) and the alternative is a button that
  # brings down the system. Only `incompleta` is silent, for the SAME
  # reason as `ausente`: `indisponivel` is the registry down, and a VPS
  # with a bad network cannot remain without updates forever, in silence.
  if [ -n "$LATEST_TAG" ] && [ "$(veredito_das_imagens_da_release "${LATEST_TAG#v}")" = "incompleta" ]; then
    LATEST_TAG=""
  fi
fi

CHANGELOG=""
if [ -n "$LATEST_TAG" ] && [ "$LATEST_TAG" != "$CURRENT" ]; then
  # Cuts to 30000 RAW bytes, not 60000: Zod's ceiling (CHANGELOG_MAX_BYTES,
  # lib/system/changelog.ts) is 64000 and applies to the ALREADY ESCAPE string —
  # each quote/slash/tab/line break doubles in size in the esc() above. Cutting
  # raw in 60000 would only give 6,7% clearance: a technical changelog (code
  # snippets, regex) would go from escaped 64000 without ever hitting raw 60000,
  # and the ENTIRE HEARTBEAT would die with 422 — without short-circuiting, it
  # dies silently. Raw 30000 guarantees ≤60000 escaped even in the worst case
  # (100% of text escaping 2x), with clearance over the ceiling of 64000. The cut
  # is no longer blunt. The `awk` stops printing WHEN PRINTING the header of the
  # installed version — and the header comes on on purpose: it is what proves to
  # the app that the track is complete. This shrinks the payload in the common
  # case (one or two jump versions) instead of raising the ceiling, which would
  # kill the entire heartbeat with 422, silent. The `head -c 30000` continues
  # later, as a ceiling for the big jump. `index()` and not regex: the label has
  # `[` and `]`, and escaping that in awk is where it goes wrong. Installation
  # outside of release (CURRENT is a SHA) never works, it ends up in the entire cut
  # file, and the app declares that it did not reach it. KEEP on a single physical
  # line: `lib/release/fits-in-screen.ts` reads the ceiling AND `-v cur=` from here by
  # single-line regex and EXPLODES if it is broken. There are two readers, with
  # different actors — the test charged by the PR AUTHOR
  # (tests/unit/changelog-fits-in-screen-of-vps.test.ts) and the one charged by the HOUSE (pnpm
  # release:acervo-cabe, outside pull_request) —, but the measurement criterion is the same: two
  # copies of the number would be two sources of truth, and the one that ages is always the copy.
  CHANGELOG="$(git show "${LATEST_TAG}:CHANGELOG.md" 2>/dev/null | awk -v cur="## [${CURRENT#v}]" 'index($0, cur) == 1 { print; exit } { print }' | head -c 30000 || true)"
  # `head -c` cuts at fixed byte, and CHANGELOG has multi-byte emoji/accent
  # (UTF-8) — a cut in the middle of a character would break the JSON in a way
  # that is difficult to trace. `iconv -c` discards the incomplete byte from the
  # end without relying on the trimming of "certo". Saved by `command -v`: If it's
  # missing on the host, we skip the cleanup (the changelog stays as is, raw) rather
  # than the entire changelog disappearing silently because of a missing dependency.
  if command -v iconv >/dev/null 2>&1; then
    CHANGELOG="$(printf '%s' "$CHANGELOG" | iconv -f UTF-8 -t UTF-8 -c 2>/dev/null || true)"
  fi
fi

# Belt and suspenders: the "LC_ALL=C" above already makes esc() unable to abort
# due to an invalid sequence, but the death of the agent is serious enough (run
# locked forever) to justify the explicit redundancy of "|| true".
# Half pin: the app fixed to one version and the worker/scheduler following the
# mobile channel. It is the state that the FIRST update of a legacy installation
# leaves — measured in testing and in production —, and the `update.sh` that produces
# it is the old one, which does not know how to warn. This agent is the only one that
# runs AFTER it with the new kit on disk (cron of 5 min, read at each run), so this is
# where the information reaches those who stopped the first time and didn't come back.
#
# It warns, does not correct. Writing to `.env` from someone else's installation
# is a change in behavior and requires a decision from the operator — not a
# cron. Fill the gap alone, and only the gap. The state lasts for a maximum of
# one cron cycle (5 min) instead of lasting until someone runs the update again —
# which is what happened, because the screen said "concluída" and no one comes back.
PIN_CORRIGIDO="$(completar_pin_ausente .env)" || PIN_CORRIGIDO=""
[ -n "$PIN_CORRIGIDO" ] && log_err "I pinned the version of $PIN_CORRIGIDO in .env (it had no fixed version; I used the one already running)"

# What remains after correcting: explicit value on the mobile channel,
# which is the operator's decision and is not touched. Just let us know here.
PIN_FALTANDO="$(pin_incompleto .env)" || PIN_FALTANDO=""

# ── 2. One update at a time — and the padlock covers the ENTIRE agent (#2757) ─
# `flock` only protected the path of the person executing the order.
# The app vigil below ALSO triggers an update (the return alone), so
# the padlock comes into effect from here: a second cron that goes up
# while it holds an update — or a return — does not poll the app in the
# middle of the change or touch the vigil marks. `flock -n`: whoever
# didn't catch it leaves in silence, and the next cycle (5 minutes) catches it.
exec 9>"$LOCK"
flock -n 9 || exit 0

# ── 3. Did the app crash right after an update? (#2757) ───────────────────────
#
# `update.sh` returns services at any output and the block below
# returns the IMAGE when the run ends with an error — but both
# depend on someone seeing the failure happen. When the app crashes
# AFTER that, the person who most needs to leave is the owner with
# the panel in 502: the back button lives inside the app that stopped.
#
# This section is the answer, and it runs BEFORE the heartbeat on purpose: with the
# app down, POST has no response, and `|| exit 0` below would close
# the agent — the entire scene of this vigil. The mark that authorizes
# it is born in `update.sh` (step 1.6), and what disarms it is the
# vigil itself: app responding, window expired or return already triggered.
DE_VOLTA="$(vigia_ler)" || DE_VOLTA=""
if [ -n "$DE_VOLTA" ]; then
  if app_esta_no_ar; then
    # He replied: the count starts again. The mark still stands — it is the
    # validity window (two hours) that ends the vigil, not a good healthcheck.
    vigia_zerar
  else
    FALHAS="$(vigia_falhou)" || FALHAS=0
    log_err "the app didn't respond in $FALHAS of $VIGIA_FALHAS_SEGUIDAS health checks in a row right after the update — if it stays like this, I'll roll back to $DE_VOLTA on my own"
    if [ "${FALHAS:-0}" -ge "$VIGIA_FALHAS_SEGUIDAS" ]; then
      # The mark comes out BEFORE running: ONE attempt per wake, always.
      # If the return fails, the reason remains in the log for someone
      # to read — repeating it alone every 5 minutes would become an
      # update loop in an app that doesn't even go up to the previous version.
      vigia_encerrar
      # The version that did NOT respond was read BEFORE the return: after
      # `update.sh --to`, the code on disk is already that of the previous
      # version, and the warning on the panel would say that the return was for itself.
      VERSAO_QUE_FALHOU="$CURRENT"
      log_err "rolling back on my own to $DE_VOLTA: the app was down for $FALHAS health checks in a row right after the update"
      set +e
      bash "$(dirname "$0")/update.sh" --to "$DE_VOLTA" --force >>"$LOG" 2>&1
      RC_VOLTA=$?
      set -e
      log_err "rollback to $DE_VOLTA ended with code $RC_VOLTA — the full output is in .update.log"
      # The return alone is the only version change that no one asked for on the
      # screen: without this warning, whoever opens the panel sees the version change
      # without explanation (the record was only in `.update-agent.log` on the VPS). The
      # channel is the same as the one the agent already uses — see `avisar_volta_no_painel`.
      avisar_volta_no_painel "$DE_VOLTA" "$VERSAO_QUE_FALHOU" "$FALHAS" "$RC_VOLTA"
      # The end of this past: proceeding to an update request (or
      # polling again) with the app in the middle of the exchange only
      # mixes the two stories. The next cycle features everything again.
      exit 0
    fi
  fi
fi

BODY="{\"kind\":\"heartbeat\",\"supports_forced_update\":true,\"current_version\":\"${CURRENT}\",\"current_sha\":\"${CURRENT_SHA}\",\"off_release\":${OFF_RELEASE},\"latest_version\":\"${LATEST_TAG}\",\"compare_failed\":${COMPARE_FAILED},\"has_known_release\":${HAS_KNOWN_RELEASE},\"changelog\":\"$(esc "$CHANGELOG")\",\"runtime_confirmation\":$RUNTIME_CONFIRMATION}" || true

# Only in the host log, on purpose. Sending this in the heartbeat
# would be useless: the route schema is `z.object` without
# `.strict()`, so Zod DISCARDS unknown key silently — the field
# would travel and get nowhere, which is the definition of decorative
# control. When the app learns the field, then it enters BODY together.
if [ -n "$PIN_FALTANDO" ]; then
  log_err "the version of $PIN_FALTANDO is loose (following a channel, not a fixed version) — run 'bash hostgator-setup-kit/update.sh' once more to pin it"
fi
RESP="$(post "$BODY")"

[ "$(json_field "$RESP" update_requested)" = "true" ] || exit 0
RUN_ID="$(json_field "$RESP" run_id)" || true
[ -n "$RUN_ID" ] || exit 0

# It also revalidates old orders. Force never uses legacy fallback
# without observation: the helper may be gone after the app accepts the request.
FORCA_PEDIDA=""
json_bool_true "$RESP" force_requested && FORCA_PEDIDA=1
if { [ "$RUNTIME_CONFIRMATION" != null ] || [ -n "$FORCA_PEDIDA" ]; } &&
   { [ "$RUNTIME_CONFIRMATION" = null ] || ! runtime_can_install_release; }; then
  post "{\"kind\":\"run_result\",\"run_id\":\"${RUN_ID}\",\"status\":\"failed\",\"log_tail\":\"The run is incomplete or customized. Reconcile and confirm the services before installing images from a public release.\"}" >/dev/null || true
  exit 0
fi

# ── 4. Someone asked. One update at a time. ───────────────────────────────
# (The padlock is already in hand from the 2 section — the validity
# also triggers an update, and the two cannot run at the same time.)
report() { post "{\"kind\":\"run_progress\",\"run_id\":\"${RUN_ID}\",\"step\":\"$1\"}" >/dev/null; }

# Save the running image BEFORE pulling the new one: this is where we go
# back if the new app doesn't upload. `docker compose images -q` can exit
# != 0 whenever the daemon hiccups, the app is not up, or there is a
# permission problem — normal things on a VPS running this every 5 minutes, so
# always; without "|| true" this would already take the agent down BEFORE even calling the
# update.sh (found only running on purpose with the command failing).
PREV_IMAGE="$(dc images -q app 2>/dev/null | head -1)" || true
# The worker and scheduler became images published and pinned in the same version
# of the app (before they were `build:`-only and no update reached them). This
# has a cost here: a rollback that returned ONLY the app would leave the park with
# an app in the old version and worker/scheduler in the new one — a mix of
# versions that the packaging doctrine exists to prevent. Then the three return together.
#
# ONLY on an installation that has already gone through the new update.sh — that is,
# whose .env already has WORKER_IMAGE/SCHEDULER_IMAGE. In a LEGACY installation, `images
# -q` returns the ID of the old image, and writing it to the .env would be worse than
# not returning anything: the legacy scheduler was `alpine:3.20` with the crontab
# mounted by an inline `command:` that this compose no longer has. Pinning that ID would
# leave the container running pure alpine CMD — it exits immediately, and `restart:
# unless-stopped` puts it back in crashloop. The 16 crons would stop, silently, written to the .env.
if grep -qE '^WORKER_IMAGE=' .env 2>/dev/null; then
  PREV_WORKER_IMAGE="$(dc images -q worker 2>/dev/null | head -1)" || true
fi
if grep -qE '^SCHEDULER_IMAGE=' .env 2>/dev/null; then
  PREV_SCHEDULER_IMAGE="$(dc images -q scheduler 2>/dev/null | head -1)" || true
fi
PREV_WORKER_IMAGE="${PREV_WORKER_IMAGE:-}"
PREV_SCHEDULER_IMAGE="${PREV_SCHEDULER_IMAGE:-}"
if [ -z "$PREV_IMAGE" ]; then
  # Logged, not ignored: no known previous image, if update.sh
  # fails later there is NO way back — the status will read
  # "failed", never "failed_rolled_back", and it's important for a
  # human to be able to know why (docker down? first run, no stack
  # standing yet? etc.) by looking at the log rather than guessing.
  log_err "PREV_IMAGE empty (docker compose images -q app returned nothing) — rollback won't be possible if the update fails"
fi

# update.sh runs in a SEPARATE bash process (via `bash arquivo`, not
# `source`). report() calls post(), which in turn reads
# $API/$SECRET/$ERRLOG, and the body of report() itself references $RUN_ID —
# none of this goes through to the child process without explicit export:
# without this, report() "funciona" (does not break the update) but every
# run_progress fails silently (found actually running: 1st attempt gave "post:
# comando não encontrado"; corrected this, the 2nd gave 422 "Invalid UUID" — RUN_ID
# arrived empty in the son). `declare -f` also needs to include post, not just report.
export API SECRET ERRLOG RUN_ID
# The target comes from RUN, and not from the last release: the screen may have
# asked for a BACK (#2757) — and then installing the last one published would be
# reinstalling exactly the version that just broke. Route before #2757 does not
# send `to_version`; run without it falls into the usual one, which is the last
# published release (and, without an announced tag, update.sh resolves the target
# alone and refuses in Portuguese anything that is not a real update — the reason
# arrives on the screen through log_tail, instead of the run disappearing without explanation).
ALVO="$(json_field "$RESP" to_version)" || ALVO=""
[ -n "$ALVO" ] || ALVO="$LATEST_TAG"
# The target comes from the authenticated route, but the host keeps the vocabulary restricted.
if [ -n "$ALVO" ] && ! [[ "$ALVO" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  log_err "update request refused: target isn't a published version tag"
  post "{\"kind\":\"run_result\",\"run_id\":\"${RUN_ID}\",\"status\":\"failed\",\"log_tail\":\"The request's target isn't a valid published version. No update was run.\"}" >/dev/null || true
  exit 0
fi
UPDATE_ARGS=()
[ -n "$ALVO" ] && UPDATE_ARGS=(--to "$ALVO")
# The SAME guard of update.sh against "versão ANTERIOR à já instalada" (the block
# that refuses without --force), decided HERE, where git is: the target contained in
# what runs here is to go back in time. Without this line, the return request would
# die when update.sh himself refused — the run would close "failed", sending the
# person who clicked to run, in the terminal, the command that this agent had in hand.
VOLTA_NO_TEMPO=""
if [ -n "$ALVO" ] && [ "$ALVO" != "$CURRENT_TAG" ]; then
  is_already_in_head "$ALVO" && CONTIDA=0 || CONTIDA=$?
  [ "$CONTIDA" = 0 ] && VOLTA_NO_TEMPO=1
fi
# Return requested by the app only to the version from which this installation
# came. The target arrives via the route, and whoever can write to the host-app
# channel cannot, therefore, order the host to reinstall any old version (with
# the baseline and its functions). The last forward move recorded the origin
# (update.sh); without it, or with a different target, the run closes and the
# path through the terminal remains intact for anyone who has access to the server.
if [ -n "$VOLTA_NO_TEMPO" ]; then
  ORIGEM_ARQ="${PROJECT_DIR}/${ORIGEM_DA_ATUALIZACAO_ARQUIVO:-.update-de-onde-vim}"
  ORIGEM=""
  [ -f "$ORIGEM_ARQ" ] && ORIGEM="$(head -n1 "$ORIGEM_ARQ" 2>/dev/null || true)"
  [[ "$ORIGEM" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+$ ]] || ORIGEM=""
  if [ -z "$ORIGEM" ] || [ "${ALVO#v}" != "${ORIGEM#v}" ]; then
    log_err "rollback request refused: ${ALVO} isn't the version this installation came from"
    MOTIVO="Rolling back through the screen only goes to the version this installation came from${ORIGEM:+ ($ORIGEM)}. For another version, run on the server: bash hostgator-setup-kit/update.sh --to ${ALVO} --force"
    post "{\"kind\":\"run_result\",\"run_id\":\"${RUN_ID}\",\"status\":\"failed\",\"log_tail\":\"${MOTIVO}\"}" >/dev/null || true
    exit 0
  fi
fi
if [ -n "$VOLTA_NO_TEMPO" ] || [ -n "$FORCA_PEDIDA" ]; then UPDATE_ARGS+=(--force); fi

# Each execution of the agent starts without any measurement from the
# database: the round file is from this round, and residue from the
# previous execution cannot become the story of this one (the screen tells
# what happened NOW). The person recording is reaplicar_baseline, at _common.sh.
export RODADA_DO_BANCO_ARQUIVO="${TMPDIR:-/tmp}/deskcomm-rodada-do-banco.$$"
rm -f "$RODADA_DO_BANCO_ARQUIVO" 2>/dev/null || true
set +e
DESKCOMM_AGENT_REPORT=1 \
DESKCOMM_AGENT_PREV_IMAGE="$PREV_IMAGE" \
DESKCOMM_AGENT_REPORT_CMD="$(declare -f post report log_err); report" \
  bash "$(dirname "$0")/update.sh" "${UPDATE_ARGS[@]+"${UPDATE_ARGS[@]}"}" >"$LOG" 2>&1
RC=$?
set -e

# ── 5. Has the app returned? If not, return to the previous image. ───────────────────────
STATUS="success"
if [ $RC -eq "$REFUSED_RC" ]; then
  # update.sh refused BEFORE touching anything (earlier target than
  # installed, or impossible to be sure). There's nothing to undo: restarting
  # the container and rewriting the .env here would be inventing a mess — and
  # reporting "voltei para a versão anterior" would be the lie that this feature
  # spent an entire wave fixing. The reason in Portuguese is already in the log.
  STATUS="failed"
elif [ $RC -ne 0 ]; then
  STATUS="failed"
  if [ -n "$PREV_IMAGE" ]; then
    # The services we have can return. Worker and scheduler only
    # enter if their `images -q` responded: in an installation that
    # did not yet have new images, returning the app alone is still
    # the right behavior, and it is better than not returning anything.
    ROLLBACK_ARGS=(app)
    [ -n "$PREV_WORKER_IMAGE" ] && ROLLBACK_ARGS+=(worker)
    [ -n "$PREV_SCHEDULER_IMAGE" ] && ROLLBACK_ARGS+=(scheduler)

    if APP_IMAGE="$PREV_IMAGE" APP_PULL_POLICY=missing \
       WORKER_IMAGE="${PREV_WORKER_IMAGE:-}" WORKER_PULL_POLICY=missing \
       SCHEDULER_IMAGE="${PREV_SCHEDULER_IMAGE:-}" SCHEDULER_PULL_POLICY=missing \
         dc up -d "${ROLLBACK_ARGS[@]}" >>"$LOG" 2>&1; then
      STATUS="failed_rolled_back"
      # The return persists: update.sh already saved the NEW (broken)
      # images in the .env before the pull. Without rewriting here, the
      # next `up -d` — the client's, weeks later — would bring the broken
      # app back and silently undo the rollback. The saved IDs are LOCAL
      # (not registry tags), so the pull policy needs to go along with it.
      set_env_var .env APP_IMAGE "$PREV_IMAGE"
      set_env_var .env APP_PULL_POLICY missing
      if [ -n "$PREV_WORKER_IMAGE" ]; then
        set_env_var .env WORKER_IMAGE "$PREV_WORKER_IMAGE"
        set_env_var .env WORKER_PULL_POLICY missing
      fi
      if [ -n "$PREV_SCHEDULER_IMAGE" ]; then
        set_env_var .env SCHEDULER_IMAGE "$PREV_SCHEDULER_IMAGE"
        set_env_var .env SCHEDULER_PULL_POLICY missing
      fi
    fi
  fi
fi

TAIL="$(esc "$(tail -40 "$LOG" || true)")" || true

# What the database round counted from itself — three FLAT fields, with the
# names the route reads (`database_lock_contention`, `database_retries`,
# `database_pass`). Empty = not measured: the three arrive absent and the
# screen goes silent, instead of stating zero. The body is assembled in pieces
# because the missing field does not become `null` or a loose comma at the end.
RODADA_DO_BANCO="$(ler_rodada_do_banco 2>/dev/null || true)"
BODY="{\"kind\":\"run_result\",\"run_id\":\"${RUN_ID}\",\"status\":\"${STATUS}\",\"log_tail\":\"${TAIL}\""
[ -z "$RODADA_DO_BANCO" ] || BODY="${BODY},${RODADA_DO_BANCO}"
BODY="${BODY}}"

# The app just restarted: it persists for ~2 min before giving up.
for _ in $(seq 1 12); do
  OUT="$(post "$BODY")"
  [ -n "$OUT" ] && break
  sleep 10
done
