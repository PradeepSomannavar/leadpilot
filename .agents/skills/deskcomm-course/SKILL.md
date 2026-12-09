---
name: deskcomm-course
description: 'Update the visual course.'
metadata:
  fonte-de-verdade: course/publicacao.json
  procedimento: docs/runbooks/atualizar-curso.md
---

# Keep the course up to date

Invoke with `/deskcomm-course` in Claude Code or `$deskcomm-course` in Codex, followed by the request.

This skill provides AI-assisted automation: read the changes, update the material, and run the
existing capture tools. The planner only performs deterministic triage. Do not start a daemon,
paid schedule, or another AI CLI to replace the work in this session.

Locate the **melgarafael/DeskcommCRM** clone and read `CLAUDE.md` and
[`docs/runbooks/atualizar-curso.md`](../../../docs/runbooks/atualizar-curso.md) in the clone before
operating the capture workstation. The site is published from a separate repository,
**melgarafael/deskcomm-site**. If this skill is installed globally, resolve these paths from
the clone; the global skill directory does not contain the course.

## Essential decisions

- The baseline is `commit_fonte` from `course/publicacao.json`, checked against the course that
  was actually published. Do not substitute the "latest tag," image date, or `package.json`.
  The receipt also requires `site_commit` with a full SHA. If that link or proof of a previous
  publication is missing, do a full run and explain why.
- Compare exact commits. Local changes are not part of `head`; record the state of the source
  used by the app and recalculate the plan after fixes and merges.
- The plan offers **candidates**, not exact coverage. Read the full diff and files related
  to the screens. Shared/API changes without a map require a global review. Narrow the scope only
  with a public justification supported by the code and observed UI.
- A lesson in Spanish requires the actual Spanish interface, selectors that exist in that
  interface, and newly measured geometry. Never reuse the Portuguese screenshot or bounding boxes for Spanish.
- Do not open or display `.env*`, keys, or `curso/saida/contas.json`. Programs may load the
  generated local configuration. Use only the disposable workstation, fictitious data, and a stopped worker;
  do not connect to a customer's CRM to take screenshots or seed data.

## Run the update

1. Check the published source and the commit to teach. Run:

   ```bash
   pnpm exec tsx course/planejar-atualizacao.ts --head HEAD --saida curso/saida/plano-atualizacao.json
   ```

   `--idioma pt-BR` and `--idioma es` restrict the languages; without them the plan includes both.
   `--base <ref>` performs triage using a **user-supplied baseline**; it is never proof of publication
   and requires AI review. If it returns `sem-recaptura`, confirm that the baseline matches the
   publication; do not take screenshots or change dates/versions to simulate an update. If there are
   pending items, resolve the scope before capturing only a subset.

2. Review candidate lessons, journey scripts, and what the learner does on screen. Update
   copy, step order, selectors, and seed data based on actual behavior. If a new feature appears,
   update the catalog; do not hide it because the previous map does not know about it.
   Also translate the title, instructions, search, tips, labels, and corresponding site content.
   Spanish must not silently fall back to Portuguese text or images.
   Also prepare the dependencies declared by the scenario: for example, order lookup uses a
   separate, real fictitious data source described in the runbook. An error screen or another
   connection does not replace the integration required by the scenario.

3. Prepare the workstation using the runbook. Capture only the confirmed scope, in each requested
   language, using `capturar.ts [modulo] [licao]` and `capturar-jornadas.ts [nicho/jornada]` with
   `CURSO_IDIOMA` and `CURSO_SAIDA`. Restore the seed before each lesson that changes state.
   Preserve persisted failures: an existing old screenshot does not complete a new attempt.

4. Build the course, verify manifests and files, open the result in a browser, and go through
   the reading view, simulator, and journeys in both languages. Check arrows, callouts, clicks,
   copy, mobile layout, and errors. If something fails, fix the cause, restore the state, and repeat
   the entire affected lesson/journey. Do not manually delete the pending item or change screenshot
   metadata to get the build to pass.

5. Sync the canonical content and translations to `deskcomm-site`. Export the complete
   set with `pnpm exec tsx course/exportar-capturas.ts --idioma es --saida curso/saida/es --site <clone-do-site>`.
   The command validates IDs, provenance, dimensions, and JPEGs before swapping files, preserves
   geometry, and does not modify the Portuguese HTML. Unrelated files, an incomplete set, or failures
   block the export. Review the asset and manifest diffs in the site and run its available checks.
   Use PRs and the required checks in both repositories; publishing also means verifying the final
   deployment in the UI. Record the new publication only after this proof, with the source SHA,
   completed languages, actual date, and site SHA. Do not advance the record during a partial or
   failed run. In the handoff, report links, languages, what was recaptured/reused, and concrete
   outstanding items; never claim automation, counts, or publication you did not observe.

The runbook details the workstation commands, publication receipt, and failure recovery.
Evaluation scenarios are in [`evals/evals.json`](evals/evals.json).
