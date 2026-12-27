# After opening the PR

## What may look like an error but is not

- **Workflows paused "waiting for approval"** — GitHub policy for the first PR from someone who has never
  contributed. A maintainer approves them; from the second PR onward, they run automatically. If it
  takes more than one business day, comment on the PR.
- **An automatic welcome comment** arrives within minutes and evaluates nothing — it is just to let you
  know the PR was seen and what to expect.
- **Never close your own PR** because you think you made noise or opened it in the wrong place. A fork PR here is
  exactly how contributions are made here.

## Check the actual CI status (instead of guessing)

```bash
SHA=$(git rev-parse HEAD)
gh api "repos/melgarafael/DeskcommCRM/actions/runs?head_sha=$SHA" \
  --jq '.workflow_runs[] | "\(.name): \(.status) / \(.conclusion // "-")"'
gh pr checks <número>          # o resumo por check
```

Note: `conclusion` is **empty** (not `null`) until the run finishes — check `status`.

## If a check fails

1. Open the log for the failing **step**, not the summary. The failing file name is the only data
   that allows reconciliation.
2. Is it yours? Reproduce it in isolation locally: `pnpm test:unit <arquivo> > /tmp/s.log 2>&1; echo exit=$?` and
   read the footer (`Test Files … Tests …`).
3. Is it not yours? `Test timed out` across dozens of files means saturation; `address already in use` /
   `failed to start containers` means runner trouble. Explain this in the PR with the log excerpt; do not "fix"
   something that is not broken.
4. Pull the branch first (`git pull --no-rebase`): with "Allow edits by maintainers" enabled, triage
   may have pushed a fix or merged `main` into it. Then push your fix to the same branch — the PR
   updates automatically. Do not open another PR, and never use `--force`: it would erase changes
   pushed from this side.

## What happens on our side

A triage measures the **merge preview** (your branch merged with the current `main`), runs checks
CI does not cover (migration triple, RLS on new tables, `console.log`, branding in the diff,
release fragment, fresh kit installation), reproduces the defect on the current `main` SHA, writes
any missing test, resolves conflicts while preserving your commits, and responds with a verdict
that states what it **did not** measure. The maintainer handles merging and cutting a release; the
version reaches users only when the tag is published — merging to `main` is not delivery.

Where our fixes go: if the PR allows maintainer edits, fixes and merges from `main` may go on
**your** branch — always as a new commit or merge from `main`, never `--force` or rebase, and with
prior notice in the PR. We use one of our branches when the PR does not allow edits or when the
work needs a different scope: move part to another PR, reimplement it, or extract it.

Credit: your commits remain under your name. When your work needs to be brought over another way —
part of it moved to another PR, reimplemented, or rebuilt because the PR included something that
cannot be merged — the commit carrying your work lists **you as the author** (`--author`, with the
name and email you use for your own commits), including when it combines your work with one of our
fixes.

If only part of the PR is merged, it stays open while the remaining work has a destination
documented in the PR (a pending decision, follow-up, your response, or a decision to turn it into
an extension). If the rest is discarded, the PR is closed with a note explaining what was merged,
linking to it and explaining why the rest was not.
