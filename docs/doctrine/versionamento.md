# Versioning Doctrine

> Law on the **number**: who decides it, with what ruler, and what it promises to those who already
> installed. Complements [`packaging.md`](./packaging.md), which deals with **how** the artifact
> arrives on the client's disk — here it's about **what the number says** about what arrived.
> Tied to Definition of Done (`CLAUDE.md`).

| If you want… | Go to |
|---|---|
| decide whether your change is a patch or minor (major is the owner's) | §The ruler |
| know why you don't choose the number | §No one chooses the number |
| write the fragment that your PR needs to bring | §The fragment |
| know which version is published now | §The current version |

---

## The root principle

The question that decides the number **isn't** *"what changed in the code?"*. Everything changes - this
question doesn't separate anything, and a ruler that doesn't separate anything always returns the same answer.

The question is:

> **"What does the VPS owner need to do?"**

Because the number is not a label of effort or a trophy size: it is a **promise
operational** for someone who will run `bash update.sh` without reading the diff, on a server where the
WhatsApp from his company is serving customers now.

The person who reads the number is the operator, not the author. The rule has to be written from his chair.

---

## The ruler

| What happens to those who already ride | Number |
|---|---|
| You don't need to do anything, and **nothing that worked has changed form** | **patch** — `1.6.0` → `1.6.1` |
| You don't need to do anything, but **gained new ability** | **minor** — `1.6.1` → `1.7.0` |
| **Need to act**: edit `.env`, run command, or something that existed disappeared / changed form | **minor**, with the warning `⚠️ Requer atenção` highlighted in the notes |

**Major only exists by explicit decision of the owner.** His words, on 10/07: *"Major update is
only when I ask. AI nor any workflow decides this! Keep following with minor
update."* No fragment produces major — not `exige_acao`. Whoever cuts orders with `--major`
(`scripts/cortar-release.ts`) or marking the input `major` in the "Run workflow" of `release.yml`,
and only when the owner asked.

What protects the operator on the bottom line is the **warning**, not the number: the block
`## Requer atenção` of the fragment becomes `### ⚠️ Requer atenção` in the section, and that's what the
update shows before `update.sh`. The law of `CLAUDE.md`, of the doctrine of
packaging and [ADR 0001](../adr/0001-packaging-e-distribuicao.md) — *bump that requires editing
manual does not fit; becomes an issue with a migration plan* —, and the number of this issue, when it comes out,
It's the owner's decision.

### Why "visible behavior" is NOT the ruler

This is the rule that was in force, and it is the mechanical cause of the problem that caused this
document. Written out loud in the v1.6.0 release commit (`e9df4bae`):

> *"MINOR because it changes behavior visible to the end customer."*

**A bug fix, by definition, changes behavior visible to the end customer.** Under this
ruler every repair is minor, and the number loses the ability to distinguish "we fix what
was broken" from "the system does something new". Measured in history: **six minors and two
patches in thirty days**, with `v1.4.0` → `v1.6.0` in three days.

The case of v1.6.0 is the most instructive, because the number **was right** — that version had
Respondi forms, a real new capability. He was right **for the reason
wrong**, justified by the repair and not the addition. Ruler that gets it right by accident gets it wrong
next.

### The one-line test

Before choosing, write the sentence that the operator will read on the update screen:

- *"You don't need to do anything."* → **patch**
- *"You don't need to do anything; now the system also does X."* → **minor**
- *"Before updating, you need to..."* → **minor**, with `exige_acao` and the warning highlighted

If the third sentence is true, the fragment is `exige_acao` **even though the change is
small** — the cost it measures is that of the operator, not the author. The number remains smaller;
major only when the owner asks.

### New value in an OUTPUT field is not "changing form"

Decided by the product owner on 10/07, in PR #2114 (`crm_list_followups` won the amount
`nao_disparado` in `situacao`):

- **Add** a value to a closed set that the system **returns** (output enum of the
API, MCP tool, webhook payload) is **`capacidade_nova`** — as long as the
fragment warn, with the name of the field and value, whoever integrates ("if your integration reads X,
it will also start to see Y"), and that the contract description states that new values can
  aparecer.
- **Remove or rename** an output value is **`exige_acao`**: the integration that depended on it
breaks without having done anything wrong.

Why: whoever consumes a set of output already has to deal with the unknown, and the new value
usually corrects information that was previously false (there, "completed" for a return that is not
it went out). Without the written line, each new value reopened the larger version discussion.

---

## No one chooses the number

The number is **calculated** based on what PRs declared, never typed by whoever is
cutting the release. The only human input is the major request, which is from the owner and only goes up the
first digit — the number itself remains calculated. This isn't a style preference: it's what makes collision **impossible**
between two parallel work sessions.

While the choice was human, it depended on reading `git tag` and adding one — and two sessions that
read the same list on the same day reach the same number. The measured result is in the commit
`ac9472c5`, written by the session that discovered the damage by chance:

> *"1.4.1 is in the CHANGELOG and has NO tag."*

One session wrote the version section and never created the tag. How the update screen shows
**the target version section**, the two warnings from 1.4.1 — one of them instructing the operator to delete
the connection that was working — would have disappeared for anyone who jumped straight to 1.5.0.

With the derived number, the question *"what is the next version?"* no longer has an owner and becomes
have **answer**: it is a function of the set of accumulated fragments, and two sessions that run the
calculation get the same result because they look at the same set.

### A tag nasce no CI

`git tag` on someone's machine is the point where the number stops being reviewable. The tag is created
by CI, from a release PR, and **only from a commit contained in `main`**.

Three measured reasons, all with consequences for the installed stock:

1. **The tag is everyone's update trigger.** `hostgator-setup-kit/agent.sh` does
`git fetch --tags` and `hostgator-setup-kit/update.sh` pull the image **by number**. Tag
wrong is not a cosmetic error in the changelog: it is the selector of what each VPS downloads.
2. **An `v*` tag from any branch moves the channel `stable`.** The publishing workflow does not
tests whether the commit is at `main`.
3. **Moving an already published tag breaks the VPS and lies about why.** `git fetch --tags`
from `update.sh` rejects the moved tag (`would clobber existing tag`) and exits with an error — which
script reports as *"I couldn't talk to GitHub"*. The operator stays in the old code
looking for a network problem that doesn't exist.

Hence the rule that the packaging doctrine already states and this reinforces: **published version is
immutable**. Correct with `X.Y.Z+1`, never republishing the same number.

---

## O fragmento

Every PR that changes behavior has a file in `.changes/`, and it is this that declares the impact
and writes the text that the operator will read.

```markdown
---
impacto: nada_mudou     # nada_mudou | capacidade_nova | exige_acao
secao: corrigido        # adicionado | alterado | corrigido
titulo: A IA avisa o cliente antes de chamar uma pessoa
---

Quando o atendimento automático parava e a conversa ia para a fila humana, o
cliente não recebia mensagem nenhuma: ele falava, e ninguém respondia.
```

**The field is the effect, not the number** — and that choice is the entire ruler. Ask
`impacto: minor` would invite back exactly the error this document exists to
correct, because "minor" is the *answer*, and answering the answer is what you do when you don't
if you have a question. `nada_mudou` can't be answered wrong by someone who knows what
he did. The number starts from `BUMP_DO_IMPACTO`, at `lib/release/fragmento.ts`, and the ruler is
trapped by value in the test on the side — inverting the table fails the CI.

When `impacto: exige_acao`, the fragment also contains a block `## Requer atenção` with the
what the operator needs to do; without it the fragment is rejected, and the opposite also
(warning with milder impact). Who emits the `### ⚠️ Requer atenção` that the screen is looking for is
the assembler, just once.

To check what the current fragments would produce, without writing anything:

```bash
pnpm release:conferir
```

**The operation skill fragment and map.** The skill `deskcomm-operacao`
teaches the operator where each screen is, and a fragment of `capacidade_nova`
It usually brings a new screen or button. Therefore, when a PR brings a fragment (or
touch the menu), the pre-flight and CI check if the entire `catalogo.ts` screen is on
skill map and NOTIFY (never disapprove). The fix is to add the screen to
`references/mapa-da-interface.md` and run `pnpm skills:sync`. Command:
`bash .agents/skills/deskcomm-operacao/scripts/conferir-mapa.sh`.

Three properties, and each resolves a measured defect:

- **One file per PR, unique name.** Two parallel PRs create two different files, and the
merge conflict is no longer possible *by construction*. Measured: **eight merges** with
actual conflict at `CHANGELOG.md`, all concentrated on 25–26/08 — the same window as the three
minors in three days.
- **Written by whoever made the change, when they made it.** The text stops being rebuilt from `git
  log` days later by those who were not there. Measured: **13 of 45** commits between v1.5.0 and
v1.6.0 are not echoed in the version section.
- **Impact is stated, not inferred.** Deriving from commit message would not work
  aqui: measured, 94.4% of non-merged commits follow Conventional Commits, but only 2.2% of
merges — and there are **zero** breaking change tags in 2,639 commits, which would make it major
underivable.

### Why not a ready-made tool

`release-please` and `semantic-release` assemble the changelog from commit messages.
Here that doesn't work, and the reason is the product, not taste: **the `CHANGELOG.md` is canvas.**
`lib/system/changelog.ts` extracts the section from a version and the system route delivers it to the owner
from VPS. It is long prose in Portuguese — an average of about one hundred lines per version — written for
who didn't read the diff. No generator produces this from `fix(scope): ...`.

What is adopted from these tools is the **idea** — fragment by PR, derived number, release
by accumulative PR —, not the text generator.

---

## The current version

It's not written here, and that's deliberate: version assertion ages with each release, and
that's how `AGENTS.md` spent six minors saying `1.0.0`. Command does not age:

```bash
git ls-remote --tags --refs origin 'refs/tags/v*' \
  | sed 's#.*refs/tags/v##' | awk '!/-/' | sort -V | tail -1
```

The `awk '!/-/'` drops prerelease and fork tag — the repository loads `v1.1.1-jmpo.1` and
`jmpo/v1.4.0`, which exist to **not** collide with the numbering here.

And `package.json` is **not** the source: it follows `0.1.0`, on purpose. The source is the tag
`v*` plus the `CHANGELOG.md` section.

---

## A vitrine

Every published version appears on the LP changelog page, in the three languages:
[deskcomm.com.br/changelog](https://www.deskcomm.com.br/changelog),
[/en/changelog](https://www.deskcomm.com.br/en/changelog) and
[/es/changelog](https://www.deskcomm.com.br/es/changelog), each version with its own page
(`/changelog/X.Y.Z`). It is there that those who have not yet installed it — and those who decide to update — read what
changed without opening GitHub.

**As long as the three pages do not answer 200, the paragraph above describes the target and not the state.**
They are born in a PR from the `deskcomm-site` repository, and the cut depends on them: with the showcase outside the
ar, the step below fails **every** release after 35 attempts, about half an hour of waiting. Whoever is going to cut checks
before — the command does not age, the sentence would age:

```bash
for p in /changelog /en/changelog /es/changelog /guias; do
  echo "$p: $(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://www.deskcomm.com.br$p")"
done
```

Four `200` and this section is as written. Any `404` and the order is reversed: the showcase
goes live first, the cut later.

**No one writes releases on the site.** The LP (repository `deskcomm-site`) reads the `CHANGELOG.md` of
`main` and revalidates every 10 minutes. So the rule for those who cut releases is not "remember to
update the LP" — a rule that does not protect those who write it — but:

1. **The section enters `CHANGELOG.md` via the normal path** (fragments → release PR). One
section that arrived at `main` another way also appears: the LP reads the file, not the Releases
from GitHub. This is what saved v1.20.0, whose tag was created by hand and never received a Release.
2. **Section header is contract.** `## [X.Y.Z] — AAAA-MM-DD`, subsections at `###`. The reader
from LP (`deskcomm-site/lib/changelog.ts`, another repository) uses the same expression as
`tests/unit/release-chega-na-lp.test.ts` snake here. Changing the format is changing both
repositories in the same movement.
3. **The cut checks the consequence.** The last step of the job `cortar-tag` —
*"Does the version appear on the LP changelog page?"* — looks for the version link in the three
pages in 35 attempts, about half an hour (up to ~47 min if the site responds slowly), and **fails** the job if it doesn't appear. Red there doesn't want
say that the version has not been released (tag, Release and images have already been checked before); to mean
that the window doesn't show, and this is fixed in the LP.
4. **The text is written in Portuguese.** In English and Spanish the page translates the frame, warning that
the notes are in Portuguese and offers browser translation. Translate the section every
release stays out until there is someone to review the translation — version note with translation error
num `⚠️ Requer atenção` is worse than a note in another language.

If the step fails, the order of investigation is: does the LP respond? → `CHANGELOG.md` from `main` has the
section with the right header? → did the format change without the LP player changing along with it?

**After fixing the LP, do not re-run the job to check.** A "Re-run failed jobs" runs on the
same commit, where the tag already exists: the idempotency guard from step `pendente` writes
`cortar=nao`, and this step — like the one in the images — appears as skipped. The job turns green without having
looked at LP. The check after repair is by hand, with the `curl … | grep -c` loop of
`triagem/TRIAGEM.md` (section "After the merge, the version exits"), in the three paths: `/changelog`,
`/en/changelog` e `/es/changelog`.

Three things make this conference at hand lie, and all three lie in the sense of fright:

- **It is not enough to change the URL.** The `href` sought carries the prefix of the page itself —
  `/en/changelog/X.Y.Z` na inglesa, `/es/changelog/X.Y.Z` na espanhola. Procurar o link do pt nas
other two returns 0 **with the version listed**. The `release.yml` step assembles the pattern with
`${p}` precisely for this reason; the recipe bow fits the same.
- **0 is also what the non-existent page returns.** In a 404 the body does not have the `href`, and the
`grep -c` counts 0 just like a page that exists and hasn't listed the version yet — two
opposite outcomes with the same number. That's why the recipe prints `http=` next to the count,
and the `release.yml` step names the status of each page that was missing before failing.
`http=404` is the window down, and repeating it doesn't fix it.
- **With `http=200`, 0 on the first round is not a verdict.** The page revalidates every 10 minutes and reads
`CHANGELOG.md` by `raw.githubusercontent.com`, which stores another 5: the version appears within
~15 min, and it is the access itself that schedules the regeneration. Repeat before completing the showcase
doesn't show — it's the same reason why the `release.yml` step repeats the probe 35 times, and it doesn't
two.

---

## The invariants

1. **The number responds to the operator, not the author.** The question is always what he needs
   do.
2. **No one enters the number.** It is calculated from the declared fragments.
3. **The tag is born in the CI, from a commit contained in `main`.** Never on someone's machine.
4. **Published version is immutable.** Fix is `X.Y.Z+1`; never republish the same issue.
5. **Every PR that changes behavior brings its fragment.** Without it, the text that reaches the
   operator is rebuilt by those who weren't there — or don't arrive.
6. **Bump cannot require manual file editing on the VPS.** If required, it comes with a subscription plan
   migration and warning `exige_acao`; major only if the owner asks.
7. **Every published version appears in the showcase.** The LP reads `CHANGELOG.md`; the cut gives
   that it arrived, in the three languages, and disapproves when it didn't arrive.


## Installed identity and host confirmation

The checkout that runs the kit does not identify the running images. The native agent
inspects app, worker and scheduler of the correct compose, in addition to the voice when installed.
Reads the OCI revision and APP_VERSION of the immutable image, not the env_file of the container.
APP_VERSION finds the tag; the tag is fetched from the origin in an isolated namespace and its
commit must be ancestor of the image revision. Without these objects/metadata,
observation is partial, never a release confirmed by inference. A deploy
external must also preserve the Git objects from the source that generated your images.

Observation travels via the authenticated heartbeat at runtime_confirmation,
on the same line system_version. The API derives coverage, coherence, and validity; the
host does not choose a free verdict. Confirmation expires in fifteen minutes (three
five-minute beats); the collection date cannot be renewed by a POST
later. Old heartbeats remain accepted and clear a previous commit:
your current_version is legacy, explicitly without proof of the executed set.
An image without healthcheck also does not prove health. Change during collection,
missing service, unverified metadata, or differing reviews did not see success.

Official base, personalized review, published release, update request and
confirmation are separate states. The footer maintains the informed version and character
personalized next to the notice; administrative details show review,
date and discrepancies. The eligible release comparison uses the as-built basis, not
HEAD of the monitor, maintaining the image and kit comparison gates. Installation
custom requires reconciling patches before installing public images, either
in the order route and in the consumption of old orders by the host.

APP_VERSION alone does not overcome failure or rollback. A reinstallation of the same version
can overcome a failure when there is subsequent, complete, coherent and
of the services, corroborated by the version of the process that responds. One turn
confirmed for the previous version keeps its explanation. Request successful without
confirmation continues to be requested, subject to the native window, never proof of execution.
Nothing grants the app Docker, extends privileges, or creates parallel monitor/logging.
