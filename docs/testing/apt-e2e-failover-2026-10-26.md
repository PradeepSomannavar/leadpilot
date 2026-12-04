# E2E APT preparation — slow mirror replacement

Own CI correction developed in the 10/26/2026 screening. Basis:
`6c3ec346476cb1fae260dd2ce85d707b2a0e2d87`.

**CONFIRMED in the logs:** three 180 s ffmpeg attempts could consume
nine minutes downloading from Azure without completing. #3462 selective rerun installed
the same preparation in 12 s; recurrence in other heads showed that repeating the
The same source did not resolve the cause. The bond limited the damage, but did not change
the transport that failed.

The helper shared by both preparations changes the source only after the
first APT failure measured, on the GitHub disposable runner. Recognizes the URL
exact Azure and the runner's known `mirror+file:/etc/apt/apt-mirrors.txt`,
as long as the list contains Azure. The destination is the official Ubuntu archive;
subscription, suites, components, snapshot and preferences fields remain.
Do not rewrite comments, disabled fonts or unknown addresses.

Signature, hash, package and dpkg errors remain red immediately.
Timeout after starting the browser download is assigned to the CDN, without switching
font nor APT cleanup. Outside `GITHUB_ACTIONS=true` and
`RUNNER_ENVIRONMENT=github-hosted`, does not kill processes or change fonts.
After the exchange, the next quote includes `apt-get update --error-on=any` and the
installation; Partially updated index is not accepted as success.

## 11/11/2026 — runner that does not resolve name

**CONFIRMED in log** (run 43014074395, created 11:41Z; also 43023280678 and
43027136525): `apt-get update` of `playwright install --with-deps` returned
`Temporary failure resolving` to `azure.archive.ubuntu.com`,
`archive.ubuntu.com` and `security.ubuntu.com`, spent 3min 20s (the 180 s of
`timeout` plus the 20 s of `-k`) and closed with `W: Some index files failed to
download`. Six of the eight parties failed on attempt 1 of 3; parts 5 and 7,
in other runners, they passed.

The cause of the non-repeating red: the "outside APT transport" branch looks for
`Failed to download` without case differentiation, to recognize the browser's CDN, and
matched the notice from the apt itself. No browser download had started.

The helper now recognizes `Temporary failure resolving` and `Could not resolve`
before this branch and after the fatal one: clean the apt, wait 20 s and 40 s and repeat,
without changing the source — the destination of the exchange failed with it. The same refusals apply:
only in GitHub's disposable runner, and hash, signature, package and dpkg continue
red at the time. Fences at `tests/unit/e2e-apt-recupera-dns.test.ts`.

**Limit:** three attempts of 200 s plus 60 s of waiting add up to 660 s, within
of the 12 min step for 60 s. If the repetition actually recovers in a real runner
it was not measured: only the next rounds will tell.

**Local proof:** real workflow bodies with temporary sources and shims
APT/sudo/timeout; no apt from the test machine is run. Before adjustment,
the initial scenario had 8 failures and 3 green controls. Disable call only
failover turned both positive scenarios red; the helper has been restored
byte by byte. The final round passed six fence files: 62 cases in
23.04 s, one worker, including the 23 cases from the two staging files.
Cases include failure of both mirrors, a fatal failure that also appears to be a fault.
download, invalid target index, CDN, own executor, Deb822/legacy,
mirrorlist, source disabled, similar host and pin/mtime preservation.

ESLint of tests, Bash of two steps/helper, Python parse and diff check
passed. Structural comparison confirmed that the workflow outside the two bodies
`run` is identical to the base: seven parts, ceilings of 30 min per job and 12 min per step,
three 180s retries, caches, versions and aggregators remain.

**Limit:** Bench proves mechanism and refusals, not future speed
of no mirror. Typecheck, build, Docker, bank or local E2E were not run.
This measurement does not replace the review or checks of the published head.

Primary references: [APT sources on Ubuntu](https://ubuntu.com/server/docs/how-to/software/package-management/),
[sources.list(5)](https://manpages.ubuntu.com/manpages/noble/man5/sources.list.5.html),
[apt-get(8)](https://manpages.ubuntu.com/manpages/noble/man8/apt-get.8.html),
[Ubuntu file integrity](https://documentation.ubuntu.com/security/software-integrity/archive-verification/)
and [runner configuration](https://github.com/actions/runner-images/blob/main/images/ubuntu/scripts/build/configure-apt-sources.sh).
