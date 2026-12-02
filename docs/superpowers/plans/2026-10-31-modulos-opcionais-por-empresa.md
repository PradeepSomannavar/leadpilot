# Optional modules **per company** — connect per tenant, without installing per customer

Issue: #3868. Measured base: `origin/main` **`9a1467d02a`** (10/31/2026). This plan **does not authorize merge or deploy**: it describes the design, delivers the code for slice 1 and explains the decisions that belong to the maintainer.

## 1. The request, in one sentence

Today `/admin/sistema` connects a module **for the entire installation** — "applies to all companies hosted here". Those who resell want to **choose the customer**: call `crm_b2b` to company A and not to B, without raising a VPS per customer.

## 2. Why this matters in a multi-tenant SaaS

It's not screen symmetry. This is what separates "installation with several companies inside" from **product sellable by subscription**:

| What changes in practice | Today | With slice 1 |
|---|---|---|
| **Commercial** | the module is server-side: calling one client is calling everyone — there is no plan "with B2B" and "without B2B" on the same server | each company has its own set; plan may differ per client |
| **Risk** | a module that opens doors (external banking, AI, billing) can only be released globally — the customer who does not pay for it also receives it | the module only opens where it was sold; the risk surface accompanies the contract |
| **Onboarding** | new client enters the server with what the server has | enters with what **he** hired; without disconnecting anything from anyone |
| **Support** | "turn off this function that I don't use" becomes a server decision and affects other clients | is a line in his company |
| **Cost** | there is no way to offer a reduced version without separate server | the same server hosts different plans — the infrastructure is truly shared |
| **LGPD/isolation** | globally connected module processes data from a company that did not hire it | the data is only processed where the module is connected |
| **Evolution** | every new optional feature is a global and irreversible decision in practice | new feature is born offline and is sold by company |

The decisive argument is the second: **today the switch is global because the gate does not know the organization** (`lib/instalacao/modulos.ts:195`). As long as this is the case, "per-client plan" is impossible without separate servers — which is exactly what a multi-tenant SaaS doesn't want.

## 3. The measured state

| Ask | Where | Fact |
|---|---|---|
| Gate | `lib/instalacao/modulos.ts:195` | `moduloLigado(db, modulo)` — **no organization** in parameter |
| Chamadores | `app/`, `lib/`, `components/` | **60 arquivos** chamam `moduloLigado`/`modulosLigados` |
| Flags | `platform_config` (0341), `CHAVE_DO_MODULO`:94 | `MODULO_<NOME> = 'ligado'`; missing/error ⇒ off (**closed failure**) |
| Table modules | `modulos_instalados` + `fn_modulo_instalar` | `honorarios`, `financeiro` (ADR-0002) |
| List | `MODULOS_OPCIONAIS` | 11 flags + 2 table flags |
| **Installation only** | `lib/instalacao/modulos.ts:271` | `MODULOS_SO_DA_INSTALACAO = ["cobranca"]` — **already exists** the notion of a module that does not go down to the company |
| By company | — | **nothing**: no table, column or key in `organizations.settings` |
| Menu | `lib/navigation/interface.ts:118` | `permitidos()` — single dot filters navigation |
| Memo | `lib/instalacao/modulos.ts:210` | `moduloLigadoComMemo`, 30 s, agent hot path |

**Three facts that decide the design:**

1. `MODULOS_SO_DA_INSTALACAO` already exists. The design does not need to invent the exception — it needs to **respect it**, and it is the place where it declares "this module does not go down".
2. The gate is **fail-closed** and memoless on most paths. An override per company cannot turn into an extra `select` per request: the reading per company enters the same `Promise.all` that already exists, and on the hot path it inherits the memo.
3. There are 60 callers. A PR that changes 60 is an irreversible big bang. Slice 1 delivers the **data** and the **decision**; enforcement enters per module.

## 4. The three rules of resolution (and why this order)

```
1. instalação desligada  → desligado em TODO lugar   (teto; nunca se contorna por baixo)
2. linha da empresa      → vence a instalação        (ligado/desligado explícito)
3. sem linha da empresa  → herda a instalação        (ninguém que não configurou sente nada)
```

- **The installation is a ceiling, not a floor.** Letting the company connect what the server owner did not connect creates a network/credential port that no one authorized — and contradicts the 0341 doctrine ("only the value `ligado` connects; missing line = disconnected"). If one day the policy becomes a "floor", **one line** of the resolver changes, not the design.
- **Absence of line inherits.** This is what guarantees that slice 1 does not change the behavior of any existing installation: without a line, the result is identical to today's, bit for bit.
- **`MODULOS_SO_DA_INSTALACAO` does not accept lines.** `cobranca` decides price/limit for everyone; Letting a company "turn off" billing would turn off the spending cap for whoever pays. The write refuses (422) and the read returns the installation value.

## 5. Global constraints

- **Bank triple:** new migration + idempotent block at the end of `supabase/baseline.sql` + line `-- manifest:` in the header of `.sql` (`CONTRIBUTING.md:78`). The self-host kit applies **only the baseline**.
- **Server-only:** RLS on, **no policy** for `authenticated`; `revoke all … from public, anon, authenticated` + `grant … to service_role` (same template as `avisos`, migration 9059).
- **RBAC:** the person writing is `is_platform_admin` (the screen is `/admin`, not `/app`). Tenant admin **doesn't** turn on the module for himself — that's up to the server owner as long as the flag is ceiling.
- **Audit:** all writing goes into `lib/audit/actions.ts` (closed type) — disconnecting a module from a company is a change of contract, it must leave a trace.
- **i18n PT+ES mandatory** in every new string (`lib/i18n/dicionario.ts`), including the state label.
- **Zod on edge**, `organization_id` always from session/param validated — never from body.
- **Nothing changes for those who don't use:** no line, current behavior preserved; Untouched installation flag.

## 6. Slice 1 — the data and the decision (this PR)

### Task 1 — migration `9084_organizacao_modulos.sql`

> Number measured in `9a1467d02a`: largest suffix **9083**. Measure **again** at PR time (`scripts/checar-colisao-de-migration.sh`) — the queue moves ~1 per day and the collision is resolved sooner, not later.

```sql
-- manifest: Módulo opcional POR EMPRESA — tabela `organization_modules` (organizacao, modulo, estado). O gate de módulo é da instalação (`platform_config`/`modulos_instalados`); esta tabela permite que UMA empresa esteja fora de um módulo que a instalação tem, sem mudar as outras. Server-only: RLS ligada, sem policy; leitura/escrita só pelo service role. Resolução: instalação desligada vence tudo; linha da empresa vence a instalação; sem linha, herda.
create table if not exists public.organization_modules (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  modulo text not null,
  estado text not null check (estado in ('ligado', 'desligado')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (organization_id, modulo)
);

comment on table public.organization_modules is
  'Módulo opcional POR EMPRESA (issue #3868). Sem linha = herda a instalação. Instalação desligada vence linha. Módulo de MODULOS_SO_DA_INSTALACAO não aceita linha.';
comment on column public.organization_modules.estado is
  'ligado|desligado. A ausência de linha é o terceiro estado (herda) — não existe linha "herda" de propósito: apagar a linha é como se volta a herdar.';

alter table public.organization_modules enable row level security;

revoke all on public.organization_modules from public, anon, authenticated;
grant select, insert, update, delete on public.organization_modules to service_role;

-- Quem já estava fora do módulo continua fora; a fatia 1 não escreve linha nenhuma.
-- (Sem backfill: a ausência de linha É o comportamento de hoje.)
```

### Task 2 — mirror at `baseline.sql`

Same as `create table if not exists` + `comment` + `alter … enable row level security` + `revoke`/`grant`, in the block at the end of the file. Without this, **new installation is born without the table** and the resolver fails closed (no one can turn it off per company). It's the error that `test:db` catches and the gate doesn't.

### Task 3 — types

`lib/database.types.ts`: `organization_modules` em `Tables`, Row/Insert/Update (`modulo: string`, `estado: "ligado" | "desligado"`).

### Task 4 — `lib/instalacao/modulos-da-empresa.ts` (new)

```ts
/**
 * MÓDULOS POR EMPRESA (issue #3868).
 *
 * O gate da instalação (`modulosLigados`) responde "este módulo existe neste
 * servidor?". Esta camada responde a pergunta seguinte, que é a do cliente:
 * "esta empresa PODE usá-lo?".
 *
 * ─── As três regras, nesta ordem ────────────────────────────────────────────
 * 1. instalação desligada  → desligado (teto: a empresa não abre porta que o
 *    dono do servidor não abriu);
 * 2. linha da empresa      → vence (ligado/desligado explícito);
 * 3. sem linha             → herda (é o que faz esta camada não mudar nada hoje).
 *
 * ─── Por que tabela e não `organizations.settings` ──────────────────────────
 * `settings` é jsonb livre, escrito por várias telas; um módulo ligado lá
 * dentro não teria chave primária, nem checagem de valor, nem cascade ao apagar
 * a empresa, e a leitura ficaria sem índice. A tabela custa uma linha por
 * exceção — e as exceções são poucas por definição.
 *
 * ─── Por que memo de processo é seguro aqui ─────────────────────────────────
 * O memo da instalação (`moduloLigadoComMemo`, 30 s) já aceita defasagem de 30 s
 * para o caminho quente do agente. O override por empresa usa o MESMO memo, com
 * a chave composta `org:modulo`: desligar uma empresa vale no próximo turno do
 * agente, no máximo 30 s depois — o mesmo contrato que já existe para o servidor.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import {
  MODULOS_SO_DA_INSTALACAO,
  modulosLigados,
  type ModuloOpcional,
} from "@/lib/instalacao/modulos";

export type EstadoDoModuloDaEmpresa = "ligado" | "desligado";

/** O que a empresa decidiu, e nada além: ausência = herda. */
export async function overridesDaEmpresa(
  db: SupabaseClient,
  organizationId: string,
): Promise<Map<ModuloOpcional, EstadoDoModuloDaEmpresa>> {
  try {
    const { data, error } = await db
      .from("organization_modules")
      .select("modulo, estado")
      .eq("organization_id", organizationId);
    if (error) {
      // Falha fechada, como a instalação: sem leitura, ninguém ganha módulo novo.
      logger.warn("módulos da empresa: leitura recusada — usando só a instalação", {
        organization_id: organizationId,
        codigo: error.code,
      });
      return new Map();
    }
    const mapa = new Map<ModuloOpcional, EstadoDoModuloDaEmpresa>();
    for (const linha of (data ?? []) as Array<{ modulo: string; estado: EstadoDoModuloDaEmpresa }>) {
      mapa.set(linha.modulo as ModuloOpcional, linha.estado);
    }
    return mapa;
  } catch (erro) {
    logger.warn("módulos da empresa: leitura falhou — usando só a instalação", {
      organization_id: organizationId,
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return new Map();
  }
}

/** Os módulos que valem para UMA empresa, já com as três regras aplicadas. */
export async function modulosDaEmpresa(
  db: SupabaseClient,
  organizationId: string,
): Promise<ModuloOpcional[]> {
  const [daInstalacao, overrides] = await Promise.all([
    modulosLigados(db),
    overridesDaEmpresa(db, organizationId),
  ]);
  const ligados = new Set<ModuloOpcional>(daInstalacao);
  for (const [modulo, estado] of overrides) {
    // Enquanto a instalação for TETO, o override só REMOVE. `estado === "ligado"`
    // numa instalação desligada não faz nada de propósito (regra 1): é a linha que
    // separa "decidir por empresa" de "abrir porta que o dono do servidor fechou".
    if (estado === "desligado" && ligados.has(modulo)) ligados.delete(modulo);
  }
  return [...ligados];
}

/** A pergunta que as rotas fazem hoje, agora com a empresa no meio. */
export async function moduloLigadoDaEmpresa(
  db: SupabaseClient,
  organizationId: string,
  modulo: ModuloOpcional,
): Promise<boolean> {
  if (MODULOS_SO_DA_INSTALACAO.includes(modulo)) {
    // Não desce para a empresa por desenho: ler o override aqui seria mentir.
    return (await modulosLigados(db)).includes(modulo);
  }
  return (await modulosDaEmpresa(db, organizationId)).includes(modulo);
}
```

**Reading decision, handwritten in the PR:** `modulosDaEmpresa` does **one** reading of `organization_modules` per call (the installation one is already done today). There is no N+1: the table has PK `(organization_id, modulo)`, and the query returns zero to three rows in the real case.

### Tarefa 5 — escrita + auditoria (`app/actions/admin/updateModuloDaEmpresa.ts`)

Molde: `app/actions/settings/updateModuloDaInstalacao.ts` (same validation, same path revalidation).

```ts
"use server";

// ... Zod: { organization_id: uuid, modulo: string, estado: "ligado"|"desligado"|"herdar" }
// 1. requirePlatformAdmin() — esta é a tela da instalação, não do tenant.
// 2. MODULOS_SO_DA_INSTALACAO.includes(modulo) → 422 com mensagem, nunca "ok".
// 3. estado === "herdar" → delete da linha; senão upsert (organization_id, modulo).
// 4. audit("admin.module_org_changed", { organization_id, modulo, de, para }).
// 5. revalidatePath("/admin/sistema").
```

The `estado: "herdar"` is what prevents the table from becoming garbage: the line only exists as long as the company differs from the standard.

### Task 6 — UI: "By company" block in `/admin/sistema`

On page `app/admin/(protected)/sistema/page.tsx`, **fourth** block (after Modules, Behavior and Server Depends):

- `<select>` of company (the first 50 by name; search when beyond that — the same query as `/admin/tenants`).
- For the chosen company, the list of `MODULOS_OPCIONAIS` with **three** states: **inherit** (default), **on**, **off** — and an "installation only" seal on those of `MODULOS_SO_DA_INSTALACAO` (without switch, with the reason).
- Reuses `FormularioDeModulos` (`_form.tsx:418`) for the switch design; what changes is the `onChange` (three states) and the target (company).
- **The phrase on the screen changes together:** "Everything that is turned on and off in this installation, in one place. It applies to all companies hosted here." → add ", and what each company uses can be adjusted below". Current text becomes a lie on the day slice 1 enters.
- i18n PT+ES of new strings; `tests/unit/recursos-opcionais-catalogo.test.ts` remains green (the list does not change).

### Task 7 — tests

`tests/invariants/modulos-por-empresa.test.ts` (4 cases, Postgres real):

1. **installation connected + company `desligado`** → `moduloLigadoDaEmpresa` denies, and `moduloLigado` (installation) remains positive — the two questions are different.
2. **company without line** → result **identical** to `modulosLigados(db)` (the test compares the two lists, not just "contains").
3. **installation turned off + company `ligado`** → denies (ceiling). This is the case that proves that the company does not bypass the server.
4. **migration runs twice** and the table exists in `baseline.sql` with RLS turned on and **no policy** (`pg_policies` empty for it).

`tests/unit/modulos-por-empresa-contratos.test.ts`: `estado: "herdar"` becomes `delete` (not upsert); `cobranca` written refusal; `organization_id` outside the body is refused.

## 7. Fatia 2 — enforcement, sem big bang

Order = distance from user:

1. **Menu** (`lib/navigation/interface.ts:118` `permitidos()`): now receives `organizationId` and uses `modulosDaEmpresa`. It's **a** file and it's the visible change — the module disappears from that company's navigation.
2. **API Routes**, module by module. The 60 callers fall into three buckets:
   - **~30 product routes** (`app/api/v1/<modulo>/**`) → `moduloLigadoDaEmpresa(db, orgId, …)`, with `orgId` already coming from the session today;
   - **~15 screens** (server components) → same exchange, `orgId` of the request context;
   - **~10 installation paths** (`/admin/**`, `app/actions/settings/updateModuloDaInstalacao.ts`, billing cron) → **continue** with `moduloLigado`, because their question is about the server.
Each module is a small PR with its test; none require global refactor.
3. **Catalog MCP** (`deModuloDesligado`): receives the organization of the tool call.
4. **Hot path** (`moduloLigadoComMemo`): memo with key `org:modulo`; Without this, the agent's shift pays for one reading per message.

**Acceptance criteria for slice 2, per module:** shutting down in company A hides it from the menu **and** rejects it in A's API, and doesn't change anything in B. As long as the two sides are not switched for that module, it **doesn't** appear in the block by company (or appears with a warning) — the screen that shows what the server denies is worse than no screen at all.

## 8. Slice 3 — table modules (outside this plan)

`honorarios` and `financeiro` provision **scheme** per installation (`fn_modulo_instalar`, `fn_financeiro_provisionar`) and enter the turnstile of LGPD from #1902. Disconnecting by company means deciding what to do with already provisioned data — own issue, with warning and backup. It is declared out of purpose.

## 9. Compatibilidade

| Situation | Before | After |
|---|---|---|
| Existing installation, no new lines | module X connected during installation | **identical** |
| New installation | — | table exists, empty; identical behavior |
| Company created later | inherits | inherits |
| Company deleted | — | `on delete cascade` takes the lines along |
| Self-host kit | applies only the baseline | baseline brings the table (task 2) |

No backfill: Linelessness **is** today's behavior.

## 10. Anti-scope

- Does not change the installation gate, neither `platform_config` nor `modulos_instalados`.
- Does not create a plan/price per module (the table is the **base** for this one day, not the policy).
- Does not allow tenant admin to call module for themselves (while the flag is ceiling).
- Do not touch `cobranca` (declared only during installation).
- Does not migrate any data between companies.

## 11. Risks and mitigation

| Risk | Mitigation |
|---|---|
| Does anyone think that turning off erases data | text on the screen and in the column comment: **hide, do not delete**; reconnect returns |
| Read twice per request | PK + implicit index; one query per request, in the same `Promise.all` |
| Override become second source of truth | only three states, `herdar` = `delete`; the installation remains the ceiling |
| New module at `MODULOS_OPCIONAIS` without text | the `Record<ModuloOpcional, …>` of the catalog does not compile (mechanism that already exists) |
| Company "connect" what the server does not have | solver rule 1 + test 3 |
| Incomplete enforcement (menu without API) | acceptance criteria for slice 2, per module |

## 12. Questions to the maintainer

1. **Is the installation flag ceiling or standard?** The plan assumes **ceiling**. If it is floor (company can connect what the server did not connect), a line in the resolver changes and the risk is credential/network port beyond the control of the server owner.
2. **Shutting down by company hides or deletes?** The plan assumes **hides**. Deleting deserves its own issue.
3. **Who can write?** The plan assumes **only `is_platform_admin`** (it's the installation screen). If the company's admin can self-serve ("I want to turn off B2B"), it's another decision — and it changes the RBAC of the action, not the table.

## 13. How to check each statement

```bash
git show origin/main:lib/instalacao/modulos.ts | sed -n '190,200p'   # assinatura sem org
git grep -l 'moduloLigado(' origin/main -- app lib components | wc -l # 60 arquivos
git show origin/main:lib/instalacao/modulos.ts | sed -n '268,272p'    # MODULOS_SO_DA_INSTALACAO
git show origin/main:lib/navigation/interface.ts | sed -n '110,130p'  # permitidos()
git show origin/main:'app/admin/(protected)/sistema/page.tsx' | grep -n 'bloco-'  # os três blocos
git show origin/main:'app/admin/(protected)/sistema/_form.tsx' | grep -n 'Módulos opcionais'
bash scripts/checar-colisao-de-migration.sh                            # antes de escrever a 9084
```
