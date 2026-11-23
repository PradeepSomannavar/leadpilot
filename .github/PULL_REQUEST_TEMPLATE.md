<!--
  If you're opening this from a FORK, you're in the right place.
  Three people have closed PRs here saying "wrong repository, sorry for the
  noise," but none of them were wrong. A PR from a fork into this repository
  is exactly how you contribute. Leave yours open; we'll respond.
-->

# What this PR does

<!-- 1-3 sentences from the perspective of someone who USES the system. If it resolves an issue: Closes #123 -->

<!-- Where the change belongs (optional for contributors): core, extension, both, or
     infrastructure/documentation. Tell us why if you already know. We'll complete
     that assessment with you during triage; you don't need to use an SDK that hasn't shipped.
     Criteria: triagem/TRIAGEM.md, pass 2-bis. -->

---

### 📌 Contributing from a fork? You're in the right place.

**One thing may look like an error on your part, but isn't** — and it's no reason to close the PR:

- **Workflows paused** pending approval: GitHub requires approval for a first-time contributor's first PR. A maintainer will approve the run.

<details>
<summary><b>These four things are OUR responsibility, so don't worry about them</b></summary>

| | |
|---|---|
| **Fragment in `.changes/`** | This is the notice displayed to VPS operators. If it's missing, **we'll write it** and credit you. It's not a requirement. |
| **Migration numbering** | If it collides with an open PR you couldn't see, **we'll renumber it**. |
| **Conflict with `main`** | We'll resolve it without changing your commits. With "Allow edits by maintainers" enabled, the merge from `main` may be pushed to your branch. We'll let you know in the PR, and you only need to run `git pull --no-rebase` before your next push. You don't need to redo anything. |
| **UI evidence (`test:e2e`)** | This requires Docker, a seeded database, and local WAHA. The maintainer handles it: requiring evidence without giving you the tools to produce it would be a barrier, not rigor. |

</details>

---

## Checklist (Definition of Done)

<!-- Contributing from outside the project? Check what you could complete; we'll handle the rest. Nothing here blocks an external PR. -->

- [ ] `pnpm cercas` passes (~30 s — the structural checks that most often fail PRs)
- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes
- [ ] Relevant tests exist and pass (`pnpm test:unit`)
- [ ] RLS is tested if a tenant-aware table is touched
- [ ] An audit log entry is emitted for any relevant mutation
- [ ] Zod validates all new external input
- [ ] No stray `console.log`
- [ ] Schema changes include a versioned migration, an appendix to `baseline.sql`, and a `-- manifest:` line in the `.sql` header
- [ ] Documentation is updated if the contract changed (PRD/spec)

Full conventions in [`CLAUDE.md`](../CLAUDE.md) · workflow in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

<sub>Does your work show up on your GitHub profile? If you committed from a server, your commits may be attributed to `root`, which GitHub doesn't associate with your account. `git config --global user.email "<e-mail da sua conta>"` fixes this for future commits. If you ask, we can associate your old commits with your account using `.mailmap` without rewriting anything.</sub>
