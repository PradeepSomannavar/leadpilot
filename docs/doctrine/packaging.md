# Packing and Distribution Doctrine

> Architecture law for everything that runs on the disk of whoever installed DeskcommCRM: images,
> composes, tags and the installation kit. Complement [`sistema-vivo.md`](./sistema-vivo.md) —
> it's not an aspiration, it's an acceptance criterion. Tied to item 15 of the Definition of Done
> (`CLAUDE.md`).

This is the **law**. The deployment operational procedure lives in
[`../runbooks/deploy.md`](../runbooks/deploy.md); structural decisions and what was
declined, at [`../adr/0001-packaging-e-distribuicao.md`](../adr/0001-packaging-e-distribuicao.md).
When changing an invariant here, update both in the same session.

| If you want… | Go to |
|---|---|
| know if your change needs to become a published image | §The 8 invariants, nº 1 |
| choose the tag that a client installation consumes | §Channel policy |
| release a version | §Release checklist |
| understand why the namespace is `melgarafael` and not an org | o ADR |

---

## The root principle

**The artifact that the person installs is the product. The repository is the recipe.**

The distinction is not philosophical — it decides where the cost falls. Every part of the system is either
**built once, by us, on CI**, or **built every time, by each client, on VPS
his**. The second option transfers a cost to the buyer that is ours: installation time,
RAM, risk of OOM in the middle of the first contact with the product — and, worst of all, the
possibility that two installations of "the same version" are running different code.

This leads to the question that classifies any new piece:

> *"When this changes, who pays for the build?"*

If the answer is "the customer", the piece is wrong and becomes a published image.

### The two artifact families

| | **Our** | **Upstream** |
|---|---|---|
| Exemplos | `deskcommcrm`, `deskcomm-worker`, `deskcomm-scheduler`, `deskcomm-voice-agent` | WAHA, Redis, Caddy, `serverless-redis-http`, `postgres` |
| Who builds | our CI, once per version | third party, beyond our control |
| What we do | we publish with origin and version | **referenced with pinned tag** (see caveat) |
| What we **never** do | publish from a dev's machine | republish, package or copy |
| If it breaks | it's our bug, with forward-fix | is a supplier incident, with exhaust pin |

**Measurement caveat:** `redis:7-alpine` and `caddy:2-alpine` float within the major — both
moved into the Docker Hub in 2026. They are infrastructure dependencies with no business state, and
the cost of bumping them with each release is not paid today; item 4 of the checklist calls for them to be revisited.
`waha` and `srh` — which play WhatsApp and rate limit — are actually pinned (exact tag and
digestion). The gate fails the missing tag or `:latest`, not the floating major.

**No upstream piece becomes our image.** Not because of laziness: WAHA Plus is licensed, and
redistributing third party binary within our image is a legal liability in a
critical dependency. Reference, never copy — and the rule applies to everyone, not just the licensed one,
because the exception is what erases the rule.

---

## The 8 invariants (verifiable)

### 1. No production services build on the customer's machine

Every `docker-compose.prod.yml` service declares `image:` pointing to an image
published. `build:` may exist **next door** — as an escape route for those who want to compile
—, never alone.

```yaml
# ERRADO — o cliente paga o build, e o update nunca o alcança
worker:
  build: { context: ., dockerfile: Dockerfile.worker }

# CERTO — imagem publicada; o build fica ao lado, como escape
worker:
  image: ${WORKER_IMAGE:-ghcr.io/melgarafael/deskcomm-worker:stable}
  build: { context: ., dockerfile: Dockerfile.worker }
```

- **Why:** a `build:`-only service is invisible to `docker compose pull` ("Skipped — No
image to be pulled") and immune to `up -d` without `--build`. It's not just expensive to install: it
**never updated**. Freezes on the code of the day of installation and goes through all
subsequent updates without anyone noticing.
- **Real anti-example (the defect that gave rise to this doctrine):** the service `worker` — which is the
runtime of the AI agent, and the only consumer of `ai_agent.dispatch_requested`, since
`app/api/v1/cron/agent-dispatcher` is permanent no-op — there was no `image:`. All installation
ran `pnpm install --frozen-lockfile` of 82 packages on the customer's VPS, and none
`update.sh` never rebuilt it. The product's title feature was the only piece that did not
received correction. Meanwhile, `CLAUDE.md` stated *"the normal path doesn't build anything
on VPS"* — true for the app, false for the product.
- **Verification:** `tests/unit/packaging-artefato-do-cliente.test.ts` fails service
`docker-compose.prod.yml` with `build:` and without `image:`.

### 2. Publication is an act of the IC, and carries origin

Our image only exists if it came from `.github/workflows/publish-image.yml`. She carries the labels
OCI — at least `source`, `revision`, `version`, `licenses` — and is built for `linux/amd64` and `linux/arm64`.

- **Why:** two different reasons. **(a) Architecture:** a local `docker build` can produce
image for the wrong platform; CI publishes linux/amd64 and linux/arm64 manifests and tests them
in native runners, before any client reaches `up -d`. **(b)
  Rastreabilidade:** without `org.opencontainers.image.revision` there is no answer to "that
code is running on this client?", and support becomes guesswork.
- **Check:** job **`imagens-ok`** of `publish-image.yml` fails when any
of the four images does not build. It exists because the array generates one check name per image;
Requiring individual names would let a new image slip through the gate silently. The promotion
of `stable` also requires the index AMD64 and ARM64 of the four images, and the PR goes up the
voice-agent in native runner. The fixed ref of the Supabase single-server is checked when
it changes (`preflight_supabase_da_ref`), not in the promotion: a network or upstream failure
There he would hold everyone's release. A manifest proves distribution, not actual calling.

  > **Enabled.** `imagens-ok` **is** required check from `main`. Measured on 2026-08-14:
  >
  > ```console
  > $ gh api repos/melgarafael/DeskcommCRM/branches/main/protection \
  >     --jq '.required_status_checks.contexts|join(", ")'
  > verify, build-and-size, invariants, e2e, imagens-ok
  > ```
  >
  > This paragraph has already said the two wrong things, in order: first it stated in the present tense
  > that the check was mandatory when it wasn't, later — corrected — he stated that "it still hasn't
  > is" and **continued to state this after activation**, which happened on the same day.
  > second error is the most instructive: the text was written *knowing* that activation was the
  > next step, and no one comes back to exchange "not yet" for "already". **Note
  > pending is a debt with a due date and no collector.** Anyone who reads any of the
  > two versions measure against the wrong ruler — double-check the source with the command above.
  >
  > The activation roadmap, with checks at each step, is in progress
  > [`../runbooks/ativar-packaging.md`](../runbooks/ativar-packaging.md).

  The gate matters because it has already failed: on 2026-08-12 a bump of `next` passed through the four
  mandatory and broke the image build at `main`, because the `next build` inside the
  Dockerfile doesn't see `tests/` (`.dockerignore`) and next 16.3 started to typecheck the
  `*.test.ts` placed. **The artifact that the self-hoster installs was the only one without a gate.**

### 3. Client installation never points to mobile tag

`install.sh` and `update.sh` write to the client's `.env` a **version tag** (`1.2.1`), never
`latest`, `main` or `stable`.

Two exceptions, both deliberate and both with on-screen warning — why fail closed here
would be to refuse to install because you cannot resolve a number:

1. **Legacy AMD64 no network or no tag on remote** may fall to `latest` with warning to
   recovery. When installing/upgrading ARM64 new, the absence of numerical release and
   compatible manifest **decline before changing** installation: emulation and local build
   they are not silent exits. Don't confuse legacy fallback with the Oracle path.
2. **Whoever fills out `.env` by hand** from the template receives `stable` — the safe floor
   for those who are not going to do the interview. `--yes` with the template preserves this value.

What **no** path does is pin a version without first checking that the four images
exist there: the git tag is born minutes before the images, and `deskcomm-worker:1.2.1` never
will exist because v1.2.1 predates the creation of this package.

At `linux/arm64`, the kit checks the four proper images **and the effective WAHA** before
from backup/checkout/bank. On the single-server, discover the services of the official ref
fixed from Supabase and probes each image on the platform, without assuming static counting.
WAHA Plus/customized remains the decision of whoever operates it. For a first upgrade
made from old kit, use `preflight-upgrade.sh` of target release before
from the old updater; the procedure is in the [Oracle runbook](../runbooks/oracle-arm64.md).

- **Why:** three consequences of a single cause. **(a)** Client version stops changing
  by accident — a `up -d` run by hand weeks later doesn't change the app under the bench. **(b)**
  Updating becomes a **deliberate and reversible act**: going back is rewriting a line from `.env`.
  **(c)** Support now has an exact answer to "which version are you running?" — today,
  two "no latest" installations made in different months run different code, and the issue
  #184 arrived describing the environment as *"latest on 06/08/2026"*, which is the admission of
  that the version was not nameable.
- **The specific pitfall of this project:** `latest` here **doesn't** mean "latest release" —
  means **top of `main`**. A fresh install on `:latest` receives unreleased code.
  This reverses the expectation that the name creates, and is the reason the `stable` channel exists
  (§Channel policy).

  The rule `enable={{is_default_branch}}` of `metadata-action`, alone, **doesn't** deliver this:
  it is also true in a tag push, so every release moves `latest` together and the channel
  oscillated between the two meanings. The workflow traps `latest` to `ref_type == 'branch'`.
- **Verification:** two, because there are two different paths and the first one passed green through
  months without any. `hostgator-setup-kit/test-validators.sh` runs the `install.sh` for real
against a local remote with known tags and charges the `.env` pinned on the largest of them (the order
alphabetical order would choose `v1.9.0` over `v1.10.0` — an error that would only appear in the tenth release).
`tests/shell/update-guard.test.sh` proves that `update.sh` records the **four** images in
same version, at `.env`, without duplicating key.

### 4. Version tag is immutable; channel is mobile

`vX.Y.Z` (and the image `X.Y.Z`) points to a **forever** digest. Republishing a version is
prohibited — correct with `X.Y.Z+1`. Only `latest`, `main`, `stable` and `X.Y` move.

- **Why:** the immutability of the tag is what makes pinning invariant 3 a guarantee in
instead of hope. If `1.2.1` can be rewritten, every "pinned" client remains exposed
— only now with a false sense of control, which is worse than no control.
- **Check:** workflow publishes `type=semver` only from tag `v*`, and git tag does not
resurfaces. The known debt: GHCR does not impose immutability by configuration — the
warranty is process, and therefore the release checklist prohibits number reuse.

### 5. `pull_policy` acompanha a mutabilidade da tag

Immutable tag → `missing`. Mobile tag → `always`.

- **Why:** measured, not deducted. With `pull_policy: always` and the registry unavailable
**for that reference**, `docker compose up -d` **fails and the container does not go up** —
even with the image already present on the disk:

  ```console
  $ docker compose up -d      # pull_policy: always, imagem só local
   t Error failed to resolve reference "…:1.0.0": not found
  --> container rodando?           (vazio)

  $ docker compose up -d      # pull_policy: missing, mesma imagem
   Container polmissing-t-1  Started
  --> container rodando? running
  ```

With mobile tag, `always` is what makes the channel mean something. With immutable tag, it
doesn’t protect against anything — it just ties the availability of a paid customer’s CRM to
availability of GHCR, throughout `up -d`. `update.sh` doesn't depend on that: it pulls
explicitly with `dc pull` before going up.
- **Verification:** `tests/shell/update-guard.test.sh` proves that pinned installation records
  `APP_PULL_POLICY=missing`.

### 6. Version bump does not require manual editing of `.env`

A new version builds on the `.env` that the customer already has. New variable is born **optional, with
default that preserves the previous behavior**; if it needs to exist, whoever adds it is the
`update.sh`, not the user.

- **Why:** the VPS operator is a layman based on the product's premise. "Edit `.env` before
update" is an instruction that half of the park does not execute and the other half executes incorrectly
— and the failure mode is the app not going up after an update that has already affected the database.
- **Structural anti-example:** production compose has variables without fallback — to
see which ones, `grep -oE '\$\{[A-Z0-9_]+\}' docker-compose.prod.yml | sort -u`. Measured: Compose **doesn't** crash when they
missing — replace with empty string, notify `stderr` and go up. `DOMAIN: ""` and
`WAHA_API_KEY: "sha512:"` break at runtime, after `up -d`, silently. Fail
Late and dumb is worse than failing early.
- **Check:** every new variable goes into `.env.example` **and** into `lib/env.ts` with
default insurance (already charged to DoD); change that requires a new key in the installation `.env`
existing only enters with `update.sh` knowing how to add it.

### 7. The version that runs is visible from the outside

`GET /api/v1/health` responds to the actual version of the running image.

> **Valid from the next release.** No images already published load
> `APP_VERSION` — medido: `docker run --rm ghcr.io/melgarafael/deskcommcrm:1.2.1 node -e
> 'console.log(process.env.APP_VERSION)'` → `undefined`. Todo o parque instalado hoje
> replies `desconhecido`, which is the honest answer and why fallback is no longer
> a plausible number. Item 9 of the release checklist fails against 1.2.1 on purpose.

- **Why:** is the closure of the loop of invariants 2 and 3. Provenance without observability only
serves those who have access to the registry; support needs the answer from the installation.
- **Real anti-example:** the field already existed and **lied**. `app/api/v1/health/route.ts` lia
`process.env.npm_package_version ?? "0.1.0"`, and under `CMD ["node","server.js"]` this variable
is `undefined` — it only exists when the process is born from a `npm`/`pnpm run`. All
world installation reported `0.1.0`. A field that confidently answers the wrong value is
worse than a missing field: it turns off the question.
- **Verification:** `tests/unit/packaging-artefato-do-cliente.test.ts` proves that the version comes
from `APP_VERSION` (injected into the build via `ARG`) and deprecates the return to `npm_package_version`.
Measured in the real app: with `APP_VERSION=9.9.9-teste` the endpoint responds `9.9.9-teste`; without her,
`desconhecido` — never a plausible number.

### 8. One installation, one owner — the Docker project is not shared

Only the tree that created the containers can update them. A second copy of the repo in
The same VPS **refuses** to move, and says why.

- **Why:** `docker compose` derives the project name from the *basename* of the directory.
`/root/DeskcommCRM` and `/root/apagar6/DeskcommCRM` both saw `deskcommcrm` — one
set of containers only, two different `.env`. Each `up -d` recreates the park with the
credentials of your tree, and the other starts talking to services that don't recognize it.
- **Real anti-example (measured, 2026-08):** cron ran the `agent.sh` of the two trees
every 5 minutes. On 21/08 13:30 the test copy recreated the WAHA container with the key
her; at 14:47 the app was recreated from the production tree, with another one. Result: **three
days** with `waha_create_401` on every call — no WhatsApp number connected — and the
sessions dropping with each recreation. The same happened with `srh`, who got the token from
wrong tree and dropped the rate limit (`GET /api/v1/health` → `redis: down, http_401`).
- **Why `flock` wasn't enough:** it locks by **directory** (`$PROJECT_DIR/.update.lock`),
and the two trees take different locks while competing for the same containers. The lock
it has to be because of what they actually share — the Docker project.
- **How to detect:** the label `com.docker.compose.project.working_dir`, which every container
from compose loads, names the tree that created it.

  ```bash
  docker ps -a --filter "label=com.docker.compose.project=$(basename "$PWD" | tr 'A-Z' 'a-z')" \
    --format '{{.Names}} => {{.Label "com.docker.compose.project.working_dir"}}'
  ```

- **Escape:** `DESKCOMM_ASSUMIR_PROJETO=1` takes over the park on purpose. It exists for
installation that **actually changed folders**; is explicit because assuming by mistake is the
defect that the guard exists to prevent. An alien tree that **is no longer on the disc**
It doesn't count as a rival — otherwise the guard would be born red in the face of someone who only moved the installation.
- **Actual anti-example #2 — the INSTALLATION, not the upgrade (measured, 2026-08-24):** o
invariant was valid for those *updating* and not valid for those *installing*. `agent.sh` and
`update.sh` called the guard; the `install.sh` doesn't — it's standalone on purpose (it runs
before the clone) and had its own port scanning, which only asked for the **name of the
project**. As the name clashes precisely between sister copies, the installer of a class in
`/root/apagar7/DeskcommCRM` concluded "it's the re-execution" upon seeing the Caddy of
`/root/DeskcommCRM`, climbed on top and changed the production bench. The symptom that arrived
first was "my password stopped working" — the account is different at the other database —, which
sends the investigation the wrong way for hours. **The same project name is not
  identidade: only the tree is.**
- **Check:** `tests/shell/dono-do-projeto.test.sh` (at `pnpm test:shell`) — covers
clean park, own park, someone else's park, **mixed** park (the measured case), folder
moved, the escape, and the **three** call sites — `agent.sh`, `update.sh`, and `install.sh`.

In `install.sh` there are TWO mechanisms, and the distinction matters because one of them has scope
  parcial:

  1. **`recusar_projeto_de_outra_arvore`, right after `PROJECT_DIR`** — ALWAYS applies,
because it asks for the project's CONTAINERS, not the proxy. It's what closes the class.
  2. **The sister copy panel at `decide_proxy`** — better diagnosis (name both
folders and teaches `update.sh`), but is only achieved when the brother is the OWNER of the doors
80/443 **and** `REVERSE_PROXY` is empty in `.env`.

Measured with the fake VPS harness, three inputs where only mechanism 1 takes: VPS with
Panel Traefik (Coolify/Hostinger), where `decide_proxy` leaves `traefik` before
compare tree; folder that has already completed an installation, because `install.sh` itself
writes `REVERSE_PROXY` to `.env` (:1413) and in the next round the `if [ -z … ]` is false — the
installer turned off the guard himself; and ports 80/443 free, where the decision is
`caddy` in the first line. In all three, `docker compose … up -d` climbed over the park
production with the `.env` of the new folder.

  Cobertura: `tests/shell/dono-do-projeto.test.sh` arrests the three call sites and ORDER in
`install.sh` (the guard before config collection — refuse after booting seven
answers is to make the person work to hear "no"). Sabotaging just the call
`install.sh`: 2 failures, both expected. The "install from a SIBLING COPY" integration in
  `hostgator-setup-kit/test-validators.sh` runs the entire installer against a `docker`
double — because a rule-only test turns green while the call site fails to pass the
tree (measured: sabotaging only the call, the case of `decide_proxy` follows ✓ and only the
integration fails).

**The escape is ENVIRONMENT variable, not line in `.env`** — `DESKCOMM_ASSUMIR_PROJETO=1
  bash install.sh`. In `install.sh` the guard runs before `.env` is loaded, then
writing it to the file doesn't turn off anything (measured: blocks the same). It's the same way as
  outros dois call sites.

- **Single-server mode (the kit operates Supabase on the VPS itself):** Supabase is a SECOND
  project Docker, and the rule applies to it too. The official compose sets `name: supabase` and
  `container_name` (supabase-db, supabase-envoy…); the kit override removes them and the project becomes
  calls `<projeto do CRM>-supabase`, with its own private network. `install-single-server.sh`
  rotate both guards (CRM and Supabase, `recusar_supabase_de_outra_arvore`) before downloading
  or climb anything, and `update.sh` rotates Supabase. Covered by
  `tests/shell/single-server-operacao.test.sh`, which also resolves the override with
  `docker compose config` (zero `container_name`, only the gateway port, in loopback).

---

## Channel policy

| Tag | Who consumes | Move? | `pull_policy` | What does it mean |
|---|---|---|---|---|
| `1.2.1` | **all client installation** | **no** | `missing` | one release, forever |
| `1.2` | no one installs | yes | — | patch testing convenience |
| `stable` | implementer validating before updating clients | yes | `always` | the **last release** published |
| `latest` | showcase, evaluation, who follows the project | yes | `always` | **top of `main`** — unreleased code |
| `main` | maintainer and CI | yes | `always` | identical to `latest`, explicit name |

**The golden rule:** *installation that someone paid for points to version number. Point.*

It exists because the revenue model is the sale of the VPS with the system installed — whoever installs it
for a client it responds to what runs there. A mobile channel transfers the decision of "when
update" to chance: a reboot, a maintenance `up -d`, a power outage. None
of these events is a moment when someone chose to take the risk of a new version, and
none of them warn you when it goes wrong. The customer finds out over the phone.

**`latest` is not the stable channel, despite the name.** That's the catch with this configuration: it
follow `main`. `stable` exists to name what people *think* `latest` is. And
`latest` **does not change its meaning** — changing it would make customers who currently consume it suffer a
silent downgrade in the next `up -d`, with old database app already migrated.

---

## Backwards compatibility — the contract with those who already installed

A version bump **may** require the VPS operator to:

- run `update.sh` (or click "Update now" on the screen);
- for the VPS to reach GHCR and Supabase during the update.

A version bump **cannot** require:

- edit `.env`, compose or any file at hand;
- reinstall, recreate volume, or start over from scratch;
- that the operator knows what an image, a tag or a registry is;
- image namespace migration — namespace is written to `.env` on every client
  installed; changing it is breaking change and only fits in a major, with `update.sh` migrating
  alone and the old namespace publishing in parallel during the transition.

**Changes that do not fit these rules are not included: they become an issue with the migration plan.**

---

## Release checklist

The cut and tag are generated by CI from the release PR, as per
[`versionamento.md`](versionamento.md). **Do not** execute `git tag` or
`gh release create` manually to publish this change.

Verifiable, in order. No item is “check if everything is ok”.

The registry probe comes first because items 3 and 6 depend on it — and because `curl` raw in
GHCR responds **401**, which does not contain the version sought and would therefore be read as approval
by item 3. A gate that approves due to an authentication error is worse than no gate at all:

```bash
# Cole no shell antes de começar. Funciona anonimamente (o pacote é público).
ghcr_status() {   # $1=imagem  $2=tag  → 200 existe | 404 não existe | 403 pacote privado
  local t
  t=$(curl -s "https://ghcr.io/token?scope=repository:melgarafael/$1:pull&service=ghcr.io" \
      | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
  curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $t" \
    -H 'Accept: application/vnd.oci.image.index.v1+json' \
    "https://ghcr.io/v2/melgarafael/$1/manifests/$2"
}
```

**403 is not "does not exist": it is a PRIVATE package.** Every package newly created in GHCR is born private,
and public repository doesn't change that. As long as it is not made public in hand (Package settings
→ visibility), the `docker compose pull` of **every VPS** is denied — and, like the `pull` of a
service with `image:` fails the entire operation, the update dies after `git checkout` and
from the database. It is the step that most hinders the debut of a new image.

```
[ ] 1. CHANGELOG.md tem a seção da versão, com o que muda para quem já instalou
[ ] 2. Nenhuma variável nova é obrigatória sem default (grep no diff de .env.example)
[ ] 3. O número da versão NUNCA foi publicado antes:
       git tag --list 'vX.Y.Z'                     → vazio
       ghcr_status deskcommcrm X.Y.Z               → 404
[ ] 4. Os pins upstream foram revisitados: `waha`, `srh`, `redis`, `caddy`, `postgres`.
       Bumpar ou confirmar que ficam — congelar sem revisar é como o `srh` ficou
       três versões atrás sem ninguém decidir isso
[ ] 5. PR de release aprovado e merged na `main`; o CI cria `vX.Y.Z` a partir
       desse commit, conforme `docs/doctrine/versionamento.md`
[ ] 6. O run de publicação ficou verde:
       gh run list --workflow=publish-image.yml --limit 3
[ ] 7. As QUATRO imagens existem E são públicas nesta versão, com AMD64 e ARM64:
       for i in deskcommcrm deskcomm-worker deskcomm-scheduler deskcomm-voice-agent; do
         echo "$i: $(ghcr_status $i X.Y.Z)"; done      → 200 nas quatro
       Para cada uma, `docker buildx imagetools inspect` deve listar as duas plataformas.
       403 em alguma? Torne o pacote público ANTES de seguir
[ ] 8. A imagem reporta a versão certa:
       docker run --rm ghcr.io/melgarafael/deskcommcrm:X.Y.Z \
         node -e 'console.log(process.env.APP_VERSION)'   → X.Y.Z
[ ] 9. O workflow de release gerou a GitHub Release e o CHANGELOG da versão;
       não crie uma segunda release manualmente
[ ] 10. SÓ AGORA: `stable` e X.Y.Z são o MESMO digest, nas quatro imagens:
        for i in deskcommcrm deskcomm-worker deskcomm-scheduler deskcomm-voice-agent; do
          for t in X.Y.Z stable; do
            echo -n "$i:$t "; docker buildx imagetools inspect \
              ghcr.io/melgarafael/$i:$t --format '{{.Manifest.Digest}}'; done; done
        → o par de cada imagem tem que bater
        Não bateu? Alguma coisa republicou depois do push da tag. NÃO siga:
        um canal apontando para build diferente da versão é o invariante 3
        quebrado dentro de casa.
[ ] 11. Apagar tags de branch dos quatro pacotes — `docs-doutrina-packaging` e
        qualquer outra que tenha nascido de um `workflow_dispatch` de ensaio.
        Tag de branch é artefato de trabalho: se ficar, vira canal órfão que
        alguém pina por engano achando que é release, e ela nunca mais se move.
        O registry já carrega uma dessas (`quebrada-teste`) como lembrete.

> **Por que a checagem de `stable` é o item 10 e não o 8.** Ela já foi o 8, antes do
> `gh release create` — e nessa ordem ela não provava nada. Medido na v1.3.0: o
> `release: published` estava ligado no workflow, `gh release create` disparou um
> segundo build do mesmo commit, e esse build **moveu `1.3.0` e `1.3`** sem mover
> `stable`. A conferência do item 8 tinha passado, verde e honesta, cinco minutos
> antes do ato que a invalidou. **Verificação que roda antes do passo que pode
> quebrá-la é verificação de nada.** O gatilho foi removido (guarda em
> `tests/unit/packaging-artefato-do-cliente.test.ts`), e a conferência foi para
> depois — cinto e suspensório, porque o próximo jeito de republicar uma tag ainda
> não foi inventado.

        EXIGE ESCOPO QUE O TOKEN PADRÃO DO `gh` NÃO TEM. Medido no corte da
        1.3.0: com `gist, read:org, repo, workflow` a API devolve 403 tanto para
        listar quanto para apagar versão de pacote. Antes de chegar aqui:
            gh auth refresh -h github.com -s read:packages,delete:packages
        Sem isso o item fica pendente e a tag de ensaio segue viva — foi o que
        aconteceu na 1.3.0. (Resolvido em 2026-08-14: as três versions foram
        apagadas e a tag responde 404 nos três pacotes. Apague a **version**, e
        só depois de conferir que ela não carrega OUTRA tag junto — no GHCR se
        apaga version, não tag, e uma version com `1.3.0` ao lado levaria a
        release embora.)
[ ] 12. Ensaio de atualização numa instalação real (não fresca): update.sh a partir da
        versão anterior, e o /api/v1/health responde X.Y.Z
```

Item 12 is the only one that requires VPS. It is not optional: updating is the way that **all
installed park** covers, and is the only one that the CI suite does not exercise.

---

## Enforcement

| Layer | Artifact | Guarantees |
|---|---|---|
| CI (mechanical) | `imagens-ok` in `publish-image.yml` | broken image **fails merge** — check from `main` is required. Measure before trusting: `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'` |
| CI (mechanical) | `tests/unit/packaging-artefato-do-cliente.test.ts` | `build:`-only service, upstream pin loose, `pull_policy` changed and version that lies disapprove |
| CI (mechanical) | `tests/shell/update-guard.test.sh` | update that does not pin the four images fails |
| CI (mechanical) | `hostgator-setup-kit/test-validators.sh` | installation born in mobile tag fails |
| Session Gate | item 15 of the Definition of Done (`CLAUDE.md`) | no image/compose/kit task closes without responding |
| Review | packaging block at `CONTRIBUTING.md` | external contributor knows the rule before the PR |
| Operation | `docs/runbooks/deploy.md` | the procedure reflects the law |

---

## Recorded decisions

**2026-08-13 — the namespace is `melgarafael`.** An external consultancy recommended creating
an org `deskcommcrm` and migrate, under the premise that compose pointed to an org
unlinked from the repo. The premise was false: compose always pointed to
`ghcr.io/melgarafael/deskcommcrm`, which is what the CI publishes and what is recorded in the `.env` of
every client installed. The string `deskcommcrm/deskcommcrm` existed in only one place — a URL
from `git clone` to `docs/deploy-selfhost/README.md`, which returned 404. The proportional repair
The defect was this line. Complete rationale in ADR.

**2026-08-13 — the RAM ruler is for operation, not for build.** The same consultancy argued
that publishing the image would drop the 4GB requirement to 2GB. 4 GB was never a cost
app build: The image is pre-built since 2026-07-02. They go out of **operation** — 7
containers, `mem_limit` totaling 2560m just between app+worker+waha, and ~150 MB per number of
WhatsApp conectado.

> **Correction dated 2026-08-14, and it is on our own ruler:** of the three installments above,
> two are measurements (containers and `mem_limit`) and the third — the ~150 MB per number — is
> **inherited** from `docs/research/reference-synthesis.md` (course summary WAHA), never measured
> in this project. It appears in seven documents that cite each other, which makes it seem
> confirmed by repetition. What **is** measured, in project production: the container `waha`
> integer at **304.5 MiB with a paired session**, versus `mem_limit` at 1280 MiB. That's not
> decomposes baseline and session, and doesn't change anything below — the 4 GB rule is the sum of the stack in
> operation, not WAHA alone. Detail at `docs/runbooks/deploy.md`.

Publishing the worker removes a `pnpm install` from the VPS; **does not change energy consumption
who operates**, and therefore does not change the recommended tier. The gain to communicate is reliability and
capacity — the installation can no longer fail due to memory in between, and the AI agent can now
receive update —, never plan savings.

**2026-08-13 — o limiar codificado continua em 3.500.000 KB.** `install.sh` avisa (amarelo,
non-fatal) below this value, and not at 4,000,000, because `MemTotal` is what is left after the
that the kernel reserves: a 4 GiB VPS reports ~4,012,000 KB and a decimal "4 GB" one reports
~3,735,000 KB. Cutting by 4,000,000 would accuse precisely those who just bought the plan
recommended, at the worst possible time. Covered by `hostgator-setup-kit/test-validators.sh`. The mode
single-server (`install-single-server.sh`) uses the SAME minimum, but refuses anything below it (runs the
Supabase integer on VPS) and recommends 8 GB; the equality of the two numbers is monitored by
`tests/shell/single-server-installer.test.sh`.
