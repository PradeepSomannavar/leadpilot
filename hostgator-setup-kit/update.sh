#!/usr/bin/env bash
# Update DeskcommCRM on the VPS: new code + database + app — with BACKUP before
# and HEALTH CHECK after. Just one command, designed for non-technical people:
#
#   bash hostgator-setup-kit/update.sh
#
# Flags: --force installs the requested version even if it
#   is the same or PRIOR to the one already here (it's the
#                  explicit way to go back in time) --skip-backup skips the
#   automatic backup (not recommended) --to <tag> installs this
#   tag instead of the most recent one published Absolute and
# resolved BEFORE `enter_project`, which makes `cd`: after it a
# relative `dirname "$0"` would point to the wrong place, and the only symptom would be
# a script from the "não encontrado" kit in the middle of the update.
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
source "$KIT_DIR/_common.sh"
# The warning that takes over the door while the CRM is stopped. It
# remains in its own file because only the UPDATE for the CRM —
# install.sh and agent.sh sourceiam `_common.sh` and has nothing to announce.
# shellcheck source=maintenance.sh
source "$KIT_DIR/maintenance.sh"
enter_project
aviso_rede_do_supabase

# ── 0-. The diagnosis loop (#1955) ───────────────────────────────────────
# Every execution ends with a readable file — including those that DIE
# before reaching the database (preflight, backup, checkout), which is
# precisely where there was no trace: what was left was the tail of the log that
# the agent keeps, and the blackout of resolving the issue left no trace of WHY.
#
# The database step trigger (`trap restaurar_servicos EXIT INT TERM
# HUP`) REPLACES this one — and from there on down,
# `restaurar_servicos` writes the same file, which calls this same function.
# Both paths write to the SAME file, and the diagnosis is silent: never to stdout.
DIAGNOSTICO_ARQUIVO="$PROJECT_DIR/.deskcomm-update-diagnostico.log"
UPDATE_STATUS="em andamento"
UPDATE_ETAPA="start, before deciding the version"
trap diagnostico_de_atualizacao EXIT

FORCE=""; SKIP_BACKUP=""; TARGET_TAG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --force) FORCE=1 ;;
    --skip-backup) SKIP_BACKUP=1 ;;
    --to) shift; TARGET_TAG="$1" ;;
  esac
  shift
done

# ── 0-. Is this copy of the repo the owner of the containers? ─────────────────────────
# Before cron and before git: updating from a second copy recreates the
# service stack with THAT copy's .env. This left WhatsApp returning 401 for
# three days on a real VPS. See `recusar_projeto_de_outra_arvore` in _common.sh.
recusar_projeto_de_outra_arvore || die "Update interrupted so as not to break the live installation."

# Single-server: the Supabase of this VPS also has an owner. And the access email
# (GoTrue) accompanies the CRM SMTP HERE, before the version decision: this is
# the command that the installer teaches you to run after configuring
# /admin/email, and "já está na versão mais recente" would exit without delivering the change.
if [ "${SINGLE_SERVER:-0}" = "1" ]; then
  recusar_supabase_de_outra_arvore || die "Update interrupted so as not to touch another installation's Supabase."
  # The GoTrue direct port comes with the installation `signup_mode`
  # (#1653). Before SMTP on purpose: it is the path that runs EVEN when the
  # update has nothing to update (the "você já está na versão mais recente"
  # output is further down), so whoever changed "só convite" on the screen
  # and ran the update takes `DISABLE_SIGNUP` in the same command — and it
  # is what closes `POST /auth/v1/signup` for those who have the anon key.
  # This call runs with the kit BEFORE checkout; the one for the new version
  # is inside `atualizar_supabase_single_server` (_common.sh), further down.
  if sincronizar_signup_mode_do_gotrue; then
    dc_supabase up -d --no-deps auth >/dev/null 2>&1 || c_ylw "⚠ I couldn't restart Supabase's auth with the sign-up mode (#1653)."
  fi
  if sincronizar_smtp_do_gotrue; then
    dc_supabase up -d --no-deps auth >/dev/null 2>&1 || c_ylw "⚠ I couldn't restart Supabase's auth with the CRM's SMTP."
  else
    # #2755 — the warning says WHY to run it again: the app does not take
    # SMTP from /admin/email to GoTrue, the call above does it. Without the
    # why, "rode de novo" seemed like order without a reason. We do not
    # mention the Update panel: its button only appears when there is a new version.
    c_ylw "⚠ No SMTP in the CRM: 'forgot my password' and sign-up confirmation don't send email. Set it up in /admin/email and run bash hostgator-setup-kit/update.sh again (it runs even without a new version) — it's what carries the SMTP to the login service."
  fi
fi

# ── 0. Turn on the screen agent BEFORE any version decision ─────────────
# Installing cron here, and not at the end, is what makes the bootstrap end: the
# paths "já está na versão mais recente" and "essa versão é anterior à sua" come
# out of the script further down, and if cron depended on them, the screen update
# would never connect precisely to those who are already up to date. It is idempotent.
setup_update_agent_cron

# ── 0+. The VAPID pair also in those who will not update anything ───────────────────
# The Notifications screen tells you to run the update, without --force. Those who
# are already on the latest version leave via the "nada a atualizar" exit just below,
# and those following `main` exit via the previous version refusal: without this call,
# the pair would never be born. Only in the gap, never exchange an existing pair (D6).
#
# Here the pair only goes to the .env. The person who brings up the app and the
# worker again to read it is `subir_para_ler_o_par`, and ONLY in the two exits
# without updating: on the real update path, `up -d` down there already recreates
# both, and the refusals of a real update (record out, dirty tree) promise not to
# have stopped anything — there the pair connects to the update that comes later.
PAR_VAPID_CRIADO=""
PAR_LIGADO_AGORA=""
completar_par_vapid .env
subir_para_ler_o_par() {
  [ -n "$PAR_VAPID_CRIADO" ] || return 0
  PAR_VAPID_CRIADO=""
  # `never`: rebuild to read the .env, never change the image. With a channel tag
  # (`always`), compose would download the top of the channel before recreating —
  # new app without the baseline, right before a refusal that says nothing has changed.
  if ( export APP_PULL_POLICY=never WORKER_PULL_POLICY=never; dc up -d --no-deps app worker ) >/dev/null 2>&1; then
    PAR_LIGADO_AGORA=1
    c_grn "$(t "✓ app e worker reiniciados para ligar os avisos com o app fechado")"
  else
    c_ylw "$(t "⚠ Criei as chaves dos avisos com o app fechado, mas não consegui reiniciar o app e o worker. Os avisos ligam quando eles reiniciarem, o que acontece sozinho na próxima atualização.")"
  fi
}

# ── 1. Is there an update? ──────────────────────── ────────────────────────
step "Looking for updates"
git fetch --tags --quiet origin 2>/dev/null || c_ylw "⚠ I couldn't reach GitHub — I'll carry on with the code already here."
# AUTHORITY is the published release, NEVER the biggest tag — see
# `ultima_release_estavel` at _common.sh. A manually passed `TARGET_TAG` is
# still valid (installing a specific version is a legitimate operation for
# someone who knows what they are doing); What no longer exists is CHOOSING
# the largest tag alone, which would install code without a published release.
[ -n "$TARGET_TAG" ] || TARGET_TAG="$(ultima_release_estavel)"
[ -n "$TARGET_TAG" ] || die "I didn't find any published version to install. (A tag existing isn't enough: the target is the latest stable release published on GitHub. If the server couldn't reach the API, try again later; to install a specific version, pass --to vX.Y.Z.)"
git rev-parse --verify --quiet "${TARGET_TAG}^{commit}" >/dev/null \
  || die "I don't know version $TARGET_TAG here. Check the name (e.g.: v1.1.0) or try again when the server can reach GitHub."
CURRENT_TAG="$(git describe --tags --exact-match HEAD 2>/dev/null || true)"

# The code being up to date DOES NOT mean that the app is: the image runs
# it. An update interrupted after checkout (network outage, lack of memory
# in the middle of docker pull) leaves the repository new and the image old
# — and from then on EVERYONE update.sh responded "já está na versão mais
# recente", locking the CRM in the old version with no visible output for
# the owner. Also covers image republished without new commit (security
# rebuild). (It came from `main`; the tag version falls into exactly the same
# trap, because the tag comparison is also satisfied with the old image in place.)
image_desatualizada() {
  # The fallback comes from `IMG_APP` (_common.sh, sourced at the top of
  # this file) and not from a literal: in a fork with its own namespace,
  # the literal pointed to the UPSTREAM image, and a `.env` without
  # APP_IMAGE compared the local digest against a registry that is not its own.
  local img="${APP_IMAGE:-${IMG_APP}:latest}" local_d remote_d
  local_d="$(docker image inspect "$img" --format '{{if .RepoDigests}}{{index .RepoDigests 0}}{{end}}' 2>/dev/null | sed 's/.*@//')"
  [ -z "$local_d" ] && return 0                 # Not even downloaded yet → update
  remote_d="$(docker buildx imagetools inspect "$img" 2>/dev/null | awk '/^Digest:/{print $2; exit}')"
  [ -z "$remote_d" ] && return 1                # no way to consult → don't force
  [ "$local_d" != "$remote_d" ]
}

MESMA_TAG=""
[ "$CURRENT_TAG" = "$TARGET_TAG" ] && MESMA_TAG=1

if [ -n "$MESMA_TAG" ] && [ -z "$FORCE" ] && ! image_desatualizada; then
  # ⛔ THE WARNING ALSO GOES DOWN HERE — this output is before the `manutencao_desce`
  # of the normal flow (further below) and the `restaurar_servicos` of the error path.
  #
  # MEASURED on a real VPS: an update died shortly after `manutencao_sobe`
  # (new tag already on disk, old image still running). The warning stood with
  # the network nickname `app`, and Caddy started delivering ELE — 503 in
  # everything: WAHA's website, crons and webhook. The app was healthy all the time.
  #
  # The comeback didn't exist: as the tag's `git checkout` had ALREADY happened,
  # every subsequent execution fell on this line, said "nada a atualizar" and
  # left — without ever touching the warning. The CRM was down for 6h30 and not
  # even the screen button came back on, because the host agent was also carrying 503.
  #
  # `manutencao_desce` is `docker rm -f ... || true`: idempotent, costs nothing
  # when there is no notice standing, which is the common case of this exit.
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$NOME_DA_MANUTENCAO"; then
    manutencao_desce
    c_ylw "⚠ There was a maintenance notice stuck from a previous update — removed."
    c_ylw "  While it was up, the CRM answered 503 to everyone."
    # Warning stuck = the previous execution died in the middle (database and/or
    # image in half); "nada a atualizar" alone would leave the app in the old image.
    c_ylw "  The previous update didn't finish. To complete it:"
    c_ylw "    bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force"
  fi
  c_grn "✓ You're already on the latest version ($TARGET_TAG). Nothing to update."
  subir_para_ler_o_par
  exit 0
fi

# Target that is ALREADY contained in what is running here = moving backwards,
# not forwards. In an installation that follows `main`, `git describe
# --exact-match` is empty: the tag comparison above goes unnoticed and, without
# this guard, the script would happily install an OLDER version than the one
# installed — turning off what the owner already has (this is how this button itself
# would self-destruct, returning to an image that does not know the update agent).
# Decline is the default; Going back in time is still possible, but only when someone
# asks for it on purpose. When the target is the SAME tag already installed, the guard
# does not apply: there is nowhere to go back in time — only the image is left behind.
if [ -z "$FORCE" ] && [ -z "$MESMA_TAG" ]; then
  is_already_in_head "$TARGET_TAG" && CONTIDA=0 || CONTIDA=$?
  case "$CONTIDA" in
    0) subir_para_ler_o_par
       refuse "A versão $TARGET_TAG é ANTERIOR à que já está instalada neste servidor.
     Instalar ela seria voltar no tempo e desligar coisas que você já tem.
     Não mexi em nada${PAR_LIGADO_AGORA:+ além das chaves dos avisos com o app fechado}: nem no banco, nem na versão do app — está tudo como estava.
     Se você REALMENTE quer voltar para a $TARGET_TAG, rode:
       bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force" ;;
    2) refuse "Não consegui ter CERTEZA de que a versão $TARGET_TAG é mais nova que a instalada
     aqui — a cópia do código neste servidor veio abreviada e eu não consegui completá-la
     (o servidor precisa conseguir falar com o GitHub para isso).
     Prefiro não mexer a arriscar te levar para uma versão anterior sem querer.
     Não mexi em nada. Tente de novo em alguns minutos; se insistir, confira a internet do
     servidor. Para instalar assim mesmo, por sua conta:
       bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force" ;;
  esac
fi

# Here we already know that there is a real update or --force. In ARM64, the
# entire release (four images + effective WAHA) is checked in the OCI index
# before backup, checkout, database or container: opting out here leaves nothing
# half done. In AMD64 there is no preflight: every published image has amd64,
# and the general preflight below (#1955) already checks the four images in the
# entire architecture. With DESKCOMM_BUILD_LOCAL the escape from #1955 is also
# valid here: whoever requested local construction does not depend on the
# registration, and refusing it here would cancel it precisely with the registration outside.
PLATAFORMA_HOST="$(plataforma_oci_do_host "$(uname -m 2>/dev/null || true)" 2>/dev/null || true)"
if [ "$PLATAFORMA_HOST" = linux/arm64 ] && ! build_local_pedido && ! preflight_plataforma_atualizacao "$TARGET_TAG" "$PLATAFORMA_HOST"; then
  refuse "Version $TARGET_TAG isn't complete for $PLATAFORMA_HOST or the configured WAHA is incompatible. I didn't change the database, images or code. Check the registry and repeat."
fi
if [ -n "$MESMA_TAG" ] && [ -n "$FORCE" ]; then
  # With --force in the same tag, no one checked the image: whoever arrived here asked
  # for a redo (it's the output that the update itself teaches when the database doesn't
  # end up clean). To say "o app está rodando uma imagem antiga" would be making it up.
  if [ -n "$SKIP_BACKUP" ]; then
    c_ylw "Redoing version $TARGET_TAG, as requested (--force): database again, and checks the app."
  else
    c_ylw "Redoing version $TARGET_TAG, as requested (--force): backup and database again, and checks the app."
  fi
elif [ -n "$MESMA_TAG" ]; then
  c_ylw "The code is already on $TARGET_TAG, but the app is running an old image. I'll update the image."
else
  c_ylw "I'll update to version $TARGET_TAG safely."
fi

# ── 1.5 Preflight: can you update without taking down what's in the air? (#1955) ──
# MEASURED in a real installation, reproduced 2x: without this question the
# update stopped the services and only discovered the time when the registry did
# not respond — then the local build fallback consumed the entire VPS memory
# (OOM in `next-build`) and the app remained 502 until a manual restart by Docker.
#
# BEFORE backup, checkout and ANY `docker stop`, on purpose: when preflight
# fails, `refuse` returns RC 3 (agent.sh reads it as "esta atualização nunca
# começou" and doesn't try to undo anything) and the CURRENT version remains live.
step "Checking whether it can be updated (preflight)"
if ! MOTIVO_PREFLIGHT="$(preflight_atualizacao "$TARGET_TAG")"; then
  refuse "Atualização NÃO começou — nada foi parado, nada foi baixado, e a versão atual segue no ar.
  Motivo: $MOTIVO_PREFLIGHT
  Resolva o motivo acima e rode de novo:
    bash hostgator-setup-kit/update.sh"
fi
if build_local_pedido; then
  c_grn "✓ preflight — Docker responded; local build requested (DESKCOMM_BUILD_LOCAL), without depending on the registry."
else
  c_grn "✓ preflight — the four images for $TARGET_TAG are ready in the registry."
fi

# ── 1.6 The return is ready (#2757) ──────────────────────────────────
# From now on, the update WILL change what is in the air. This mark is what
# authorizes the host agent to return alone, without anyone on the other
# side, if the app no longer responds after this — this is the case in which
# the update panel is right inside the app that stopped, and no button saves.
#
# It is born ONLY here: before the preflight nothing was touched (the `refuse`
# returns RC 3 and the current version remains on the air), and a brand without a
# real update would be a rollback triggered on any drop. And only with the
# version that WAS live — an installation outside of release has no tag to return
# to, and then `vigia_armar` remains silent instead of promising an impossible return.
#
# The agent is the one who DISARMS, when he sees the app responding (or when
# the validity window closes) — not this script: it ends with the app healthy,
# but it is the validity of a few minutes later that proves that the new
# version continued to stand under the first requests and under the first new cron.
#
# EXCEPT when this run IS the rollback: reverting must not arm the
# watcher. Otherwise rollback itself would write a new marker (the agent
# calls `vigia_encerrar` BEFORE invoking this script). Seeing the app still
# down because the outage was unrelated to the version, the agent would
# roll back again after two cycles, to the release just abandoned. The two
# versions would alternate every ~10 min, each with a backup and migration,
# until the two-hour window closed: the loop identified as the issue's main
# risk. One upgrade, one watch period — the version being left does not watch.
VOLTA_NO_TEMPO=""
if [ -z "$MESMA_TAG" ]; then
  # The SAME criteria as the refusal above (and the agent): target
  # contained in what runs here = previous version. `2` (I couldn't be
  # sure) is not a proven return, and then arming remains the safe side.
  is_already_in_head "$TARGET_TAG" && VOLTA_NO_TEMPO=1 || VOLTA_NO_TEMPO=""
fi
if [ -n "$VOLTA_NO_TEMPO" ]; then
  c_ylw "Rolling back to $TARGET_TAG — the post-update watch doesn't re-arm: whoever is rolling back doesn't watch."
else
  vigia_armar "$CURRENT_TAG"
fi

# ── 2. Security backup BEFORE touching the database ───────────────────────────
if [ -z "$SKIP_BACKUP" ]; then
  step "Safety backup (before touching the database)"
  # BACKUP_ESPERA_LOCK: two paths call backup.sh (this and the daily cron), and
  # in the same second they compete for the same folder (#4222). "o outro está
  # fazendo" is not valid here: this backup is the safety net for THIS update, and
  # continuing without it would be worse than waiting for the other one to
  # finish. The lock belongs to backup.sh; here it is only said that it can be expected.
  if BACKUP_ESPERA_LOCK=300 bash "$KIT_DIR/backup.sh"; then
    c_grn "✓ backup done. It only goes back into an EMPTY database, not on top of this one (restore.sh; see hostgator-setup-kit/README.md)."
  else
    if [ -n "${DESKCOMM_AGENT_REPORT:-}" ] || [ ! -t 0 ]; then
      die "The preventive backup failed. Automatic update interrupted to protect the data."
    fi
    c_ylw "⚠ the backup failed. The update does NOT delete data (it only reorganizes the contacts),"
    c_ylw "  but ideally you'd have a backup."
    read -r -p "Continue WITHOUT A BACKUP? Type 'CONTINUE': " conf
    case "$conf" in CONTINUE|CONTINUAR) ;; *) die "Update canceled by the operator to investigate the backup failure.";; esac
  fi
fi
# Notifies the host's agent (if he's the one driving) — this is what
# makes the update screen advance step by step while the app is still up.
[ -n "${DESKCOMM_AGENT_REPORT:-}" ] && eval "${DESKCOMM_AGENT_REPORT_CMD}" backup

# ── 3. New code ───────────────────────────── ──────────────────────────────
step "Downloading the new code"
if ! git checkout --quiet "$TARGET_TAG" 2>&1; then
  die "Não consegui trocar para a versão $TARGET_TAG (parece haver mudanças locais que divergem).
     Rode 'git status' pra ver, ou peça ajuda. NÃO mexi no banco — está tudo como estava."
fi
# Going forward: guard where it came from. It is there, and only there, that the host
# agent agrees to return when the request comes from the app (see agent.sh). Going back and
# reinstalling the same version does not rewrite: the origin remains that of the last trip.
if [ -z "$VOLTA_NO_TEMPO" ] && [ -z "$MESMA_TAG" ] && [ -n "$CURRENT_TAG" ]; then
  printf '%s\n' "$CURRENT_TAG" > "$PROJECT_DIR/${ORIGEM_DA_ATUALIZACAO_ARQUIVO:-.update-de-onde-vim}" 2>/dev/null || true
fi

# The kit's functions are loaded into the 16 line, BEFORE this checkout
# — so, without this rereading, the rest of this update runs with the
# functions of the OLD version, and any fix that lives in a kit
# function only arrives in the NEXT update. It was measured on a
# production VPS in 17/09/2026: after updating to the version that fixed
# the cron line (which left a secret written in crontab, and therefore in
# syslog), the old line was still there — the fix existed on disk and had
# not run. Two passes to apply a repair is the same as requiring manual
# steps from those operating the VPS, and packaging doctrine prohibits this.
#
# `_common.sh` only defines functions and constants at the top (`set -euo
# pipefail`, COMPOSE, colors, REFUSED_RC), so rereading is idempotent: nothing is
# reexecuted in effect. What changes is where the functions come from here on down.
source "$KIT_DIR/_common.sh"
# And the maintenance warning for the SAME reason, in the same line of
# reasoning above: it is also loaded at the top, it is also just a function
# definition, and the step that USES it (the database pause) comes later.
# Without this line, the paragraph above would be valid for `_common.sh` and
# would be false for the kit — a fix on the maintenance page would result in
# a late update, which is exactly the defect that the reread exists to close.
source "$KIT_DIR/maintenance.sh"

# Single-server: Supabase goes to the version pinned to the new code BEFORE the
# database (step 4 pauses parts of it, and a `up` later would reconnect them).
if [ "${SINGLE_SERVER:-0}" = "1" ]; then
  # This function also synchronizes the registration mode with GoTrue
  # (#1653). The call lives INSIDE it, and not on a line here, because it is
  # its body that the old update.sh executes in the update that brings the fix.
  atualizar_supabase_single_server || die "This VPS's Supabase didn't start (error above). I did NOT touch the CRM's database."
fi

[ -n "${DESKCOMM_AGENT_REPORT:-}" ] && eval "${DESKCOMM_AGENT_REPORT_CMD}" code

# ── 4. database: schema + data corrections (schema BEFORE the app) ──────────────
# The baseline is idempotent and self-healing. Re-applying to a base that ALREADY
# exists generates errors like "já existe" / "multiple primary keys" — this is
# EXPECTED and harmless (these are objects that were already there). We filter out
# this noise and only show real problems. Dispute error with the app live
# (deadlock) causes the file to be applied again: see `reaplicar_baseline` in
# _common.sh. Re-applying the baseline is DDL, so it goes by `url_do_schema`
# (_common.sh) and not by the app string: in an installation on Supabase itself, with
# the smaller role on `.env` as we recommend, this step started to fail silently with
# each update — and it is update.sh that delivers a new migration to the clone (issue #192).
# ── NOBODY TALKS TO THE database WHILE IT CHANGES ───────────────────────────────
#
# Measured in this installation, on the same day and with the
#   same file: everything standing
#   ................................ 113 CRM crashes stopped
#   ................................ 60 CRM + rest + realtime + studio crashes stopped .... 0 crashes
#
# Crashing here is not slowness: when `create policy` crashes, the `drop` that
# came before is already valid. The rule disappears, the database denies silent
# reading, and the screen becomes blank — indistinguishable from "não há nada aqui".
#
# It costs ~16s (measured: stop 10,3s, rise 6,0s) in an update
# whose real median is 308s and whose natural variation between
# two rounds was 785s. It is below the noise that already exists.
#
# `trap` is what prevents an error in the middle from leaving the installation
# half done: any output — success, error or interrupt — returns the Supabase
# pieces. EXIT is not enough: interruption (Ctrl+C, cron killing the round,
# restarting the machine) does not go through it in all cases — and the outcome
# would be the installation with the database parts stopped, which is what was measured.
trap restaurar_servicos EXIT INT TERM HUP

step "Atualizando o banco de dados"
# What was left wrong in the database, to be repeated at the END of the
# execution. Empty = the database finished clean (or there was no baseline to apply).
BANCO_INCOMPLETO=""
# The lines that you repeat DO NOT heal: those that are not about dispute or
# connection (permission, given). Empty with BANCO_INCOMPLETO full = only the database occupied.
BANCO_RESTANTE=""
# What to do, said by cause, in step 4 and again at the end. Running update.sh without
# --force would respond "já está na versão mais recente" and not touch the database.
# Backup is not a solution here: restore.sh only restores to an empty database (#2120).
orientar_banco_incompleto() {
  # The two halves ADD TOGETHER: a list can have contention (which repeat cures) and
  # permission or data error (which doesn't). Choosing one only hid the possible action.
  if [ "$BANCO_RESTANTE" != "$BANCO_INCOMPLETO" ]; then
    c_ylw "  Part didn't apply because the database stayed busy or out of reach over the $BASELINE_PASSADAS passes."
    c_ylw "  Check that the database is up and repeat the update, preferably at a time of little"
    c_ylw "  movimento (reaplica o banco; o site pode piscar por alguns segundos):"
    c_ylw "    bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force"
  fi
  case "$BANCO_RESTANTE" in
    "") ;;
    *permission\ denied*|*must\ be\ owner*|*permissão\ negada*)
      c_ylw "  There are PERMISSION errors, and repeating won't cure those: the .env connection isn't the database owner."
      c_ylw "  On your own Supabase, declare SUPABASE_DB_ADMIN_URL in .env — it's what runs the schema — and"
      c_ylw "  repeat the update:"
      c_ylw "    bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force" ;;
    *)
      c_ylw "  Repeating won't cure the rest of the errors above: keep the message and ask for help." ;;
  esac
  c_ylw "  The backup made before this update does NOT go back on top of this database (restore.sh only"
  c_ylw "  restores into an empty database). If you need to bring the database back to its previous state, ask for help."
}
if [ -f supabase/baseline.sql ]; then
  # The FIRST warning: between pausing and announcing, whoever had the screen open
  # would see the browser error, which is the outcome that this wave exists to achieve.
  manutencao_sobe
  pausar_o_que_fala_com_o_banco
  # Extensions that the schema requires (idempotent; same as install.sh).
  pg_container postgres:17-alpine psql "$(url_do_schema)" -c \
    "create extension if not exists vector with schema public; create extension if not exists citext with schema public; create extension if not exists pg_trgm with schema public;" \
    >/dev/null 2>&1 || true

  # ── THE database LOG IS SAVED ───────────────────── ─────────────────────
  #
  # It was discarded: the psql output was only used for the error filter and died
  # with the function. What the agent stores in `system_update_runs.log_tail` is
  # the TAIL of the update — Docker and restart —, and the database happens before.
  #
  # Measured in 2026-09-12, in a real installation: two isolation
  # rules disappeared during an update, the pipeline was empty
  # for everyone, and there was no way of knowing why — the
  # evidence had been thrown away. The only thing left was the hypothesis.
  #
  # The second argument of `reaplicar_baseline` already exists for this and
  # receives ALL passes, each with a header — better than the output of the last one.
  if reaplicar_baseline "$PROJECT_DIR/supabase/baseline.sql" "$PROJECT_DIR/.deskcomm-banco.log"; then
    if [ "$BASELINE_PASSADAS" -gt 1 ]; then
      c_grn "✓ database updated on pass $BASELINE_PASSADAS — the earlier ones didn't apply everything (database busy or unstable connection; what was missing is listed above)."
    else
      c_grn "✓ database updated (and conversations reorganized, if there was a mess)."
    fi
  else
    BANCO_INCOMPLETO="$BASELINE_INESPERADO"
    BANCO_RESTANTE="$(printf '%s\n' "$BANCO_INCOMPLETO" | grep -viE "$BASELINE_ERROS_DE_DISPUTA" || true)"
    c_ylw "⚠ Database warnings showed up that are NOT the expected ones:"
    # Without `| head`: with pipefail, the head that closes early kills the
    # printf with SIGPIPE in a large list — and the set -e would take down the
    # script here, before the PERMISSION warning, which was written precisely for it.
    listar_erros_do_banco "$BANCO_INCOMPLETO" 20
    c_ylw "  The app may still work."
    orientar_banco_incompleto
  fi
  # ── E AS REGRAS DE ISOLAMENTO SÃO CONFERIDAS ──────────────────────────────
  #
  # ## Why does this exist
  #
  # The baseline applies each rule as DELETE and then CREATE —
  # it's the only portable way, because Postgres doesn't have
  # `create or replace policy`. And this update runs WITHOUT
  # stopping in error, on purpose, so a messed up clone can heal itself.
  #
  # The two things together have a bad outcome: if "criar" fails,
  # "apagar" is already valid. The rule disappears, the update follows and
  # reports SUCCESS. With the read rule missing and per-line security
  # turned on, Postgres denies everything — no error, no warning. The screen
  # shows an empty list, which is indistinguishable from "não há nada aqui".
  #
  # Measured: A facility owner found out hours later from the empty
  # pipeline rather than the update that it had just said "concluída com sucesso".
  #
  # ## The measurement criterion, and why it's not "toda regra que o arquivo cria"
  #
  # The baseline CREATES and then DELETES the same rule on purpose at several
  # points — this is how one old rule becomes three new ones
  # (`conversations_agent_write` became insert/update/delete). Counting every
  # creation would give a false positive on a deliberate decision, and a false
  # positive undermines confidence in the entire report. The LAST operation of each rule
  # in the file is valid: whoever ends up created is expected; those who end up erased, no.
  #
  # ── AND THE COMPARISON RUN IN BYTE ORDER, ALWAYS ─────────────────────────
  #
  # ⛔ `sort` and `comm` must agree on the ordering. In GNU coreutils both
  # follow the same locale and agree (measured: Ubuntu 20.04–25.10, Debian 12,
  # AlmaLinux 8/9 give 0 in C, C.UTF-8, en_US and pt_BR). On Ubuntu 26.04, which
  # swaps coreutils for uutils (Rust, 0.8.0), `sort` orders by locale and `comm`
  # compares BYTES: under en_US/pt_BR.UTF-8, `orgs_select` falls between
  # `org_guardrail_*` and `org_voice_calls_*`, `comm` loses the step — "comm: file 2
  # is not in sorted order" on stderr — and what is returned afterwards is garbage.
  #
  # MEASURED in a real installation, 2026-09-28: with ALL the 114 rules in the
  # database, the comparison showed 2 missing (`org_voice_calls_admin_write`
  # and `org_voice_calls_select`). The false alarm causes the script to try to
  # recreate both, the database responds "already exists", the next check
  # encounters the same ordering error — and the update STOPS, leaving the
  # maintenance warning standing. The CRM spent 8 hours in 503 with the database
  # intact, and the screen told the owner to look for a rule that was never missing.
  #
  # The cure is to force the comparison locale to `C`, which is byte
  # order: then `sort` produces exactly what `comm` expects, in any environment.
  #
  # ⚠️ `LC_COLLATE=C` is NOT enough, and the difference costs a debugging session:
  # POSIX gives precedence to `LC_ALL` over `LC_COLLATE`, so all it takes is for
  # someone to export `LC_ALL=…UTF-8` — systemd, a `docker exec`, the terminal for
  # those who run the update by hand — for the pin to become an ornament and the defect
  # to return in one piece. MEASURED, with the 114 real rules: `LC_ALL=C` returns 0 under
  # any condition; `LC_COLLATE=C` returns 0 with empty `LC_ALL` and 2 with filled
  # `LC_ALL`. `LC_ALL=C` is only valid for the commands below — it does not reach the messages.
  esperadas="$(awk '
    match($0, /drop policy if exists "?[a-zA-Z0-9_]+"? on public\.[a-zA-Z0-9_]+/) {
      linha = substr($0, RSTART, RLENGTH); acao = "drop"
    }
    match($0, /create policy "?[a-zA-Z0-9_]+"? on public\.[a-zA-Z0-9_]+/) {
      linha = substr($0, RSTART, RLENGTH); acao = "create"
    }
    acao != "" {
      gsub(/.*policy (if exists )?"?/, "", linha); gsub(/"? on public\./, "|", linha)
      estado[linha] = acao; acao = ""
    }
    END { for (k in estado) if (estado[k] == "create") print k }
  ' supabase/baseline.sql | LC_ALL=C sort -u)"

  # ── AND ONLY THOSE WHO HAVE THE database RELATIONSHIP ──────────────────────────────
  #
  # MEASURED in issue #1897: the 8 fee rules live WITHIN the body of
  # public.fn_honorarios_provisionar() (supabase/baseline.sql:36801, first
  # policy in :36896), and this function only executes when an administrator
  # calls fn_modulo_instalar('honorarios', …) — creating the function does not
  # create any table, like the 0480 migration itself / ADR-0002 warns. On a VPS
  # WITHOUT the module, honorarios_contratos and honorarios_parcelas do not exist:
  # the awk above sees `create policy` in the TEXT of the file, the recreation
  # responds `relation does not exist`, the second check reports the SAME 8 and the
  # script exits in 1 with the CRM stopped — it was the entire update of the entire
  # installation without the fees module (the screen showed the 8 and nothing else).
  #
  # The measurement criterion now only covers policies whose RELATION already exists in
  # `public`. It's more generic than searching for `$f$`/`$$` in the text: it covers the next
  # modules of the ADR-0002, whether they come by function body, by migration or by any other
  # way of writing the baseline. And it DOESN'T loosen anything: policy for a table that
  # EXISTS continues to be charged, which is the case for which the warning exists — the rule
  # that disappears from the database with the table standing continues to bring down the update.
  #
  # ⚠️ If the query comes EMPTY (database down, URL changed), it is NOT
  # filtered. Without the list of relations, filtering would drop the entire
  # `esperadas` and the ✓ would come out with "0 declaradas" — the warning would
  # go silent exactly when no one can read the database. The old behavior is
  # worth it, which is noisy: everything is charged and the check stops. Never deaf.
  tabelas="$(pg_container -i postgres:17-alpine psql "$(url_do_schema)" -t -A -c \
    "select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public';" 2>/dev/null | LC_ALL=C sort -u)"

  if [ -n "$tabelas" ]; then
    # `esperadas` contains `regra|tabela`; the filter checks only the table.
    # awk emits rows in the SECOND file's order (`esperadas`, already
    # sorted), and the second `sort` reinforces the SAME existing locale pin
    # (LC_ALL=C): `comm` below reads with `LC_ALL=C` and rejects unsorted input.
    esperadas="$(awk 'NR == FNR { existe[$0] = 1; next }
      { split($0, par, "[|]"); if (existe[par[2]]) print }' \
      <(printf '%s\n' "$tabelas") <(printf '%s\n' "$esperadas") | LC_ALL=C sort -u)"
  fi

  existentes="$(pg_container -i postgres:17-alpine psql "$(url_do_schema)" -t -A -F'|' -c \
    "select p.polname, c.relname from pg_policy p join pg_class c on c.oid=p.polrelid
       join pg_namespace n on n.oid=c.relnamespace where n.nspname='public';" 2>/dev/null | LC_ALL=C sort -u)"

  faltando="$(LC_ALL=C comm -23 <(printf '%s\n' "$esperadas") <(printf '%s\n' "$existentes") || true)"

  if [ -n "$faltando" ]; then
    # ── RECREATE THE MISSING ONES, NEVER REAPPLY THE FILE ─────────────────────
    #
    # ⚠️ This fixes what this script did before: reapply the entire baseline
    # and check again. That was what I had done on the server, and the
    # measurement showed that it DOESN'T CLOSE — reapplying it doesn't
    # converge. The second pass returned `conversations_select` and took away
    # `conversations_agent_insert`; the third changed the set again. Each pass
    # draws lots, because each pass is the same race of DELETE and CREATE 92 times.
    #
    # Recreating all that's missing is a handful of quick commands,
    # with much less surface to brake on. And it runs with the
    # services still STOPPED, which is the only window without dispute.
    #
    # And it is not a second copy of the 92 statements: the command comes from
    # `baseline.sql` ITSELF, cut from it. Nothing here knows what a rule says.
    c_ylw "⚠ Faltaram regras de isolamento. Recriando exatamente as que faltam…"
    faltam_arq="$PROJECT_DIR/.deskcomm-regras-faltando.txt"
    printf '%s\n' "$faltando" > "$faltam_arq"

    # The measurement criterion joins the WHOLE command — a real rule occupies
    # several lines, and cutting just the first one would produce SQL without a
    # predicate and without `;`, which fails, leaving the impression that it tried.
    # And the LAST operation of each rule applies: whoever creates the file and then
    # deletes it on purpose is not recreated. /!\ The missing file enters as the FIRST
    # FILE of awk, and not as `-v`. MEASUREMENT: `awk -v var=valor` processes escape
    # sequences in the value, so a Windows path (C:\Users\...) loses the slashes and awk
    # reads a file that does not exist — returning it empty, SILENT, as if nothing was
    # missing. On a Linux VPS it wouldn't hurt; the test caught on before it became a bet.
    recria="$(awk '
      NR == FNR { sub(/[ \t\r]+$/, "", $0); if ($0 != "") quero[$0] = 1; next }
      /create policy|drop policy if exists/ { buf = ""; coletando = 1 }
      coletando { buf = buf $0 "\n" }
      coletando && /;[ \t]*$/ {
        coletando = 0
        if (match(buf, /drop policy if exists "?[a-zA-Z0-9_]+"? on public\.[a-zA-Z0-9_]+/)) { k = substr(buf, RSTART, RLENGTH); acao = "drop" }
        else if (match(buf, /create policy "?[a-zA-Z0-9_]+"? on public\.[a-zA-Z0-9_]+/)) { k = substr(buf, RSTART, RLENGTH); acao = "create" }
        else next
        gsub(/.*policy (if exists )?"?/, "", k); gsub(/"? on public\./, "|", k)
        estado[k] = acao; if (acao == "create") texto[k] = buf
      }
      END { for (k in quero) if (estado[k] == "create") printf "%s", texto[k] }
    ' "$faltam_arq" supabase/baseline.sql)"

    if [ -n "$recria" ]; then
      printf '%s\n' "$recria" | pg_container -i postgres:17-alpine \
        psql "$(url_do_schema)" >> "$PROJECT_DIR/.deskcomm-banco.log" 2>&1 || true
    fi
    rm -f "$faltam_arq"

    existentes="$(pg_container -i postgres:17-alpine psql "$(url_do_schema)" -t -A -F'|' -c \
      "select p.polname, c.relname from pg_policy p join pg_class c on c.oid=p.polrelid
         join pg_namespace n on n.oid=c.relnamespace where n.nspname='public';" 2>/dev/null | LC_ALL=C sort -u)"
    # Same ordering as the first check, and for the same reason:
    # `LC_ALL=C` is what makes `sort` and `comm` agree. See the block above.
    faltando="$(LC_ALL=C comm -23 <(printf '%s\n' "$esperadas") <(printf '%s\n' "$existentes") || true)"
  fi

  if [ -n "$faltando" ]; then
    c_red "⛔ ISOLATION RULES MISSING — DO NOT use the system until it's fixed."
    c_red "   Without them the database silently DENIES reads: screens show up EMPTY,"
    c_red "   with no error at all, and that's indistinguishable from 'there's no data'."
    printf '%s\n' "$faltando" | sed 's/|/ na tabela /; s/^/   • /' | head -20
    c_ylw "   The database log is in .deskcomm-banco.log — send it to support."
    c_ylw "   The backup does NOT go back on top of this database (restore.sh only on an empty database): ask for help."
    # ⛔ AND THE UPDATE STOPS HERE.
    #
    # Before, it followed: it printed this red block and went to step 5,
    # which uploads the app with the new image. The CRM was back on the air
    # without isolation rules, showing an empty screen to everyone — and the
    # red had already scrolled off the screen. That's how the owner of the
    # facility found out through the pipeline, hours later, and not through the update.
    #
    # `trap` (just above the database step) returns the Supabase parts
    # and leaves the CRM stopped on purpose. A CRM down is a visible
    # problem that someone solves; a CRM in the air without isolation, no.
    REGRAS_FALTANDO="$faltando"
    exit 1
  else
    c_grn "✓ regras de isolamento conferidas ($(printf '%s\n' "$esperadas" | grep -c . ) declaradas, todas no lugar)."
    # ── THE database CALLS HERE, and not at the end of the script ──────────────────────────
    #
    # MEASURED in the actual installation at 2026-09-13: the parts stopped at 03:10:18
    # and the script only finished at 03:13:09. ALMOST THREE MINUTES without Supabase —
    # and not by mistake: by DESIGN. The return only happened at the exit trigger, after
    # downloading the image, recreating the container and waiting for the app's healthcheck.
    #
    # None of this needs Supabase standing still. What was needed was the
    # DDL, and it ended up on the top line — along with the rules check,
    # which is the only reason to wait until now instead of reconnecting first.
    #
    # It stays in the SUCCESS branch on purpose: with a missing rule, the script exits
    # at `exit 1` above, and the return of the parts becomes the responsibility of the
    # exit trigger — which reconnects the database and leaves the CRM stopped, as it should.
    religar_o_supabase
  fi
else
  c_ylw "⚠ supabase/baseline.sql not found — skipped the database part."
fi
# Retrying doesn't cure these: the migration DID NOT arrive, and moving on from here
# would replace the app with a half-completed database with status 0 — cron's "deu
# certo". AFTER checking the isolation rules, never before: she recreates the
# missing ones and, if she can't, keeps the CRM stopped. Leaving before her would leave the
# trap upload the app without rules — empty screen for everyone.
[ -z "$BANCO_RESTANTE" ] || die "The database did NOT finish clean and repeating won't cure the errors above: the migration did NOT arrive. The update STOPS here."
[ -n "${DESKCOMM_AGENT_REPORT:-}" ] && eval "${DESKCOMM_AGENT_REPORT_CMD}" database

# ── 4.5 Access emails, for those who were already installed ────────────────────
# Only WITH the token in the environment, and therefore two things:
#
#  - this is how an OLD clone receives emails with their brand. THE
#    `install.sh` never called this step (it didn't
#    exist), and no update touches auth config on its own;
#  - without the token, the script would print the manual step — useful ONCE, in
#    installation, and noise in every update from then on.
#    Update that grumbles every time teaches you to ignore her output.
#
# And without the token, ONCE in a lifetime: whoever installed it before the
# interview asked for the token has the project's Website URL at
# `localhost:3000` — the "esqueci minha senha" link leads to a machine that
# doesn't exist outside of the developer's laptop. This park is not reached by
# anything: his `install.sh` didn't ask for the token, and the block above only runs
# with tokens. Without this line, the REALLY broken population today never finds out.
#
# Once, and never again — the disk marker guarantees that, which is what separates a
# note from a monthly grumble. And the text CHECKS, it doesn't accuse: whoever has
# already configured it by hand is right, and reading "seus e-mails estão quebrados" in an
# update that went well would be a false alarm in the face of someone who did everything right.
AVISO_SITE_URL=""
MARCA_AVISO_SITE_URL="$PROJECT_DIR/.deskcomm-site-url-avisado"
if [ -n "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  bash "$KIT_DIR/brand-emails.sh" --projeto "$PROJECT_DIR" || true
  : > "$MARCA_AVISO_SITE_URL" 2>/dev/null || true   # the automatic step rotated
elif [ ! -e "$MARCA_AVISO_SITE_URL" ]; then
  AVISO_SITE_URL=1
fi

# ── 5. New app ─────────────────────────────── ───────────────────────────────
step "Downloading the app's new version and restarting"
# TAG image published (not "latest" released): guarantees that the code
# (checkout above) and the container image are always the same version. Written
# in the .env, not just exported: compose reads the image from there, and a `up
# -d` run by hand would later return to the install's ":latest" — undoing the update.
#
# The THREE images are recorded together, in the same version. The worker and
# scheduler now have a published image because, before, they were `build:`-only
# in compose: `dc pull` SKIPED them ("Skipped - No image to be pulled") and the
# `dc up -d` below recreated the container over the old image, without `--build`.
# Result: the worker — which is the AI agent runtime — was frozen in the code on
# the day of installation and went through all updates. This is the line that
# fixes this for the already installed park, without anyone needing to edit the file.
#
# `gravar_imagens` also resolves pull_policy due to the mutability of the tag: as
# here the target is always a version tag (immutable), `missing` comes out.
# Furthermore, this undoes the "missing" that a previous rollback left behind —
# before it stayed in the .env forever, and the owner's manual `up -d` never pulled
# anything again. Read BEFORE `gravar_imagens` corrects — otherwise the information
# disappears. This is the state that the PREVIOUS execution left, and the owner never
# knew: the old `update.sh` only records `APP_IMAGE`, and the worker follows a mobile channel.
PIN_FALTANDO_ANTES="$(pin_incompleto .env)"

# The snapshot that makes rollback possible (#1955, criteria 4): the EIGHT
# `.env` version pins BEFORE recording the new ones. It is the last window in
# which the previous version is still written — after `gravar_imagens` + the
# `export` just below, EVERY subsequent `up -d` (including the return one and
# the exit trigger) already points to the new version. This is why the issue
# installation ended with services on `Created`: "volta" used images that didn't exist.
armar_rollback_de_versao .env

VERSAO_ALVO="${TARGET_TAG#v}"
export APP_IMAGE="${IMG_APP}:${VERSAO_ALVO}"
export WORKER_IMAGE="${IMG_WORKER}:${VERSAO_ALVO}"
export SCHEDULER_IMAGE="${IMG_SCHEDULER}:${VERSAO_ALVO}"
export VOICE_AGENT_IMAGE="${IMG_VOICE_AGENT}:${VERSAO_ALVO}"
# `gravar_imagens` also creates, just in the gap, the VAPID pair of
# warnings with the app closed (`completar_par_vapid`), and never changes
# a pair that already exists. It lives inside, and not on a line here,
# because that's what update.sh OLD calls after rereading the kit: this way
# the pair arrives in the first update, before the pull and the `up -d` below.
gravar_imagens .env "$VERSAO_ALVO"

# The secrets of voice calling (spec 18), for those who installed it before
# it existed. GAP only — key present, even empty, is the decision of the
# operator. This does NOT turn on the feature: without `voz` in
# COMPOSE_PROFILES the service is not even created. What this buys is the day
# when the owner WANTS to call not to start by inventing two secrets in an
# editor within the VPS, which is the manual step that packaging doctrine prohibits.
VOZ_CRIADA="$(completar_segredos_da_voz .env)" || VOZ_CRIADA=""
[ -n "$VOZ_CRIADA" ] && c_ylw "  (preparei as credenciais da chamada de voz no .env — ela segue DESLIGADA)"

# `dc pull` fails if any of the three images do not yet exist in the
# registry (four with the profile `telefonia`, which turns on the
# voice-agent) — which happens in an installation updating to the first
# version published after this change, or if a publish run broke. Worker,
# scheduler and voice have `build:` alongside `image:`, and Compose
# builds them on its own on ANY pull failure (measured — not just the
# architectural one): worse than pulling, better than not updating. The
# `app` is left WITHOUT `build:` on purpose (#1060): if its image didn't
# come, the `up -d` just below FAILS and the `build_local_permitido` gate
# decides — build here or refuse, depending on whether the registry responds or not.
if ! dc pull; then
  # The message distinguishes the two cases because the CAUSE is different, and a
  # reassuring phrase about the wrong case is the worst possible outcome. If the
  # app came, whatever is missing in worker, scheduler or voice, Compose builds it
  # alone in `up -d` (measured: any pull failure, not just the architectural one).
  # If the app version did NOT come, it does not have `build:` in the production
  # compose on purpose: `up -d` fails and the `build_local_permitido` gate decides —
  # with the registry responding it builds the version here; without a response from
  # the registry he REFUSES, on purpose (guard #1955). "Construído aqui" without
  # this caveat would promise precisely what the gate denies in the worst case. The
  # two diagnostics also count different things: "o app veio e falta outra peça" × "o
  # app não veio", which points to the unpublished version (or the private package).
  if dc pull app >/dev/null 2>&1; then
    c_ylw "⚠ I couldn't pull all the images for version ${VERSAO_ALVO}."
    c_ylw "  The app's came; whatever is missing is built here (slower, same result)."
  else
    c_ylw "⚠ I couldn't pull the APP image for version ${VERSAO_ALVO}."
    c_ylw "  Common causes: the version is still publishing, or the package is private on GHCR."
    c_ylw "  Vou tentar subir mesmo assim — se o up -d falhar, quem decide o passo"
    c_ylw "  next is the recovery: with the registry responding it builds this"
    c_ylw "  version's images here (15 to 25 min); without a response from the registry it"
    c_ylw "  refuses, on purpose, so as not to waste this VPS's memory."
    c_ylw "  If it doesn't start, run again in a few minutes."
  fi
fi
# The external proxy network is declared as EXTERNAL in compose: if it
# disappeared (a `docker network prune`, or the `down -v` that the kit itself
# teaches as a restart path), the `up -d` below dies in "network X declared as
# external, but could not be found" — and this script runs alone at agent.sh,
# so no one is reading the screen to decipher this. Same function as install.sh.
garantir_rede_do_proxy
# Before any `up -d`: the NEW Caddy configuration (Caddyfile of this
# version + operator's caddy-sites/ + image already pulled) goes through the
# check. Refused, neither the park's `up -d` nor the recreation below touches
# the proxy that is on air (#2724; see conferir_config_do_proxy in _common.sh).
PROXY_RECUSA=""
case "${REVERSE_PROXY:-caddy}" in
traefik|npm|cloudflared) ;;
*) conferir_config_do_proxy || true ;;
esac
# `up -d` fails due to a missing image on the disk and, with it, the entire update:
# on a VPS with a different architecture than the images published, `pull` above
# brings nothing. Worker, scheduler and voice have `build:` alongside `image:` and
# Compose builds them on its own on ANY pull failure (measured — non-existent tag,
# registration out via DNS, "no matching manifest"); `app` DOESN'T have it, on
# purpose (#1060) — it's the lack of his image that makes `up -d` fail and hand the
# decision over to this guard, the only one who judges when the record doesn't
# respond. Without it, the script ended as if it had worked and the owner was left
# with the old version without knowing; via the "Atualizar" button on the website,
# worse: the agent runs alone in cron and there is no one reading the screen to suspect it.
#
# The trigger is the EXIT CODE, never the error text — VPS architecture,
# tag still publishing, private package in the registry and registry down
# fall on the same path, without depending on matching in English a
# sentence that Docker changes. The cost is the worst case: a `up -d` that
# fails for another reason spends the build before giving up. It's the price
# of not guessing. ⛔ THE WARNING GOES DOWN HERE, and not on the exit trigger.
#
# MEASURED in the actual update to v1.17.21: the trigger runs after four more
# steps — download image, recreate, check health, check automations. And the
# warning routing has priority 500, ABOVE the app rule. Result: the CRM came
# back online and whoever opened it continued to see "estamos atualizando" for
# minutes, with the system already working. A warning that lies is worse than
# no warning at all: the person leaves thinking that the system is out of order.
#
# `restaurar_servicos` keeps calling the same `manutencao_desce` — he and
# `docker rm -f ... || true`, idempotent on purpose, and there he covers the path
# of ERROR, where this point here is never reached.
manutencao_desce
CONSTRUIU_AQUI=""
if ! subir_o_parque; then
  # ── THE LOCAL BUILD GATE (#1955, criterion 2) ─────────────────────────
  # The trigger continues to be the EXIT CODE of `up -d` (never the error
  # text — architecture, publishing tag, private package and outside
  # registration fall into the same path), but the CONSTRUCTION is no longer
  # what happens ALONE when the REGISTRATION is the one that failed: it is what
  # transformed a DNS blackout into OOM in `next-build` and the installation in 502.
  #
  # Those who have a record responding continue to recover on their own —
  # it is the architectural recovery of #1060/#1143 and it cannot disappear.
  # Anyone who wants to build on purpose orders with DESKCOMM_BUILD_LOCAL=1.
  if ! build_local_permitido "$VERSAO_ALVO"; then
    c_red "✖ The update didn't finish: the image registry isn't responding, and local building is OFF by default."
    c_ylw "  Without a response from the registry (DNS/network), building locally would waste this VPS's"
    c_ylw "  memory and leave the services stopped — that's exactly the defect in #1955."
    c_ylw "  The previous version comes back on its own at the end of this output; the diagnosis is at:"
    c_ylw "    .deskcomm-update-diagnostico.log"
    c_ylw "  To build the images here ON PURPOSE (slower, requires memory):"
    c_ylw "    DESKCOMM_BUILD_LOCAL=1 bash hostgator-setup-kit/update.sh --to $TARGET_TAG --force"
    exit 1
  fi
  if construir_aqui_e_subir "$VERSAO_ALVO"; then
    CONSTRUIU_AQUI=1
  else
    c_red "✖ The update didn't finish: neither this version's ready-made images nor building here worked."
    c_ylw "  The previous version comes back on its own at the end of this output. The error is just above;"
    c_ylw "  to reproduce only the build: docker compose $(dc_files) -f ${COMPOSE_BUILD} build"
    exit 1
  fi
fi

# The Caddyfile enters the container by bind mount of A FILE, and bind
# mount of file is stuck to the inode. `git pull` does not edit the
# file: it writes another one and renames it, generating a new inode —
# the container continues reading the old one, forever. Measured on this
# VPS: host inode 3283869, container 3271833, with the old content inside.
#
# Without this force-recreate, EVERY proxy change sent in an
# update (including edge security fixes) disappears silently: the
# update says "concluída" and the old configuration remains valid.
#
# With an external proxy there is no Caddy to recreate — and the inactive
# override profile is not enough: naming the service explicitly (`up -d ...
# caddy`) ACTIVATES its profile in Compose and uploads the container anyway,
# going head to head with Traefik on the 80/443 ports. The result was a "⚠ não
# consegui recriar o proxy" in EVERY update for anyone using an external proxy:
# a false alarm, at a time when the owner needs to trust what they are reading.
case "${REVERSE_PROXY:-caddy}" in
traefik|npm|cloudflared)
  c_grn "✓ external proxy (${REVERSE_PROXY}): Caddy isn't used here — nothing to reload"
  ;;
*)
  recriar_o_proxy || true
  ;;
esac

# ── 6. O app voltou no ar? ───────────────────────────────────────────────────
step "Conferindo se o app voltou no ar"
ok=""
wait_app_healthy 20 3 >/dev/null && ok=1
if [ -n "$ok" ]; then
  # ── WHAT ABOUT OTHER SERVICES? (#1955, criterion 6) ─────────────────────────
  # A responding app does not prove the entire stack is running: worker,
  # scheduler and proxy start in the SAME `up -d` and may remain in
  # `Created`/`Exited` because of the same missing image. The issue promises
  # "saiem saudáveis OU o rollback roda" — rollback only runs if someone DETECTS
  # the unavailable service. An empty list (`ps` did not respond) stops nothing:
  # restore the previous version only when a service is positively known to be down.
  FORA_DO_AR="$(servicos_fora_do_ar || true)"
  if [ -n "$FORA_DO_AR" ]; then c_red "✖ The app responded, but these services did NOT start: $FORA_DO_AR"; c_ylw "  Rolling back to the previous version automatically — the outcome is at the end of this output."; exit 1; fi
  # From here on down the upgrade is OVER: it's the only point where all the
  # pieces have proven to be standing, and so this is where the rollback is disarmed.
  UPDATE_STATUS="concluído"
  desarmar_rollback_de_versao
  # The marker that the architecture guard reads (#1778). Old installations
  # would only be recognized by the container — which a `down` without `-v`
  # erases. Recording here, with the healthy app, closes this case as of this
  # update. Failing to write does not undo anything: the guard continues to drop
  # on the container signal for architectures that do not yet have published images.
  marcar_instalacao_feita "$TARGET_TAG" || true
  if [ -n "$BANCO_INCOMPLETO" ]; then
    c_ylw "⚠ App live and healthy, but the database did NOT finish clean — what to do is at the end of this output."
  else
    c_grn "✓ Update complete — app live and healthy."
    # Said HERE, in the end, because this is what is left on the website
    # screen: agent.sh sends the output tail, and the local build filled the
    # top lines with its own construction. Without this sentence the owner reads
    # "concluída" and has no idea that his VPS spent 20 minutes building images.
    if [ -n "$CONSTRUIU_AQUI" ]; then
      c_ylw "  (this version's three images were built here on this VPS: the"
      c_ylw "   ready-made ones don't work for its architecture. Every update here"
      c_ylw "   follows the same path — it's slower and needs nothing manual.)"
    fi
  fi
  # Said at the end, not at the beginning, because this is where the owner reads it. If
  # the previous run left the pin half done, he never knew—the screen said "concluída"
  # and the worker followed a moving channel. Now he knows it existed and that it is over.
  if [ -n "$PIN_FALTANDO_ANTES" ]; then
    c_ylw "  (as a bonus: the version of $PIN_FALTANDO_ANTES was loose and has now been pinned)"
  fi
  # Said here for the same reason as the pin: the owner reads it at the end.
  if [ -n "$AVISO_SITE_URL" ]; then
    # O texto depende da topologia (single-server não tem o que conferir):
    # ver aviso_do_site_url, em _common.sh.
    aviso_do_site_url "${NEXT_PUBLIC_APP_URL:-https://SEU_DOMINIO}"
    : > "$MARCA_AVISO_SITE_URL" 2>/dev/null || true
  fi
else
  c_ylw "⚠ I updated, but the app didn't respond 'ok'. See the logs:"
  c_ylw "  docker compose $(dc_files) logs --tail=50 app"
  # Exit code != 0: this is what agent.sh uses to know that it needs to go back
  # to the previous image (saved by it BEFORE the pull). Without this, there
  # is no safety net — the new, broken app would stay up without anyone knowing.
  exit 1
fi

# ── 7. Automations (event drain cron; the one on the screen has already gone up in the 0 block) ──
step "Checking the automations"
ensure_encryption_key .env
setup_event_log_drain_cron

# ── End: the database that didn't finish clean is the LAST thing on the screen ─────────────
# In v1.27.3 of a real VPS, the warning for step 4 was buried
# by hundreds of docker pull lines, and the last lines on the
# screen were ✓ green. It is here, after all, that the owner reads.
if [ -n "$BANCO_INCOMPLETO" ]; then
  step "Warning: the database did NOT finish clean in this update"
  c_ylw "  The full warnings are in the \"Updating the database\" step, above."
  orientar_banco_incompleto
fi
