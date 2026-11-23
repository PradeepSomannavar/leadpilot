# Preflight, item by item — what each line in `pre-voo.sh` means and what to do

The script measures; this page explains what to do with each result. The order reflects how
**often each item causes a PR to fail triage** (measured from August and September 2026 triage reports).

## A. What CI checks automatically (run before opening the PR)

| gate | command | common failures |
|---|---|---|
| `verify` | `pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell` | tipo, lint, canal nomeado fora de `lib/channels/`, teste unitário, kit |
| `invariants` | `pnpm test:db` (Docker) | baseline em modo install **e** update, RLS, RBAC, funções expostas |
| `build-and-size` | `pnpm build` | import quebrado, página que não compila |
| `e2e` | ver `receita-e2e-local.md` | spec nova órfã, tela quebrada |
| `imagens-ok` | (só no CI) as três imagens Docker constroem e o app **sobe** | `Dockerfile*`, `docker-compose*`, kit |

The list above goes stale: verify it with `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'`.
`pre-voo.sh` does this when `gh` is authenticated.

## B. What only triage checks (`pre-voo.sh` measures these)

### Stale branch and overlapping changes
`⚠ branch N commit(s) atrás` → `git fetch origin && git merge origin/main` (ou `--ff-only` sem
 commits próprios). CI measures the branch, not the merge (`strict=false`): green on a stale branch
não prova o que vai entrar. Sobreposição lista os arquivos onde o conflito vai nascer — mescle
agora, não na hora do PR.

**Merge conflict:** read both sides. The shared delimiter is the
partida; a resposta certa costuma ser a **combinação**, não um lado. Depois `pnpm typecheck` e a
suíte — e commite a resolução: resolução de merge vive no disco até o commit.

### New file outside product directories
Quase sempre é a instalação da pessoa vazando para o PR (`.env`, logo, compose editado, script
próprio). Se é do produto, mova para a pasta certa; se é seu, tire do commit (`git rm --cached`).

### Secret in the diff
Connection string com senha, chave `sk-ant-`/`sk-or-`, token `sbp_`, JWT, hash de senha. **Remova
e rotacione a chave** — histórico de git não esquece. Se já deu push, rotacione antes de qualquer
outra coisa.

### Installation branding or config in the diff
`DEFAULT_APP_NAME`, `APP_NAME=`, cor, URL do app, `.env`. A marca vive no banco
(`platform_branding`, `organizations.settings.branding`) e na tela Configurações › Marca; o `.env`
é semente. Editar a constante muda o produto para o mundo inteiro e a sua marca some no próximo
update. Receita: `docs/white-label.md`.

### New `console.log`
O `pnpm lint` só avisa (`no-console: warn`), então passa verde; a triagem reprova. Use
`lib/logger.ts`. Ver todos os avisos só dos seus arquivos:
`pnpm exec eslint --max-warnings=0 $(git diff --name-only origin/main...HEAD -- '*.ts' '*.tsx')`.

### Migration
The triple is indivisible: file in `supabase/migrations/`, **idempotent** appendix in
`supabase/baseline.sql` (`add column if not exists`, `create ... if not exists`,
`create or replace function`, `drop policy if exists` + `create policy`), linha `-- manifest: <o quê e por quê>` no cabeçalho do `.sql` (não no `MANIFEST.md`).
O kit self-host aplica **só o baseline** — migration sem apêndice não existe para quem instalou.

- `NNNN` e timestamp únicos contra a POPULAÇÃO da pergunta: a main do PRODUTO (o remoto que
  aponta para `melgarafael/DeskcommCRM`, com qualquer nome — num fork, `origin/main` é a main do
  fork) mais `refs/heads` e `refs/remotes`; os PRs abertos saem por fora, declarados, e quem os
  mede é `pnpm checar:colisao-de-migration` (issue #1273). O `NNNN` sai da posição do nome
  canônico (`^[0-9]{14}_([0-9]{4})_`), nunca de um `_NNNN_` do slug. Ao renumerar,
  troque o timestamp junto: renumerar só o `NNNN` é o que fabrica colisão de timestamp.
- Tabela tenant-aware: `organization_id uuid not null references organizations(id) on delete cascade`,
  `enable row level security`, policy `tenant_isolation_<tabela>_all` via `fn_user_org_ids()`, e a
  tabela entra na lista `TABLES` de `tests/invariants/rls-isolation.test.ts` — "RLS ligada" tem
  gate genérico; "policy certa" não.
- Função nova em `public`: `revoke execute on function ... from public, anon;` e `grant` só a quem
  precisa. São **duas** origens de `EXECUTE`; revogar uma só deixa a função exposta como RPC.
- Constraint nova: corrija os dados existentes **antes**, no mesmo apêndice — senão o `update.sh`
  de um clone com dados sujos quebra.
- Coluna com dado pessoal: acrescente à cascata de anonimização
  (`grep -n fn_lgpd_cascade_redact_contact supabase/baseline.sql`).
- Nunca edite migration já aplicada: forward-fix nova + mais um apêndice.

### Manually edited CHANGELOG
`## [1.x.y]` escrito à mão é **bloqueador**: o corte de release é automático e a seção manual já
quase publicou uma versão pelo merge de um PR. Remova; escreva um fragmento em `.changes/`.

### Fragment in `.changes/`
Only the **format** is gated (`pnpm release:conferir`); whether a fragment is needed is a human
decision. Rule: will the VPS operator notice the change? Then add a fragment. Use `exige_acao`
only when the operator must do something (for example, provide a new required variable — in which
case `install.sh` must prompt for it).

### New env var
Add it to both files (`.env.example` **and** `lib/env.ts`), with a default that does not break
existing installations. A new variable using `required(...)` needs an `exige_acao` fragment and an
installer prompt.

### Authority document changed
Reread **only** state claims in the section you changed ("required," "not yet," "N of
M," "today") and replace numbers with commands where possible: a corrected number will go stale
again; `run this to find out` will not. Do not search the entire repo.

### Missing test
Changed behavior without a test? Write a test that fails without your change. Then
**commite e sabote**: reverta só a linha do conserto (nunca o commit), preveja quantos casos caem
e quais, rode, confira, restaure. Molde de teste: qualquer `tests/unit/*.test.ts` recente — cabeçalho
com o defeito que motivou, guarda de vacuidade, asserção no valor (não na presença).

### Acceptance case involving an AI agent
Todo caso de aceite que atravessa o agente **vem em par** com a medição direta da ferramenta, com
o **mesmo texto cru** — não é "além de", é "junto de", e **o par é a unidade**: um lado sozinho não
diz o que foi medido. Meça os dois (pela tela, pelo agente; e pela ferramenta chamada direto), leve
as duas medições no PR, e o caso só vale como prova quando as duas **concordam**. Verde do
agente com vermelho da ferramenta significa que você mediu a capacidade do modelo de compensar a
ferramenta, e o defeito continua onde estava — foi o que aconteceu com `"quero 2 iphone 15"` (#476),
que passou por uma bateria que o esperava reprovar. Lei em
[`docs/doctrine/prova-em-par.md`](../../../../docs/doctrine/prova-em-par.md). O par **não**
substitui a prova pela tela.

### New e2e spec
Entra em `SPECS_PARTE_N` do `.github/workflows/e2e.yml`, ou em `FORA_DO_CI` **com o motivo escrito**
(`grep -ciE "waha|resend|nuvemshop|redis" <spec>` diz se ela depende de serviço que o CI não tem).

### Commit identity
`root@vps…`, `@localhost`, e-mail vazio: o GitHub não associa a conta nenhuma. Antes do push:
`git config --global user.email "<e-mail da sua conta>"` e, nos seus commits,
`git rebase -i` **só se ainda não publicou** — se publicou, abra assim e peça no PR que o
`.mailmap` credite (precisa de prova: a API associando o e-mail à conta).

## C. What to declare as NOT MEASURED

Anything requiring resources you do not have: a real VPS (`vps-fresh-onboarding`, the kit's external
GET), WAHA, Resend, Docker. In the PR body, write "I did not measure X because Y." The maintainer
will measure it — that is the public agreement in the PR template.
