# The holder's package in the manual path

Rescue of PR #3543, from @webtecnica, source
`1e33f9bd1539a371cdcb51f775b7847ce6d9cac4`, sobre a main
`b8870b3dc0cceb04954966f3d141a22ae2a0992c`. Destination: core. The delivery of
Personal data belongs to the common operation without extensions.

## Contract preserved

Doc 103 A approved delivering the data file with the report also in
Brazil. The current projection already includes the subsequent decisions from doc 110: the file
There are also complete messages in Brazil, with data clippings from the team
defined in that contract. The PDF remains the summary. This adaptation does not
changes collector, projection, worker, gold, schema, deadline or role policy.

The detail of the order, restricted by the canonical guard to whoever administers it, returns
`signed_pdf_url` and `signed_json_url`. Files are signed for 72 hours
when the order is `completed` or `pending_review`. The accepted paths are
those issued by the worker for organizing the session and the loaded request:
`<org>/<pedido>/report.pdf` and `<org>/<pedido>/data.json`. Subscription with service
role does not accept the path of another order or organization. A legacy record
without `json_path` preserves the PDF; You don't invent a file that it doesn't register.

These two URLs only feed the download links on the screen; the preview uses a route
separate. The signature asks for the `download` option with the fixed names `report.pdf` and
`data.json`, without changing the 72 hours. The installed SDK accepts a name in this option;
the [Supabase documentation](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl)
documenta o modo de download. O [HTML Standard](https://html.spec.whatwg.org/multipage/links.html#downloading-resources)
predicts `Content-Disposition: attachment` next to the `download` attribute in
cross-origin situations. The header and click still need actual proof below.

Returned failure or exception in the signature of one file does not prevent that of the other.
The logs of this edge contain technical code, artifact and request identifier;
they do not take raw message, path, signed URL or secret. Error reading the
request receives the generic canonical response. The organization filter and character
non-fatal track reading remains.

## Provas medidas localmente

The `lgpd-download-manual-isola-os-arquivos.test.ts` own test observed nine
failures before repair, with five controls passing. Afterwards, the directed set
from LGPD passed: 34 files and 305 cases, with one worker. Route cases use
stunt doubles; do not prove the behavior of Storage.

The additional attachment control noted three REDs before the option: both
deliverable states and legacy only with PDF; the other thirteen cases remained
greens. Edge driven GREEN and related proprietary tests passed:
three files and 28 cases, with one worker. The previous 305 cases are not
reused as proof of this delta.

The parity authoring test runs the worker, PDF rendering, projection
and the actual email design, but doubles collection/banking, Storage and transport. It's not
proof of actual delivery nor of isolation at the provider. Importing the worker graph
and PDF also passed an isolated Node process with prohibited network; that's just
proves that the instrument charges.

## Real test prepared for CI

**Status: prepared, not yet executed.** The independent case added in
`suspensao-administrativa.spec.ts`, already included in the existing workflow, uses two
organizations and three synthetic users of their own. The spec's previous scenario
remains intact.

The child Node with `tsx` installed calls `processLgpdExport` real for each request.
The approval mark is fixture explicit, and the holder has no email. Collector,
PDF, projection, PostgREST and Storage should produce `pending_review` and both
real objects. The helper refuses external network destination; there is no transport
email, template or paid service in this preparation.

Each child has a ceiling of 30 seconds and preparation has a deadline of 90 seconds,
within 180 seconds of the case. The runner only terminates its own process
with `SIGKILL` and waits for `close` before removing objects or fixtures. The two
predictable paths go into the cleanup list before the worker call,
including when it fails or crashes. A synthetic Node control without network or
database confirmed the termination of a son stopped with `SIGSTOP` by the deadline and the
early termination of another active child; both ended without live PID.
This control proves the end of the process; does not measure completion of a request
that the server had already received before the stop. On the path to success, the
worker waits for uploads before returning its result.

The prepared case checks:

- GET of the detail and of the two objects, MIME, Content-Disposition of attachment,
  Parseable JSON and PDF hash equal to that registered by the worker;
- JWT valid for 72 hours, path corresponding to artifact, token
  tampered with refused and unsubscribed public access denied;
- positive control of both organizations, request from the other organization with
  404, viewer with 403 only in the HTTP detail and anonymous with 401;
- two real clicks, without `force`, with browser download event, names
  `report.pdf`/`data.json` and bytes equal to those of signed objects;
- invalid path record containment, legacy no JSON and removed JSON
  of Storage without losing the available PDF.

Containment uses a direct change to the fixture itself: it does not assert that it exists
an HTTP entry that allows you to write `result`. The current projection and the gold
do not receive editing. Screen approval, SMTP, PAdES signature with real key and
wait 72 hours until it expires are not measured by this case. Decode JWT
alone does not count: the proof requires actual reading and rejection of the tampered token.

Cleaning removes owned objects, organizations, and users. Does not promise
traceless database: audit is retained by current policy and may conserve
lines with `organization_id` null by `ON DELETE SET NULL`; the test does not change
this retention does not even delete the audit.

Capture and technical receipt will be written to `evidence/lgpd-pacote-manual/` only
after assertions and cleanup are complete. The receipt does not store links or tokens. Yet
there is no image or execution receipt to quote. Download behavior
cross-origin will be measured by clicks; HTML attribute `download` is not taken
as proof of the provider's functioning.

## Separate limit: direct authorization on Storage

The `tenant_read_lgpd_exports` policy observed in the baseline allows SELECT for a
unrevoked membership of the folder organization; it does not require an admin role or
`accepted_at`. The matrix of spec 01, section 5, allows executing `lgpd.data_request`
the admin and platform_admin. This difference requires its own security audit.

The 403 of the route does not prove an admin-only ACL on Storage. This adaptation does not change the
policy nor transforms its permissiveness into a mandatory expectation of the test.
Actual direct reading per viewer has not yet been measured. The signed link is a
temporary ability to deliver the package to the holder, not a session of
administrator linked to the recipient.
