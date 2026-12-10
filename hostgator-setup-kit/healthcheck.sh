#!/usr/bin/env bash
# Quick diagnosis: container status + app health (Supabase/Redis/WAHA).
#
# EXIT CODE: 0 only when the app declares itself `healthy` in
# /api/v1/health (and the probe was able to respond). Any other
# outcome — `degraded`, `unhealthy`, app mute, JSON unreadable —
# outputs 1, after printing the rest of the diagnosis. Until #4087 it
# always output 0, so neither cron nor monitor could use this as an alarm.
source "$(dirname "$0")/_common.sh"
enter_project

# Assume failed until the probe proves otherwise (fail closed).
saude_app_ok=1

step "Containers"
# MEASUREMENT (#1955): with the resolution of Docker saturated (`dial
# udp 8.8.4.4:53: i/o timeout`), `docker ps` also crashed — and
# healthcheck was stuck at "▶ Containers" forever, precisely on the screen
# that the owner opens to find out what happened. With a deadline he says
# that Docker did not respond and the rest of the diagnosis continues to run.
if com_prazo 45 docker compose $(dc_files) ps; then
  :
else
  c_red "⛔ Docker didn't respond within 45s. Either the daemon is stuck, or the resolver"
  c_red "   is saturated (journalctl -u docker -n 100 | tail). Meanwhile, the"
  c_red "   docker commands keep hanging: restart Docker with"
  c_red "   systemctl restart docker."
fi

step "App internal health (/api/v1/health)"
# Runs from within the compose network (the route is not publicly exposed
# without TLS). Same deadline as `ps` above, for the same reason
# (#1955): a `docker exec` with a saturated resolver would also hang here,
# and this was the second point in which healthcheck would not respond at all.
#
# #4087: whoever responds "saudável ou não" is the GENERAL status of the
# route, and the decision lives in one place (relatar_saude_do_app,
# _common.sh) — the same probe that install.sh and update.sh use. Here there was
# a grep for the status `ok` in the raw JSON: `ok` is the vocabulary of CHECKS
# (ok|degraded|down), not that of the general status (healthy|degraded|unhealthy),
# so `checks.redis.status` matched and the green line came out with database OUT.
saida="$(app_health_probe 30)"
if [ -n "$saida" ]; then
  case "$saida" in
    *$'\n'*) printf '%s\n' "${saida#*$'\n'}" ;;   # the body, for the owner to see
  esac
  relatar_saude_do_app "$saida" && saude_app_ok=0
else
  c_ylw "⚠ app didn't respond to /api/v1/health. Logs: docker compose $(dc_files) logs --tail=50 app"
fi

step "Update through the screen (host agent)"
# Found on a real VPS: the agent cron is installed on the TOP of update.sh, on
# purpose (to survive an early exit) — and this creates a window in which the
# agent exists and the database schema does not yet. It then hits 500 every 5
# minutes, with the error only going to .update-agent.log and `>/dev/null` of cron.
# For the owner, the symptom is "o botão nunca
# apareceu": no clue, no alarm. This block is the clue.
if crontab -l 2>/dev/null | grep -q 'hostgator-setup-kit/agent.sh'; then
  c_grn "✓ agente instalado no cron (a cada 5 minutos)"
  log="$PROJECT_DIR/.update-agent.log"
  # Recency by MTIME of the file, not parsing the date inside: `date
  # -d` is GNU syntax and fails silently on BSD/macOS, returning "sem
  # falhas" for an agent that is now failing. `find -mmin` is portable.
  if [ -s "$log" ] && [ -n "$(find "$log" -mmin -120 2>/dev/null)" ]; then
    c_ylw "⚠ the agent recently failed to talk to the app:"
    # The last INPUT, not the penultimate line: a POST failure takes up
    # several lines (`<data> [agent] POST <url> -> <corpo>`, the HTTP code
    # on its own line, and an empty line in the middle when the body ends in
    # \n) — the `tail -2 | head -1` from before was empty. Joins non-blank
    # lines since the last header `[agent]`. The log does not take the Bearer
    # (agent.sh, post()). Cut to 300 characters: the body could be an HTML
    # error page from KBs (proxy in front of the app). `sub` takes the space
    # in front when log_err's `tail -n 200` has already taken the header away.
    c_ylw "  $(awk '/^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[^ ]* \[agent\] /{e=$0; next} NF{e=e" "$0} END{sub(/^ +/, "", e); if (length(e) > 300) e = substr(e, 1, 300) "..."; print e}' "$log")"
    c_ylw "  If the update button doesn't show up on the screen, this is why."
    c_ylw "  Quase sempre resolve rodando: bash hostgator-setup-kit/update.sh"
  else
    c_grn "✓ sem falhas recentes do agente"
  fi
else
  c_ylw "⚠ the agent is NOT in cron — the update button won't show up on the screen."
  c_ylw "  Ative rodando: bash hostgator-setup-kit/update.sh"
fi

step "E-mails de acesso (confirmar conta e redefinir senha)"
# ── Why this section exists ──────────────────────── ────────────────────────
# In an OWN Supabase, GoTrue is the one who renders these two emails, and its
# default template links to `/auth/v1/verify`, which returns a `code` PKCE.
# The verifier of this code lives in a cookie SameSite=Strict, and a click
# coming from webmail is cross-site navigation: the cookie does not travel and
# the session never closes. Measured in production in 2026-09-10 — the account
# was confirmed and the person entered without organization and without a menu.
#
# The fix is to point `GOTRUE_MAILER_TEMPLATES_*` to the app route. GoTrue is
# not a service in this compose (the kit starts app, worker, scheduler, waha,
# redis, srh and caddy — self-hosted Supabase is EXTERNAL), so the kit cannot
# write this configuration. Single-server mode is the exception: Supabase
# belongs to the kit, and install-single-server.sh and update.sh write both
# keys (gravar_modelos_do_gotrue, _common.sh — #2109). Otherwise, the kit can
# only MEASURE the state and report the two exact lines, as it does here.
# Silence would be the unexplained `return` prohibited by Living System invariant 6(c).
case "${NEXT_PUBLIC_SUPABASE_URL:-}" in
  https://*.supabase.co*)
    c_grn "✓ Supabase in the cloud — the emails are set up through the Management API."
    c_dim "  The one that handles this is: bash hostgator-setup-kit/brand-emails.sh"
    ;;
  "")
    c_ylw "⚠ NEXT_PUBLIC_SUPABASE_URL empty in .env — the topology can't be determined."
    ;;
  *)
    c_dim "  Your own Supabase: there's no Management API here, the link is through GoTrue's env."

    # (a) Does the app route respond? We ask from INSIDE the compose
    #     network, as in the health section above: the route is public, but the
    #     host may be behind proxy and a TLS error here would be misdiagnosis.
    molde="$(dc exec -T app node -e "
fetch('http://127.0.0.1:3000/email-templates/confirmation').then(r=>r.text()).then(t=>{console.log(t);process.exit(0)}).catch(()=>process.exit(1))
" 2>/dev/null || echo '')"
    if printf '%s' "$molde" | grep -q 'token_hash={{ .TokenHash }}'; then
      c_grn "✓ o app serve o molde em /email-templates/confirmation"
    elif [ -n "$molde" ]; then
      c_ylw "⚠ /email-templates/confirmation respondeu, mas sem o token_hash esperado."
      c_ylw "  This version of the app is older than the fix. Run: bash hostgator-setup-kit/update.sh"
    else
      c_ylw "⚠ the app didn't serve /email-templates/confirmation."
      c_ylw "  Either it's down, or it's a version older than the fix."
    fi

    # (b) Is the GoTrue of this machine pointed there? It's not ours, so we
    #     read the environment of ANY container that declares the variable — it's
    #     reading, not writing, and it's the only way to respond without guessing.
    apontado=""; dono=""
    # The key comes from a VARIABLE, not literal within `sed`: the
    # test-validators.sh sweeps the kit charging that all `GOTRUE_MAILER_TEMPLATES_*=`
    # written here is URL http(s), and a `s/^CHAVE=//p`
    # would enter this scan as if `//p` was the configured value.
    chave=GOTRUE_MAILER_TEMPLATES_CONFIRMATION
    for c in $(docker ps --format '{{.Names}}' 2>/dev/null); do
      v="$(docker inspect --format \
        '{{range .Config.Env}}{{println .}}{{end}}' "$c" 2>/dev/null \
        | sed -n "s/^${chave}=//p" | head -1)"
      [ -n "$v" ] && { apontado="$v"; dono="$c"; break; }
    done
    if [ -z "$apontado" ]; then
      c_ylw "⚠ no GoTrue on this machine points to the app's template."
      c_ylw "  The access emails will go out with the default template, and its link does NOT end"
      c_ylw "  the session when the click comes from webmail."
      if [ "${SINGLE_SERVER:-0}" = "1" ]; then
        # The Supabase is from the kit: the person recording is the update.sh, via the private network (#2587).
        c_ylw "  Run: bash hostgator-setup-kit/update.sh  (it writes the templates into this Supabase's auth:"
        c_ylw "    GOTRUE_MAILER_TEMPLATES_CONFIRMATION=${BASE_INTERNA_DO_APP:-http://app:3000}/email-templates/confirmation"
        c_ylw "    GOTRUE_MAILER_TEMPLATES_RECOVERY=${BASE_INTERNA_DO_APP:-http://app:3000}/email-templates/recovery )"
      else
        c_ylw "  Add to the 'auth' service of YOUR Supabase (not to this compose):"
        c_ylw "    GOTRUE_MAILER_TEMPLATES_CONFIRMATION=${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}/email-templates/confirmation"
        c_ylw "    GOTRUE_MAILER_TEMPLATES_RECOVERY=${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}/email-templates/recovery"
        c_dim "  (if your Supabase runs on another machine, check there — it can't be seen from here)"
      fi
    else
      # #2587 — on single-server, the OLD standard of the kit (the public domain) makes
      # the auth search for the template using the IP of the VPS itself; behind an external
      # Traefik this gives a timeout. update.sh migrates this value to the private network.
      if [ "${SINGLE_SERVER:-0}" = "1" ] && [ -n "${NEXT_PUBLIC_APP_URL:-}" ] \
         && [ "$apontado" = "${NEXT_PUBLIC_APP_URL%/}/email-templates/confirmation" ]; then
        c_ylw "⚠ GoTrue ($dono) fetches the template through the public domain, not the private network."
        c_ylw "  Behind an external proxy that fetch may time out. Run: bash hostgator-setup-kit/update.sh"
        c_dim "  $apontado"
        apontado=""  # already warned: don't fall into the ✓ below, which would say otherwise
      fi
      case "$apontado" in
        "") ;;
        http*/email-templates/*)
          c_grn "✓ o GoTrue ($dono) busca o molde do app"
          c_dim "  $apontado" ;;
        http*)
          c_ylw "⚠ GoTrue ($dono) fetches a template that isn't the app's:"
          c_ylw "  $apontado" ;;
        *)
          c_red "✗ GoTrue ($dono) has a FILE PATH, not a URL:"
          c_red "  $apontado"
          c_red "  O GoTrue cola isso no fim do SITE_URL e busca por HTTP — o cliente"
          c_red "  receives the login screen inside the email. Replace it with an http(s) URL." ;;
      esac
    fi
    ;;
esac

step "TLS do banco (Supabase)"
# ── Why does this step exist (#829) ───────────────────── ─────────────────────
# Installation without permanent patches failed diagnostics with
# `SELF_SIGNED_CERT_IN_CHAIN`: the pooler chain is not in the default trust store,
# and the raw error doesn't tell you what to do. Here the test runs with FULL
# verification (sslmode=verify-full + sslrootcert, assembled by pg_container) and,
# when the CA is not declared, the sentence comes with the NAME of the missing
# variable — that's what the issue asks for. Nothing is turned off for the test to pass.
#
# The key is OPTIONAL, and the step treats its absence as an option, not as a
# defect: without SUPABASE_SSL_ROOT_CERT the line is informative (c_dim), without
# a download instruction. In yellow, it would tell EVERY existing installation —
# most don't require certificate verification — to download a CA it doesn't need.
# In single-server, the database is the Postgres of this machine, and the cloud
# CA does not apply. Yellow is for those who DECLARED the CA and it doesn't work.
if [ "${SINGLE_SERVER:-0}" = "1" ]; then
  c_dim "  doesn't apply: in single-server the database is this machine's Postgres, not the cloud pooler."
elif [ -z "${SUPABASE_SSL_ROOT_CERT:-}" ]; then
  c_dim "  (optional) SUPABASE_SSL_ROOT_CERT not declared in .env — nothing to check."
  c_dim "  It's only needed if your connection requires certificate verification (see the kit's README)."
elif tls_dito="$(tls_do_banco 2>&1)"; then
  c_grn "✓ database TLS verified (sslmode=verify-full with the CA from SUPABASE_SSL_ROOT_CERT)"
else
  while IFS= read -r linha_tls; do
    if [ -n "$linha_tls" ]; then c_ylw "$linha_tls"; fi
  done <<< "$tls_dito"
  c_dim "  (certificate verification stays on — nothing was turned off for this test.)"
fi

# Verdict. Only here, in the end, for the owner to see the ENTIRE diagnosis
# even when the app is out — and for the cron/monitor to have a machine
# signal. `degraded` leaves 1 together with `unhealthy`: during installation
# `degraded` passes (wait_app_healthy, it means "opcional ainda não configurado"),
# but a diagnostic called by hand cannot call an app with an out subsystem healthy.
exit "$saude_app_ok"
