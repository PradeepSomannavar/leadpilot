# Course journeys — local playback

The catalog contains ten niches, thirty stories and four scenes per story. The companies, people and dialogues are fictitious. `course/receitas-jornadas.json` declares the surfaces and lines of each scene; `course/demonstracoes/*.json` contains the public narrative. The IDs in the photos are `demo-<jornada>--historia--<cena>`.

## What the screenshot demonstrates

**CONFIRMED by pipeline:** each photograph opens a real application screen over a state seeded in the local database. The position of the highlight is measured by the same lesson helper (`course/capturar.ts` / `course/geometria.ts`); the course reuses its SVG renderer. The photos are not generated images nor screenshots of HTML that the application imitates.

**Limit:** seeding a query, task, deal, or case does not prove that the engine created it. All stories remain identified as demonstrative scripts. Public notes distinguish between reconstruction and separate evidence. Staged responses are human; only excerpts copied from the observed pilots receive AI authorship in the reconstruction. No capture calls a model or carries a message off the workbench.

## Preparation and capture

Use local test installation with baseline applied, owner created and `course/semear-demonstracao.ts` base prepared. Stop workers before seeding: inserted messages emit real events. Keep credentials in the private workbench environment and `curso/saida/contas.json` outside of Git. Do not copy secrets to published commands, recipes, or assets.

The photographed app may use a different published version of the course checkout. You must inform the version actually executed. Catch refuses execution before seeding if `CURSO_VERSAO_FOTOS` is missing, instead assuming a release:

```bash
CURSO_URL=http://127.0.0.1:3460 CURSO_VERSAO_FOTOS=1.89.0 \
  pnpm exec tsx course/capturar-jornadas.ts clinicas-remarcar-sessao
```

The order source has its own helper, without fixed credentials or changing the application schema:

```bash
CURSO_FONTE_HOST=10.0.2.2 CURSO_FONTE_PORT=5432 \
  pnpm exec tsx course/preparar-fonte-loja.ts
```

The address above is an example of the measured workbench: enter the IPv4 LAN through which the app container reaches the local Postgres. The helper manages **only** the Postgres of the localhost URL; the LAN host goes to the read register and passes the actual product policy. Creates `curso_loja_demo` and a read-only role with an encrypted random password. In repetition, it requires owner and marker `curso-jornadas:loja:v1` on existing objects; does not adopt unknown databases or roles. Upserts only CT-4729 and CT-4730, without deleting the table. The workbench previously prepared by another script needs explicit verification from the person responsible before receiving this marker.

The argument accepts an exact journey or a niche; no argument captures all. `CURSO_BROWSER_CHANNEL=chrome` selects the installed Chrome if Playwright's Chromium is not available. To inspect just one condition without taking photos:

```bash
pnpm exec tsx course/semear-jornadas.ts clinicas-remarcar-sessao acao
```

`NEXT_PUBLIC_SUPABASE_URL` and `CURSO_URL` must be localhost HTTP sources. The guard refuses remote hosts, user/password in URL, query, fragment and paths. The seed does not use SSH or direct access to Postgres. The old helper maintains his own custody of `SUPABASE_DB_URL` when restoring the base.

The journey helper reuses accounts, organization, channel and base agent. Only cleans entities with the `deca0000` prefix declared in the catalog; does not erase pilots or volumes. Changes the organization/channel/agent names and pipeline stages for the photographed story. Removes only the three known clinical rapid responses from the base; the Inbox search filters the character through the interface. Pilots use automatic attendance state in the corresponding steps, without calling worker. The first scene removes previous stories; the following evolve the state. Seeded cases use the suffix “demo”, distinguishing them from original pilot cases or from direct controls without picking a row by position. Redial keeps the same appointment ID and uses explicit UPDATE after the first INSERT. Rui's session belongs to Ana, preserving the team commitment already on Helena's schedule. When the clinical pilot commitment exists, capture reads it without modifying or creating a second reservation. Businesses remain open; Tasks do not equate to a completed sale, registration or authorization.

Recipes declare human action per scene (`acao_humana`) and task status (`tarefa_status`). The decision scene shows the option chosen before sending; continuity reconstitutes the corresponding events. When changing sizes, the team asks for information, the customer responds and the demand is passed on to the human without automatic approval. Only the three conferences reported as closed (legal documents, consortium registration and monthly accounting documents) receive `done`; the other tasks remain open. To photograph completion, the capturer chooses “Completed” in the list filter and requires the “Reopen task” action in the row.

The schedule uses the `starts_at`, effective time zone and status of the appointment. Read the days drawn in the grid, navigate through the previous/next period buttons and open the correct tab, including “Past”. Do not use `?data=`, which the screen does not consume. This allows you to return to the historical week of 10/27 after it has passed, without changing the product or test date.

Before opening the workbench context, authenticating or starting the browser, the capturer saves in `falhas[]` the canonical keys of **all** selected scenes. Each key only leaves this list after measurement, JPEG, and metadata registration are complete. Context, login, selector or measurement failure stops execution and keeps scenes that have not yet been completed pending, even with input and JPEG from a previous round. Previous photos remain on disk; do not prove recapture. Lesson capture/revocation failures and pending issues outside the clipping are preserved. The account, authenticated session and raw error text are not included in the journey log or in the CLI output. Importing helpers does not read accounts, require credentials or open a connection.

When saving a later round of lessons, `course/capturar.ts` retains the outstanding canonical keys of the journeys. Photographing a lesson does not liberate a journey: only recapturing the scene itself does that. The failure count and lesson capturer exit code remain for your round; the assembler also checks inherited issues before publishing.

## Pilots and scope of evidence

On 10/26/2026, the application bench v1.89.0 was used for separate proofs of the native engine with real provider. The final transport was simulated; Delivery in real WhatsApp is not claimed.

- **Clinic:** Marina Example / Clínica Bem Viver requested a postural assessment for 10/27/2026 at 9:30 am. The engine consulted and marked; the commitment persisted and the direct call confirmed the same audited arguments. The reconstruction uses this historical date, not a time relative to the day the course was read.
- **Store:** Bia Example / Casa das Trilhas consulted CT-4729. The real fictitious source returned Mochila Horizonte, status Dispatched and TRACKING-EXAMPLE-4729. The direct tool, with the same arguments and context, returned the same line; the control query for another customer's order returned zero rows. The source connection is prepared separately by the fixture helper, before the photography pipeline.

- **Infoproduct:** Pati Example reported error 403 in class 3 of Photography in Practice, after trying a new login and another browser. The engine opened the case; at UI the team chose `Preciso de info do cliente` and asked for the full title of the class. The native resume shift asked the question and the case persisted at `awaiting_lead`. The direct tool in a new control conversation recorded the same structured fields and `awaiting_human`. Repeat the opening in the conversation that already had if returned `case_already_open`: expected refusal, without reuse or new notice to the team. No correction of access to the external platform was demonstrated.

The store reenactment uses the same dummy phone number as the source expects. If the pilot contact already exists, it is only read; on a fresh bench, the contact person receives this telephone number. As the product allows a conversation by contact and channel, the reconstruction uses its own channel identified as a demonstration, stopped and without sending. It doesn't change the original contact, conversation, or channel, or publish another agent.

Raw artifacts are outside the repository and assets. The order source configuration uses the network address allowed by the product policy within the workbench; The protection against localhost of the external data reader does not change. The localhost limit of scripts concerns the app and Supabase that receive seeds, it does not revoke the external reader policy.

In the insurance, accounting, and technical support examples, the External Data screen shows **connection preparation**, without performing a dead source test or labeling read as complete. The home system conference is assigned to the team. The assembly indicates the dependencies that an actual deployment needs to resolve.

## Checking and assembly

```bash
pnpm exec vitest run course/manifesto-jornadas.test.ts course/receitas-jornadas.test.ts course/navegar-agenda.test.ts course/jornada.test.ts course/licoes.test.ts
CURSO_BASE=/curso/ pnpm exec tsx course/montar.ts
```

The unit test derives the expected photos from the versioned catalog: runs on fresh clone without `curso/saida`. The editor requires the manifest and physical existence of each referenced photo. Files in `curso/saida/` are ignored private output and should not be committed. The final visual test needs to go through the catalogue, scenes and montage on desktop/cell phone, check decoded images and browser errors; Unity success does not replace this proof.

The assembler rejects, before overwriting the HTML, any pending key from a journey that would be published. A section of modules that omits this journey remains usable, even when it does not yet have a capture input; putting it all together requires recapturing it. Complete assembly validates the entire catalogue; In the cut, only the published journeys require photos. Legacy manifests without `falhas` are still accepted. `course/manifesto-jornadas.test.ts` reproduces the real CLI in a temporary tree, without accounts and in an isolated environment without secrets: starts from previous entries/files, causes failure before the first photo and checks for persisted pending, refusal of the next mount and preservation of the previous index. It also exercises individual recording with controlled photography operation, failure after a completed scene, recovery and preservation of lesson failures. The inert files of this fixture check the manifest and existence contract; they are not visual proof of the application, they do not use HTML that imitates it, and they do not change the actual output.

The 10/26/2026 round produced 120 dedicated photos with 120 distinct hashes and highlights measured within the frame. The complete assembly preserved the 1097 photos from the lessons and included new ones: 61 modules, 1217 photos. After integration, the four focused test files passed (98 cases); physical file checking and assembly were repeated after final synchronization.

In the 10/26/2026 round, the font helper was declined with existing bank/paper without marker. After explicit verification of ownership of the resources created on the bench itself, it was executed successfully. The ACL query confirmed SELECT allowed and INSERT/UPDATE/DELETE/TRUNCATE denied to the source role.

The correction circuit is explicit: capture fails → does not publish entry for this scene → corrects recipe/selector → recaptures the journey → assembler validates the files. No routes, tables, integrations or capabilities were added to the product.


## Integration and final conference on 10/26/2026

Work was stacked onto the infrastructure branch of PR #3481, first
to `366b9ef88` and then to `0d33c2a4a`, which already contains the previous course and protection
capture/revocation. The parent update only added documentation and
an adjustment of a test fixture, without changing the runtime.
The only conflict was at `course/montar.ts`. The resolution preserves the refusal when
`falhas` points to a selected module, even if the manifest still has
old photos, along with the validation of the journeys, physical existence of the photos and
filtering public captures. Old manifests without `falhas` are still accepted.
The integration does not change the base runtime, SQL, security tests or CI.

**CONFIRMED in integration:** the assembly in `/curso/` has 61 modules and 1217 photos.
The 120 new JPEGs have 120 distinct SHA256 hashes and correspond byte for byte to the
local output. The previous 1097 JPEGs remain intact. The website only receives
`index.html` and the 120 JPEGs `demo-*.jpg`; manifesto, accounts, sessions and raw evidence
are not part of the assets. An isolated execution of the assembler confirmed the refusal
of capture failure, revocation failure, missing physical photo and photo reference
absent; also confirmed the filtering of an unreferenced capture and the cropping
of development without stories with links to omitted modules.

**CONFIRMED in the definitive Linux browser round:** after recapturing all
120 scenes with content waiting, the final round covered the ten niches,
30 journeys and 30 montages, with 120 images decoded and without error
browser, failed request or invalid image. Search, zoom, full screen, keyboard,
scroll restoration, invalid hash recovery and cell phone passed. Catalog
and scenes on cell phones had no overflow; the menu closed correctly. The proof of
cell phone used an independent browser context to avoid a crash
protocol by immediately resizing the window that was leaving full screen.
Link copying was actually successful on Chrome on Mac; in Linux browser without clipboard permission,
the interface correctly showed the failure message. The previous course round
went through the 61 modules, 259 lessons and 1097 images, including search, zoom,
progress of the 259 lessons and cell phone.

The temporal proof of the agenda used a browser clock on 11/10/2026, starting from
week of 08–14/11. The navigation returned to the week of 10/25–31 and opened “Pasts”;
Marina Example's line showed 10/27 at 9:30 am, without changing the appointment.
The test helper's initial attempt needed to be corrected because the test anchor
week comes from the server and the UI shows the contact name; only the final execution
success makes up this evidence.

The definitive site, based on the `7f6667d` base with the recaptured assets, passed its
33 tests, typecheck and build in Linux. The product with the corrected capturer passed
typecheck, error-free lint and build on Linux. The global product suite,
run separately, passed 2698 files and 28903 tests, with two failures
ffmpeg in the same file also played in the main control `028b40c11`, in addition
of an expected failure test and an ignored one. This registers a gate limit,
without converting the global suite to green. Complete checks and final review
continue to be required before publication.


### Fixed photo waits

The JPEGs review found action scenes from the agenda with the drawer still in
"Loading…". The initial round of navigation and decoding had not detected
this visual incompleteness. The capturer now demands the appointment title, date and
time in the real time zone and your situation before measuring. Cases require contact, bonding
from the conversation, summary and decision panel; business dossiers require contact
loaded; task editing requires task values. At Inbox, the fixed hold
was replaced by the conversation and message of the scene. Skeletons and loading texts
visible interrupt the photography, even if the legacy helper just warns.
The full audit of previous photos identified eight drawers still in use.
loading, all on the agenda surface. The 120 scenes were recaptured with the
Fixed waits generating 120 JPEGs with distinct hashes. The local conference
confirmed the manifest metadata, the HTML identical to the assembly, and the 1097 JPEGs
previously preserved. The OCR of the 120 photos ended with non-empty text in
all, no occurrences of “Loading” and no reading errors. The navigation
The final batch described above was repeated against this definitive batch.

The sidebar “A Connection Dropped” pulse remains visible when the channel
fictitious is stopped. It represents the health of the connection and not a load;
the guard only deletes this indicator identified in the Connections link, keeping
the skeleton anchors, busy anchors, loading text, and content waits.
One round stalled when trying to roll up to an insurance task; UI inspection
confirmed the correct line and the isolated repetition of the remaining stories passed,
without new code changes.
