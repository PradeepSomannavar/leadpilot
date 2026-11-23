# ADR-0001 — DeskcommCRM Packaging and Distribution

- **Status:** accepted
- **Data:** 2026-08-13
- **Contexto medido em:** `f9abedd0` (`main`)
- **Lei decorrente:** [`docs/doctrine/packaging.md`](../doctrine/packaging.md)

> **Numbering note.** This is the first ADR as a standalone file in the repo. There is already a
> sequência `ADR-01`…`ADR-12` **dentro** de `docs/specs/09-spec-frontend-backend-integration.md`,
> restrita a decisões de frontend e citada por número em outras specs. Os arquivos de
> `docs/adr/` usam **quatro dígitos** (`ADR-0001`) justamente para não colidir com aquela
> numeração. Se um dia as duas sequências se unificarem, esta é a que se renumera.

---

## Context

DeskcommCRM is distributed as self-hosted software: monetization comes from selling a VPS with the
system installed, and the installer's experience **is** the product. This makes the distributed artifact —
imagem, compose, kit — parte do contrato, não detalhe de infraestrutura.

An external packaging consultancy concluded that "the packaging architecture does not exist yet."
Repository investigation showed the opposite: it has existed since 2026-07-02, with
258 execuções do workflow de publicação e 4 releases. O que faltava não era o pipeline — era a
**regra** que decide o que entra nele, e um gate que a exerça.

The external diagnosis also contained material errors, listed in §Corrected Errors, and missed the
most costly defect, which was the actual reason for writing this doctrine.

## Decisions

### D1 — O namespace é `ghcr.io/melgarafael/*`. Não migramos para uma org.

**Chosen because** this is the namespace CI already publishes to (`IMAGE_NAME: ${{ github.repository }}`),
que o compose já consome, e — decisivo — que está **gravado no `.env` de cada cliente
instalado**, por `install.sh` e por `update.sh`, como string literal.

Changing namespaces is not a repository rename: it invalidates `APP_IMAGE` across the fleet. The
`update.sh` que já está no disco dessas VPS continuaria montando o namespace antigo
(a string do namespace está no script que já está no disco dela), e nenhuma receberia a
mudança que as consertaria — o clássico problema de atualizar o atualizador.

**Measured cost of a future migration:** the namespace is in one constant
(`IMG_NS` em `hostgator-setup-kit/_common.sh`), mais o default de cada serviço em
`docker-compose.prod.yml`, mais `.env.hostgator.example` e os docs — **mais** o `.env` de cada
instalação viva, que é a parte que nenhum commit alcança. A consistência interna é vigiada por
`tests/unit/namespace-das-imagens.test.ts`; no CI, a âncora externa em
`tests/unit/namespace-das-imagens-runtime-owner.test.ts` compara o dono de `IMG_NS` com
`GITHUB_REPOSITORY_OWNER`, valor do runner que não vem do checkout do PR. Desde 18/09/2026 o
primeiro defere ao segundo: numa corrida **interna a um fork** ele não cobra o namespace
(decisão do dono, opção (a) — um fork que publica as próprias imagens não é defeito nosso),
e contra o upstream cobra como antes. Régua para reconferir antes de citar este parágrafo:
`grep -rln "ghcr.io/melgarafael" --exclude-dir=node_modules .`

**We would reconsider if:** the project gained maintainers who need to publish without
credencial pessoal, ou o repositório mudar de dono. Nesse caso a migração é **aditiva**:
publicar nos dois namespaces por pelo menos uma minor, `update.sh` reescrevendo `APP_IMAGE`
sozinho, e o namespace antigo mantido até o parque ter migrado — nunca um corte seco.

### D2 — Packages and the question each answers

| Package | Pergunta | Status |
|---|---|---|
| `deskcommcrm` | "o que a pessoa instala?" | existe desde 2026-07-02 |
| `deskcomm-worker` | "o que roda 24/7 fora do request?" | **criado aqui** |
| `deskcomm-scheduler` | "o que dispara os crons?" | **criado aqui** |

Os três passam no teste de fronteira: consumidor distinto (contêiner próprio), topologia de
execução própria (long-running, cron, request/response), e custo de build que hoje cai no
cliente. O ciclo de release é **acoplado** — os três sobem juntos, com a mesma tag —, porque
compartilham o mesmo repositório e a mesma migração de banco; versioná-los independentemente
criaria matriz de compatibilidade sem consumidor para ela.

### D3 — Publish `deskcomm-worker`; do not merge it into the app image

O worker roda TypeScript direto via `tsx` (`workers/agent-worker/main.ts`), enquanto a imagem
do app é um `.next/standalone` — que não contém `tsx` nem o fonte TS.

**Rejected alternative:** merge both into one image with different `command:` values. This would require
compilar o worker (tsup/esbuild) e embutir o bundle no standalone — mudança de código real
num caminho crítico, para economizar uma imagem. **Publicar o que já existe é a menor mudança
que resolve**, e o `Dockerfile.worker` continua exatamente como está.

**We would reconsider if:** the worker image size became a real operational problem
(hoje ela carrega devDeps porque `tsx` precisa), ou se aparecer um segundo worker — aí o
bundle compilado passa a se pagar.

### D4 — Create `stable`; do not change the meaning of `latest`

`latest` neste projeto aponta para o **topo da `main`**, não para a última release. O nome cria
uma expectativa que a configuração não cumpre, e instalação fresca herdava isso.

A regra `enable={{is_default_branch}}` sozinha nem entregava isso: ela é verdadeira também num
push de tag, então toda release movia `latest` junto e o canal oscilava entre os dois
significados. O workflow passou a prendê-lo a `ref_type == 'branch'`.

**Alternativa descartada:** redefinir `latest` como a última release. Seria mais correto
semanticamente e **quebraria em produção**: quem hoje roda o topo da `main` sofreria um
downgrade silencioso no próximo `up -d`, com app antigo sobre banco já migrado. Preferimos um
nome imperfeito a um downgrade automático.

Então `stable` é criado para nomear a última release, e a instalação de cliente não usa
nenhum dos dois: usa o número da versão (invariante 3).

### D5 — `pull_policy` follows tag mutability

Medido: com `always` e o registry sem responder para aquela referência, o `up -d` falha e o
contêiner **não sobe**, mesmo com a imagem no disco. Com `missing`, sobe.

Como a instalação passa a nascer pinada numa tag imutável, `always` deixa de proteger de
qualquer coisa e passa a acoplar a disponibilidade do CRM do cliente à disponibilidade do
GHCR. Instalação pinada grava `missing`; canal móvel continua `always`.

### D6 — What was deliberately rejected

| Recusado | Por quê | Reconsideraríamos se |
|---|---|---|
| **Republicar WAHA / WAHA Plus** | licenciado; redistribuir binário de terceiro numa imagem nossa é passivo jurídico sobre a dependência mais crítica do produto | nunca, enquanto a licença for essa |
| **Republicar Redis, Caddy, `srh`, `postgres`** | não agregam nada; upstream referenciado com tag fixa é estritamente melhor | se algum deles for abandonado e precisarmos manter um fork |
| **`deskcomm-base`** | o build pesado do Next não se resolve com imagem base — resolve-se com cache do buildx no CI, que já está ligado (`cache-from: type=gha`). O único candidato a compartilhar seria `ffmpeg`, e não paga a indireção | 3+ imagens nossas passarem a compartilhar as mesmas deps de sistema |
| **`deskcomm-migrate` one-shot** | a consultoria o propôs para substituir `supabase db push` na máquina do implementador — fluxo que **não existe** neste projeto. `install.sh` e `update.sh` já aplicam `supabase/baseline.sql` via `postgres:17-alpine` efêmero, dentro da VPS, sem CLI e sem participação humana. Seria um package resolvendo um problema que já está resolvido | o baseline deixar de ser aplicável por psql puro |
| **Migrar de namespace** | ver D1 | ver D1 |
| **Trocar `latest` de significado** | ver D4 | nunca sem uma major e um caminho de migração |

## Consequences

**We gain:** the fleet stops running frozen worker code; each installation's version
vira nomeável e observável; e a atualização vira ato reversível por uma linha do `.env`.

**Ainda não ganhamos:** o gate da imagem só reprova merge depois que `imagens-ok` entrar na
branch protection — o que não pode acontecer antes deste trabalho estar na `main`, sob pena de
travar todos os PRs abertos. Enquanto isso, o job roda em PR e informa, mas não bloqueia.

**We pay:** three images to publish instead of one (same CI run, no process
processo); e uma regra a mais no DoD.

**We assume:** version-tag immutability is a **process** guarantee, not a
configuração — o GHCR não a impõe. Se isso virar problema, o conserto é habilitar a proteção
no registry, não mudar a doutrina.

## Errors corrected in the external diagnosis

Registrados porque a consultoria foi feita sem acesso a `.github/workflows/` e ao histórico, e
porque um diagnóstico errado que sobrevive vira premissa de decisões futuras.

| Alegação | O que a medição mostrou |
|---|---|
| "o `Packages` do repo está vazio" | 10 tags publicadas e públicas; `tags/list` anônimo responde, manifest de `latest` = 200. Provável causa do erro: `gh api users/…/packages` devolve **403** sem escopo `read:packages` — instrumento cego lido como ausência |
| "o compose aponta para `ghcr.io/deskcommcrm/deskcommcrm`" | aponta para `ghcr.io/melgarafael/deskcommcrm`. A org `deskcommcrm` não existe (404). A string aparecia num `git clone` de `docs/deploy-selfhost/README.md` — link quebrado, corrigido aqui |
| "não há workflow de publish" | existe desde 2026-07-02; 258 runs, 252 verdes |
| "falta `LABEL` OCI, o package fica órfão" | premissa certa, consequência errada: o `metadata-action` injeta os labels no push, e a imagem publicada traz `image.source` correto. O package está vinculado ao repo |
| "instalação exige 4 GB e 4–34 min de build" | o app não builda: `install.sh` faz `dc pull`. Os 4 GB são de operação. "4–34 min" não existe no repo |
| "`update` usa `supabase db push` com a CLI do implementador" | zero invocações do CLI Supabase no kit; o schema é aplicado por psql efêmero dentro da VPS |
| "`latest` + `always` troca versão num restart" | medido: `docker compose restart` preserva contêiner e image ID. O gatilho real é `up -d` — e o repo já documentava esse modo de falha em `_common.sh:294-299` |

**O que a consultoria não viu, e era o defeito mais caro:** o serviço `worker` não tinha
`image:`, só `build:`. Era construído na VPS de todo cliente e **nunca atualizado** por
nenhum `update.sh` — congelando o runtime do agente de IA no código do dia da instalação.
É o invariante 1 da doutrina.
