#!/usr/bin/env bash
# Exit hook for persistent runners
# (ACTIONS_RUNNER_HOOK_JOB_COMPLETED). Runs after every job, including canceled or cut by clock, when the
# script trap may not have run. In a persistent runner, what is left remains
# on disk and RAM for the next job.
#
# Only the containers for THIS job: the database scripts label them with
# `deskcomm.worktree=<checkout>`, and the checkout is from this runner (one job
# at a time per runner). The run/job label would not work: the two legs of a
# matrix have the same GITHUB_RUN_ID and the same GITHUB_JOB and run at the same
# time on both runners — the first to finish would delete the Postgres of the other.
set -u
if [ -n "${GITHUB_WORKSPACE:-}" ]; then
  for c in $(docker ps -aq --filter "label=deskcomm.worktree=${GITHUB_WORKSPACE}" 2>/dev/null); do
    docker rm -f -v "$c" >/dev/null 2>&1 || true
  done
fi
# Safety net for the one that escaped: container STOPPED for more than 6 h and
# volume without container. Neither of them reaches what the other runner is using.
docker container prune -f --filter "until=6h" >/dev/null 2>&1 || true
docker volume prune -f >/dev/null 2>&1 || true
rm -rf "${RUNNER_TEMP:-/nonexistent}"/* 2>/dev/null || true
exit 0
