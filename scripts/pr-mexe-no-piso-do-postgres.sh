#!/usr/bin/env bash
# Reads paths (one per line) in the input and answers `sim` if
# ANY of them can change the behavior of the database in the
# PISO major (pg15); `nao` when none reach. Empty input answers
# `sim`: not knowing what changed can never become "não precisa".
#
# Used by ci.yml in pull_request, to choose the matrix of
# `invariants-majors`. The CIMA major (pg17) ALWAYS runs, throughout PR
# and `main`; It is what fails the RLS invariant, governance and database
# × TypeScript vocabulary, which do not depend on the version of Postgres.
#
# The floor exists for another reason (issue #454): to prove that the
# `baseline.sql` that the self-hoster applies rises to the LEAST major that we
# claim to support. This only changes when the schema, the script that applies it
# or the kit that installs it changes — and not when the product code changes.
# Measured in 18/09/2026: 55 of the recent 199 PRs (28%) touch these surfaces, and
# the other 72% paid a second pass of ~8 min with no chance of failing due to major.
#
# Here the list is of those who ACHIEVE (and not those who don't, as in
# sister scripts), because the floor surface is small and nameable:
# schema, the scripts that apply it, the kit and the invariants themselves.
# At `main` the question isn't even asked — there the two majors always rotate.
set -euo pipefail

algum=nao
while IFS= read -r caminho || [ -n "$caminho" ]; do
  [ -z "$caminho" ] && continue
  algum=sim
  case "$caminho" in
    # The schema, in any form: baseline, migrations, MANIFEST, config.
    supabase/*) echo sim; exit 0 ;;
    # Who applies the schema and who measures the result.
    scripts/test-db.sh | scripts/test-update-com-dados.sh) echo sim; exit 0 ;;
    tests/invariants/*) echo sim; exit 0 ;;
    # The self-hoster kit applies the baseline in install and update.
    hostgator-setup-kit/*) echo sim; exit 0 ;;
    # The workflow itself decides this.
    .github/workflows/ci.yml) echo sim; exit 0 ;;
    # And the script for this rule.
    scripts/pr-mexe-no-piso-do-postgres.sh) echo sim; exit 0 ;;
  esac
done

# No lines read: I don't know what changed, so it runs both.
if [ "$algum" = nao ]; then echo sim; else echo nao; fi
