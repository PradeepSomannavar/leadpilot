# Update the course with AI

`/deskcomm-curso` conducts maintenance in the Claude or Codex session: reads changes, reviews
material, fix selectors, capture the real app and prepare for publication. The program
`course/planejar-atualizacao.ts` does deterministic screening; it doesn't call models, it doesn't open the
app and does not publish. There is no daemon or additional AI charge implied.

**CONFIRMED:** lessons in `course/licoes/*.json`, itineraries in `course/demonstracoes/*.json`,
capturers at `course/capturar.ts` and `course/capturar-jornadas.ts`, assembly at `course/montar.ts`.
The public site belongs to **melgarafael/deskcomm-site**, in another clone/PR. The canonical source of
skill lives in `.agents/skills/deskcomm-curso/`; `pnpm skills:sync` generates the Claude mirror.
`scripts/instalar-guias.sh` installs the `deskcomm-*` guides for Claude and Codex.

Call **`/deskcomm-curso` on Claude Code** or **`$deskcomm-curso` on Codex**, followed by the request
update. To make the guide available outside of the clone, run
`bash scripts/instalar-guias.sh --fonte .` in the root and open a new CLI session. When developing
the guide, this `--fonte` prevents an old global copy from taking precedence over the project version.

## 1. Escolher a fonte e planejar

Check `git status`, the worktree and remotes before changing anything. Update the branch
according to the doctrine of `CLAUDE.md`, preserving changes from other sessions. Measure the commit of
source that the app will actually execute; do not assume that the already open server uses the current checkout.
A modified tree requires first registering the source to teach: the plan compares **commits**,
does not include local changes.

The versioned public receipt has this contract (the values below are examples, not publication):

```json
{
  "versao": 1,
  "commit_fonte": "<SHA completo da fonte ensinada>",
  "idiomas": ["pt-BR", "es"],
  "publicado_em": "<data ISO real do deploy concluído>",
  "site_commit": "<SHA completo publicado no deskcomm-site>"
}
```

`course/publicacao.json` only progresses after checking the site's deployment. Compare this receipt with the
effective publication before relying on it; the planner validates its Git format and history, not
check accommodation. A photo's date and release tag do not prove the latest content
published. `package.json` is not the product version either.

```bash
pnpm exec tsx course/planejar-atualizacao.ts --help
pnpm exec tsx course/planejar-atualizacao.ts --head HEAD --saida curso/saida/plano-atualizacao.json
```

Options: `--head <ref>` chooses the font; `--idioma pt-BR` / `--idioma es` can be repeated;
`--base <ref>` provides a manual basis. Without languages, both come in. The JSON is the same in the file
and to standard output. Does not contain file content, connection, account or password.

- `origem_base=publicacao_versionada`: the receipt is versioned `head`, points to SHA
existing and ancestral and includes `site_commit` with full SHA. Without this link to the website,
the receipt is incomplete and requires a complete round, with a reason in the plan. `base` and `head` are the
  SHAs completos efetivamente comparados.
- `origem_base=informada`: `--base` was resolved, but does not prove publication; requires IA review,
even with empty diff. Invalid explicit base or head and non-ancestor base fail with exit 1.
- `modo=completa`: no valid previous receipt/base, required history is not in the clone
or lack of publication of a requested language. All modules/journeys are candidates. Without
base, `arquivos_alterados=[]` means **no gap**, not “nothing changed”. A shallow clone can
fetch the necessary history and execute the plan again; don't invent the basis.
- `modo=candidatos`: there are classes/days to review; the final cut is decided by the AI after
from diff and interface observation.
- `modo=sem-recaptura`: there was no visual change directly mapped between the commits. Based
published checked and without pending issues, preserve assets and metadata; don't take photos again
Don't even change the date just to say the course has been updated.

**INFERRED, explicitly:** the map uses the route of each screen and classes, own files
lesson/seed and references declared in the journeys. Does not track imports or guarantee coverage
exact. Shared components, including those stored under a route at `_components`,
libraries, APIs, database and any file without a map
select global review and appear in `pendencias_nao_mapeadas`. Area layouts achieve the
area modules; local route inference is only valid for its framework inputs. A folder
of screen does not prove that its components are only consumed there. Tests, documentation and the receipt are classified as having no visual effect
**direct**; read their diff to identify a contract or guidance change that requires
textual review. Renowned consider the removed path and the new one.

Read the diff from the base, the files linked to the candidates and the actual interface. Include
new resource, missing class or affected journey even if the old catalog doesn't know them.
Document scope decisions and clipping reductions in public evidence without data
customer. Correct the classes and recalculate the plan after a new commit/merge that changes the source.

Targets translate interface labels. A seed name may match one of these
labels: the plane called `Profissional`, for example, continues with that name in ES. Mark
this target with `literal: true` to preserve it. The flag is also valid in `dentro`: a
button `Salvar` continues to be translated to `Guardar`, even within the literal card of the
flat. Don't create an artificial regular expression to escape translation.

## 2. Preparar a bancada isolada

Use your own worktree, outside `/tmp`, with Node 22 and `pnpm install --frozen-lockfile`.
`node_modules` must be real, not a symlink. Do not copy `.env`/`.env.local` or data from a clone
of production. Book `project_id` and exclusive Supabase doors at `supabase/config.toml` from
bench; confirm that no services or worktrees from another session will be used or interrupted.
Work in shell without production credential exports.

Do not open, print or copy values from `.env*` or `curso/saida/contas.json`. The scripts
existing ones can generate and load the test configuration without exposing values in the chat. Don't rotate
`supabase status -o env/json` in visible terminal: These formats include curly braces. Don't point out the
seeds to a customer's database, even if the course data has its own identifiers.

On a **new** bench, the canonical scripts prepare Supabase/baseline and the test environment:

```bash
bash scripts/local-supabase.sh start
E2E_PORT=3460 pnpm e2e:env
pnpm e2e:build
pnpm exec tsx --env-file=.env.e2e scripts/bootstrap-owner.ts
```

Bootstrap only uses the fictitious owner generated by the E2E environment. The baseline is the same artifact
that the self-hoster installs; do not apply the historical chain of migrations to create the bench.
On macOS/Docker, confirm that the network path used by the script reaches **this** stack before
to proceed; If the script fails, fix the bench and repeat, without diverting to the cloud.

Upload the app to another managed terminal on the bench, keeping the process available for capture:

```bash
node --env-file=.env.e2e node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3460
```

Captors use Chromium. Prepare it with `pnpm exec playwright install chromium`; it is
there is Google Chrome on this machine, `CURSO_BROWSER_CHANNEL=chrome` uses that browser on a
disposable context, without opening the personal profile.

Use `next start` with the test build, as `NEXT_PUBLIC_*` goes into the bundle in the build.
**Keep worker and scheduler stopped** on this workbench: dummy messages can wake up the AI and
trigger external effects. Don't stop other people's processes. When a case really needs WAHA,
Redis or HTTP receiver, use the local dependencies of the harness documented in `CLAUDE.md` and the
corresponding spec, with fictitious targets. Don't connect a real WhatsApp just to complete the photo.

## 3. Fix and capture by language

Review the behavior observed before editing the texts: titles, instructions, search, tips,
roles, labels, order of steps, selectors and what is clickable. Follow the written product rule;
if it doesn't exist, record the gap instead of inventing one. Also correct the itineraries and
equivalent translations on the website. A text in ES cannot describe a button that only exists in PT.

`CURSO_IDIOMA=pt-BR|es` define o idioma real de seed/login/browser. `CURSO_SAIDA` separa manifestos
and photos; Demo accounts remain private at `curso/saida/contas.json`. Never copy
boxes measured from PT to ES: word size, line break and menu change geometry.
Check the actual product dictionary and `course/espanhol-demonstracao.json` catalogs, and when
present, `course/espanhol-alvos.json`; New fictional phrase also needs explicit translation.

Example of a candidate class, in Spanish, using the existing capturers API:

```bash
CURSO_IDIOMA=es pnpm exec tsx --env-file=.env.e2e course/semear-demonstracao.ts agenda
CURSO_IDIOMA=es CURSO_SAIDA=curso/saida/es CURSO_URL=http://127.0.0.1:3460 CURSO_ANTES_DA_LICAO='pnpm exec tsx --env-file=.env.e2e course/semear-demonstracao.ts agenda' pnpm exec tsx --env-file=.env.e2e course/capturar.ts agenda conhecendo-a-agenda
```

Confirm the **real version of the photographed app** and set `CURSO_VERSAO_FOTOS` before capturing;
the example does not set a number so as not to teach an old version. App font must match
to `head` approved, with registered origin. Set `CURSO_COMMIT_FOTOS` with the full SHA of the
app run; the `HEAD` pattern is only correct when the build and checkout match. A variable
completed without checking the server is not proof. The version of a photo does not come automatically from
course checkout.

For another language, change `CURSO_IDIOMA`; in PT the usual output is `curso/saida`, in ES it is
`curso/saida/es`. The optional second argument of `capturar.ts` limits a class; without him capture
the module. The `CURSO_ANTES_DA_LICAO` command is written by the session from validated ids of the
course, never from unreliable text. It restores the state before each class without changing the language.

Related journeys are a capture of their own, as their itineraries seed/evolve the scenario:

The story `e-commerce-consultar-pedido` requires the real fictional source of orders, prepared
by `course/preparar-fonte-loja.ts` according to [the reproduction of the days](../testing/curso-em-acao.md).
Use the Postgres **from the bench** at `SUPABASE_DB_URL`, a IPv4 LAN reachable by the app at
`CURSO_FONTE_HOST` and your port at `CURSO_FONTE_PORT`; preserve destination and destination guards
helper ownership. The connection must exist in the active organization before capture. The sources
Inoperative registration classes do not replace this integration, nor do they prove a consultation.

```bash
CURSO_IDIOMA=es CURSO_SAIDA=curso/saida/es CURSO_URL=http://127.0.0.1:3460 pnpm exec tsx --env-file=.env.e2e course/capturar-jornadas.ts clinicas-primeira-consulta
```

The argument can select the niche or the journey. Run only confirmed candidates;
without argument, the round is complete. Do not treat a demonstration script as a service performed
by AI: preserve contract distinctiveness `course/jornada.ts` and tell when the response was seeded.

## 4. Resume a failure and validate

Failure in selector, navigation, measurement, screenshot or manifest recording keeps the capture
pending. Even if the previous file exists, it does not prove the current attempt. Don't delete
`falhas` by hand, do not copy PT photo to ES, do not rewrite date/version of old photo and do not remove
a class to be able to ride. Inspect the affected language screen, correct the cause, restore
the seed and repeat **the entire affected class or journey**. Preserve completed captures and
pending issues of other cuts. If it remains blocked, inform the language, class/scene and cause.

A previous photo may only be reused with an identifiable source and review of the range that
confirm the absence of changes to the screen, relevant data and shared dependencies.
Preserve its original date, version and origin. Without this proof, recapture the clipping; no
rename an old photo as current. A newly added language always requires its own photos.

After capture, mount each language:

```bash
CURSO_IDIOMA=pt-BR CURSO_SAIDA=curso/saida CURSO_BASE=/curso/ pnpm exec tsx course/montar.ts
CURSO_IDIOMA=es CURSO_SAIDA=curso/saida/es CURSO_BASE=/es/curso/ pnpm exec tsx course/montar.ts
pnpm exec vitest run course/atualizacao.test.ts
```

`montar.ts [modulos]` is used to validate a cut. The complete publication must retain the
complete catalog and its references, without omitting journeys that use modules not selected.
Do not publish a partial table of contents as a complete course. Check the flaws in the manifesto and the existence
of each referenced photo file, in each language.

Open the assembly and then integrate the site into the browser: reading, simulator, search, navigation,
journeys and return to classes, desktop and mobile. Check the position of the boxes/arrows, clickable target,
image and text language, loading and absence of PT content under ES pages. Register the
visual proof and the decision about reuse in `evidence/<entrega>/`, without credentials or real data.
`curl` and existence of a file do not prove UX. Rotate `pnpm typecheck`, `pnpm lint` and
`pnpm test:unit`; UI changes require relevant E2E and visual evidence as per `CLAUDE.md`.
If the correction reached schema/RLS, also use the database gate required by the doctrine.

## 5. Integrate and publish

In the `deskcomm-site` clone, read its instructions and find the manifests, translations and assets
of the course. Preserve the equivalence of ids/routes, include your own ES files and complete the
content in both languages. Do not create silent fallback for PT; missing translation or asset
missing is pending. Run site checks and test pages on screen. An update to
Translation on the website must follow the update of the class in the source.

After syncing the canonical content and completing **all** required captures, run it in the CRM:

```bash
pnpm exec tsx course/exportar-capturas.ts --help
pnpm exec tsx course/exportar-capturas.ts --idioma es --saida curso/saida/es --site /caminho/do/clone/deskcomm-site
```

The exporter reads the IDs of all local modules and journeys, without setting a count. Check the
same IDs in `public/curso/index.html` of the site, but **does not change this HTML**: synchronize text
canonical is a review decision. Export only accepts ES, requires complete manifest with
`falhas=[]`, dimensions, language, SHA, version and valid dates, including in each photo. Don't invent
provenance for an old manifesto. Repurposed photos can preserve SHA/version/date
previous ones, according to the reuse review; these fields are not matched to the top metadata.

JPEGs must be regular, non-empty and remain within the origin; links and paths out
of `capturas/<id>.jpg` are rejected. Bytes, highlight/click measurements, and metadata
are preserved. Only the public photo path changes to `/curso/capturas/es/<id>.jpg`.
Exactly these destinations are prepared:

- `public/curso/capturas/es/<id>.jpg` — ES own photographs;
- `conteudo/curso/es/capturas.json` — full manifest, with absolute public paths.

The source remains untouched. Before saving, the exporter validates the existing destination; an ES folder
previous must match your manifest and cannot contain extraneous files. The copy is
prepared in an isolated stage on the website clone and checked by bytes. Competing changes in
source, in the website catalog or in the destination abort the exchange. A reservation `.curso-exportar-es.lock`
prevents another simultaneous export; do not remove the reservation from a session that is still running.
Editor and Git do not participate in this reservation: file installation and restore use creation
exclusive, without overwriting a busy path. Backups are checked after taking.

If staging fails, the previous public artifacts remain. If the exchange of the two destinations
fails, the backups are restored. A concurrent edit during installation or rollback
preserves bytes found, stage, backups and reserve; the publication is blocked for
manual recovery. In case of restoration failure, the same artifacts are maintained and the error
identifies the backups folder. Stop publishing, check the status of both
destinations and recover these backups before retrying. Do not delete other people's files for
force export. After fixing the cause, run the same command again.

The command summary is neither proof of UX nor publication. Review the diff in the site clone, run the
checks and visual review. There is no commit, push, deploy or rebuild of photos in this command.

Prepare PRs in both repositories with source/base, languages, clipping, justified reuse, failures
resolved and evidence links. Check the real mandatory checks, wait for the result and
resolve the faults. Follow the publication authorization already given in the session; if it doesn't already include
merge/deploy, leave the PRs and previews ready for review as the last step.

After the approved deployment, check out `/curso/` and `/es/curso/`, the images and a class/journey
representative across the screen, including the changed points. Only then move forward `course/publicacao.json`
in PR, with exact `commit_fonte` of the source taught, languages actually completed, actual date and
`site_commit` published. The commit that writes the receipt comes after the source and does not require recapture
by itself. Do not advance the receipt in partial capture, unpublished preview or failed attempt.

Upon delivery, differentiate revised source, recaptured images, reused images with proof and
observed publication. Provide links to the PRs/site and any concrete impediments. Do not declare
a memorized number of classes/photos: count the manifests and files from this round.
