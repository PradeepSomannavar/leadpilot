# Private-repository CI compatibility

Scope: infrastructure only, authorized separately from W3-02 path moves.
This does not change CRM behavior, publish a release, bypass failed tests,
increase job/test timeouts, or grant write access to a workflow token.

## Preview metadata

`verify-parte` needs `contents: read` and `pull-requests: read` to query
changed PR files in a private repository. If that advisory metadata cannot
be read, the step emits an explicit **not measured** warning. Required
typecheck, tests, lint and aggregate checks remain independent and unchanged.

## Release source for database checks

A private copy without a GitHub fork parent or published releases cannot
discover an upstream release automatically.

Set the non-secret repository variable `CI_KIT_RELEASE_REPOSITORY` in:

**Settings → Secrets and variables → Actions → Variables**.

The authorized source for this migration is `melgarafael/DeskcommCRM`:
the original product repository. It is read only; no upstream changes or
release publication occur.

The workflow passes this variable as `CONFERENCIA_KIT_REPO` to the
database-check CLI. The helper:

- accepts only `owner/repository`, never a URL or command arguments;
- reads the published release from that explicit source;
- fetches required historical tags from the same source;
- fails visibly if the explicit source cannot be read, without substituting
  a different source;
- preserves existing self/fork-parent discovery when the variable is unset;
- preserves the existing `CONFERENCIA_KIT_RELEASE` pin.

This is CLI/CI configuration, not an application `.env` variable. No change
to `lib/env.ts` or VPS configuration is required.

## Verification and feedback

Regression tests: `node --test tools/english-migration/private-ci.test.mjs`.
They execute the actual release-selection block with a synthetic `gh`
function: no real credential, release, database or network is used.

Input: PR event and explicit repository variable.
Output: existing required CI jobs and their failure gates.
Visible record and entry point: PR Checks and Actions job logs.
Next step on failure: inspect the failed job; fix configuration or code,
then rerun. No automatic merge or publication is introduced.

## Remaining limitations

Existing language/assertion baseline failures and unit job budget overruns
are not corrected by this compatibility fix. A successful baseline
installation is not a successful complete database-invariant suite.
