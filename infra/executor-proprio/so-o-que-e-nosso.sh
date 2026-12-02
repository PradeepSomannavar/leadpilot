#!/usr/bin/env bash
# Input guard of the executor itself: runs BEFORE every job, and the job that it
# refuses does not execute any step (exit != 0 → "the job will not run and will
# be marked as failed", docs from GitHub about ACTIONS_RUNNER_HOOK_JOB_STARTED).
#
# Why does the guard live HERE and not in the `runs-on` of the
# workflows: the repository is public, and in a fork `pull_request` the
# GitHub runs the FORK BRANCH workflow. Whoever opens the PR can rewrite
# `runs-on:` to target this machine — the expression of our YAML only
# decides for those who don't edit it. This file is written to the runner
# image, out of reach of any PR, and is read by the runner process before checkout.
#
# Only accepts what already requires permission to write to the repository, and never from a bot:
#   - push, workflow_dispatch, schedule, merge_group;
#   - pull_request whose branch lives in THIS repository (not in a fork).
# Refuse everything else — including pull_request_target and any new event
# that GitHub creates. If in doubt (illegible payload, missing field), refuse.
set -uo pipefail

REPO_ESPERADO="${DESKCOMM_REPO_ESPERADO:-melgarafael/DeskcommCRM}"

recusa() {
  echo "::error::executor próprio recusou este job: $1. Ele só roda trabalho de branch deste repositório; PR de fork roda nas máquinas do GitHub." >&2
  exit 1
}

[ "${GITHUB_REPOSITORY:-}" = "$REPO_ESPERADO" ] \
  || recusa "repositório '${GITHUB_REPOSITORY:-<vazio>}' não é ${REPO_ESPERADO}"

# Bot never: dependabot opens PR with branch FROM THIS repository,
# then it would pass the origin rule below and run dependency
# update with the host's Docker. The workflow routing already sends
# it to GitHub; This applies to those who do not follow the routing.
case "${GITHUB_ACTOR:-}" in
  *"[bot]") recusa "ator '${GITHUB_ACTOR}' é bot (bots rodam nas máquinas do GitHub)" ;;
esac

case "${GITHUB_EVENT_NAME:-}" in
  push | workflow_dispatch | schedule | merge_group)
    echo "executor próprio: evento ${GITHUB_EVENT_NAME} aceito"
    exit 0
    ;;
  pull_request)
    [ -r "${GITHUB_EVENT_PATH:-}" ] || recusa "payload do evento ilegível"
    origem=$(jq -r '.pull_request.head.repo.full_name // ""' "$GITHUB_EVENT_PATH" 2>/dev/null) \
      || recusa "payload do evento não é JSON"
    [ "$origem" = "$REPO_ESPERADO" ] || recusa "a branch do PR mora em '${origem:-<desconhecido>}'"
    echo "executor próprio: PR de branch deste repositório aceito"
    exit 0
    ;;
  *)
    recusa "evento '${GITHUB_EVENT_NAME:-<vazio>}' fora da lista"
    ;;
esac
