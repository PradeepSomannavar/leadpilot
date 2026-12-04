#!/usr/bin/env bash
# validate-features.sh — immutability of plan/features.json (enforcement, not
# prose). The loop can only change the "passes" and "verification" fields of
# each feature — and even that via `node loop/update-feature.ts`, never the
# editor. Adding/removing/redefining features is a human act: DESKCOMM_GOV_PLAN_EDIT=1.
set -euo pipefail

# Explicitly declared human session/feature lane
[ "${DESKCOMM_GOV_PLAN_EDIT:-0}" = "1" ] && exit 0

# features.json is not in the commit → nothing to validate.
#
# The pathspec is NOT cosmetic. Without it, `git diff --cached --name-only` emits the
# entire index; `grep -q` matches and CLOSES THE PIPE early: git receives
# SIGPIPE, `pipefail` propagates 141, and `|| exit 0` hides it. Measured on 18/09/2026:
# merging 4663 staged files made the hook exit 0 without validating ANYTHING,
# silently (exit 141 with pipefail; PIPESTATUS=(141 0) without it). With the pathspec,
# git prints only one filename and the probe remains accurate in the same state.
git diff --cached --name-only -- plan/features.json | grep -qx 'plan/features.json' || exit 0

# ── What arrives on the OTHER SIDE of an already accepted merge is not an edit of this branch ──
#
# In a merge, HEAD is the tip of MY branch and the other side is MERGE_HEAD,
# which the three comparisons below ignore. So `old` = the old version of
# the branch and `new` = the version that main brought: the difference was
# read as the author's edit. Measured: `git merge --no-commit --no-ff
# 1cd048310` (real commit from main that only touches plan/features.json) → `git
# commit` rejected, IDENTICAL index blob to that of MERGE_HEAD, zero authorship
# by me. Same class as the migration guard; brother of case 4/5 of issue #1161.
#
# It comes BEFORE the next line creation test on purpose: main
# creating the file after the branch point triggers the other
# false path — measured with the real commit that created it.
#
# The three conditions go together, and this is what prevents the merge from
# becoming an editing laundry: (a) being in a merge, (b) the other side is already
# reachable by `origin/main` — accepted work, not a colleague's branch —, (c) the
# index blob is IDENTICAL to the one on the other side, that is, zero authorship of mine
# on the file. Any failure → falls into the usual check. Without the `origin/main` ref,
# merge octopus or unreadable blob, the condition is false and the guard remains closed.
#
# ── WHERE the other side comes from on the CLEAN path (#374) ──────────────────────────
# Git calls `pre-merge-commit` BEFORE recording `MERGE_HEAD` (measured by
# the M3-PREMISSA probe), so at that moment the reference does not yet
# exist and this guard would fall into the usual check — punishing the
# entire merge as if main had written the plan. The same git delivers the
# other end, AT THAT instant, in `GITHEAD_<sha>=<ref>`; it is the SAME
# source that the invariant guard (so `freeze-invariants.sh`) started to
# use in #374, with the same rule: just one ref = one merge, two or more
# (octopus) = no conclusive signal, `outro_lado` is empty and nothing is cleared.
outro_lado=$(git rev-parse -q --verify MERGE_HEAD 2>/dev/null || true)
if [ -z "$outro_lado" ]; then
  githeads=$(env | sed -n 's/^\(GITHEAD_[0-9a-fA-F]\{40,\}\)=.*/\1/p' || true)
  n_githeads=$(printf '%s' "$githeads" | grep -c . || true)
  if [ "$n_githeads" = "1" ]; then
    outro_lado=$(git rev-parse -q --verify "${githeads#GITHEAD_}" 2>/dev/null || true)
  fi
fi

# ── (d) and (e): the signal is FORGEABLE, so the result must be stuck ────────
# `GITHEAD_*` is an environment variable: whoever runs the commit writes it. And
# `.git/MERGE_HEAD` is also written by hand. With just (a)-(c), a COMMON commit with
# `GITHEAD_<um ancestral da main>=x` returned the plan to the version of that
# ancestor and deleted features with exit 0 (measured, in both routes). The two
# missing conditions are the 6 and 3 of the then invariant guard: (d) the index is
# what main has NOW (`origin/main`), not any ancestor; (e) this branch never touched
# the file (`HEAD` == merge-base). With both, the only content that the signal releases
# is that of the tip of the main on a branch that did not change the plan — which is
# the legitimate merge. The sentinel of (e) is the SAME on both sides: "ausente nos dois"
# (main created the file after the branch point) is the legitimate case, not a mismatch.
if [ -n "$outro_lado" ] \
  && git merge-base --is-ancestor "$outro_lado" origin/main 2>/dev/null \
  && [ "$(git rev-parse -q --verify ':plan/features.json' 2>/dev/null || echo ausente-no-indice)" \
     = "$(git rev-parse -q --verify "${outro_lado}:plan/features.json" 2>/dev/null || echo ausente-no-outro-lado)" ] \
  && [ "$(git rev-parse -q --verify ':plan/features.json' 2>/dev/null || echo ausente-no-indice)" \
     = "$(git rev-parse -q --verify 'origin/main:plan/features.json' 2>/dev/null || echo ausente-na-ponta)" ] \
  && base_vf=$(git merge-base HEAD "$outro_lado" 2>/dev/null) \
  && [ "$(git rev-parse -q --verify 'HEAD:plan/features.json' 2>/dev/null || echo ausente)" \
     = "$(git rev-parse -q --verify "${base_vf}:plan/features.json" 2>/dev/null || echo ausente)" ]; then
  exit 0
fi

command -v jq >/dev/null 2>&1 || {
  echo "pre-commit: jq é obrigatório para validar plan/features.json (brew install jq)." >&2
  exit 1
}

# File creation (does not exist in HEAD) only in human session
if ! git cat-file -e HEAD:plan/features.json 2>/dev/null; then
  echo "pre-commit BLOQUEADO: criação de plan/features.json exige DESKCOMM_GOV_PLAN_EDIT=1 (sessão humana)." >&2
  exit 1
fi

old=$(git show HEAD:plan/features.json)
new=$(git show :plan/features.json)

# 1) Nothing outside of .features can change
if [ "$(jq -S 'del(.features)' <<<"$old")" != "$(jq -S 'del(.features)' <<<"$new")" ]; then
  echo "pre-commit BLOQUEADO: campos de topo de plan/features.json mudaram." >&2
  echo "O loop só escreve 'passes' e 'verification' (via node loop/update-feature.ts)." >&2
  echo "Mudar o plano é ato humano: DESKCOMM_GOV_PLAN_EDIT=1." >&2
  exit 1
fi

# 2) Ignoring passes/verification, the feature set must be IDENTICAL
#    (grabs editing of acceptance/depends_on/title/priority AND addition/removal of feature)
strip='[.features[] | del(.passes, .verification)] | sort_by(.id)'
if [ "$(jq -S "$strip" <<<"$old")" != "$(jq -S "$strip" <<<"$new")" ]; then
  echo "pre-commit BLOQUEADO: plan/features.json só pode mudar nos campos 'passes' e 'verification'." >&2
  echo "Editar acceptance/depends_on/title/priority ou adicionar/remover features é ato humano." >&2
  echo "Se a feature está mal-escrita, abra item na inbox (loop/INBOX.md) — não reescreva o teste." >&2
  echo "Sessão humana/lane de features: re-execute o commit com DESKCOMM_GOV_PLAN_EDIT=1." >&2
  exit 1
fi

exit 0
