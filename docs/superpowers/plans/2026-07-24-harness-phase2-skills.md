# Phase 2 — Installable Skills + Marketplace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evolve the agent's situational skills from "text playbook" to installable PACKAGE (`SKILL.md` + `references/` + `assets/`, without executable code), with `.zip` upload, a marketplace serving factory skills by niche, and activation telemetry — maintaining the progressive disclosure mechanism that already works.

**Architecture:** Reuses the existing version-immutable+pointer schema (`skill_versions`/`skill_pointers`) and runtime matcher (`lib/agent-engine/agent/skills.ts`). Adds: file manifest in version, bucket `skill-assets`, package parser `.zip` (pure module), import/list/install/uninstall routes, tool `read_skill_reference` in turn, table `skill_activations`, screen `app/app/ai/skills` and platform seed. Design decision: **install from catalog = fork-on-install** (the org gets its own `skill_version` copied from the platform one) — does not change the `setSkillPointer` tenant clause and keeps the loader unchanged. **"Customize" in v1 = re-send a `.zip` with the same `name`** (the import creates a new `skill_version` from the org and moves the pointer; the loader already makes the org version beat the platform version with the same name — the override that the spec asks for, without an in-app editor). In-app body editor is for a future phase.

**Tech Stack:** Postgres/Supabase (RLS + Storage), pg Pool in engine, Next.js App Router + React Query + `apiClient`, Zod, `fflate` (unzip, dep new zero-dependency), Vitest, Playwright.

## Global Constraints

- **Migrations doctrine**: next free number = **0068** (largest real in all branches = 0067; repo convention is to increment from the largest, not fill holes). Idempotent file `supabase/migrations/<ts>_0068_*.sql` + idempotent appendage in `baseline.sql` + line in `MANIFEST.md` (declaring NNNN and anti-collision check between branches). Storage Buckets go in the storage block at the end of the baseline.
- **No executable code in skills (spec decision)**: package = `SKILL.md` + `references/*.md` + `assets/*`. Nothing runs. What v1 DOES NOT do: send `assets/` as media (depends on multimodal outbound from another branch) — assets are stored + manifested, SEND is behind flag/deferred; the `read_skill_reference` tool only covers `references/` (text).
- **RLS on every new table**; insulation test covers new tables. Platform skills (`organization_id null`) need an extra policy SELECT `organization_id is null` for the catalog to be readable by a user-scoped client (today only the service role reads platform).
- **Service role bypassa RLS**: every query and every storage path loads `organization_id` from a trusted source (`requireRole`/row of the job), never from the body. Storage path: `{org_id}/{skill}/{version}/...` for org skills; `platform/{skill}/{version}/...` for platform.
- **Stable prefix is sacred**: the skill index (name+description) remains in the prefix; Bodies and references load on demand. Stable ordering (`name` asc) preserved.
- **API**: `ok()`/`fail()` of `@/lib/api/wrappers` — `ok()` already wraps in `{data}`, never `ok({data:...})`. Zod on every input. `requireRole` + `audit` changing.
- **`.zip`** security limits (untrusted input): total size ≤ 5 MB, ≤ 64 files, each file ≤ 1 MB uncompressed, no path traversal (`..`, absolute path), whitelisted asset extensions. Zip-bomb: refuse if the sum of the uncompressed sizes passes the ceiling BEFORE materializing.
- **Immediate test per piece** (epic protocol): front = Playwright clicking + experience evaluation (layman understands?), any "no" corrects before moving on; back = functional test on time; never accumulate to the end. **Shared environment**: before real tests, inventory live processes (`lsof -iTCP:3000/-iTCP:8787` + `ps -o lstart`) and coordinate with Rafael; the proof worker is the one from the MAIN REPO (not worktree). Clear test data from the shared bank/storage at the end.
- **Live Handoff** `HANDOFF-harness-evolution.md` fed at the end of EACH task. Doctrine **living system** (`docs/doctrine/living-system.md`): the skills piece enters the map `docs/architecture/` with ≥2 edges. Never `cmd | tail`; `graphify query` before reading code; copy pt-br; commits `feat(harness-f2): ...`.

---

### Task 1: Migration 0068 (manifest + skill_activations + bucket + RLS)

**Files:**
- Create: `supabase/migrations/<timestamp>_0068_skills_marketplace.sql`
- Modify: `supabase/baseline.sql` (schema appendix + storage block; RLS loop array)
- Modify: `supabase/migrations/MANIFEST.md`
- Modify: `tests/invariants/rls-isolation.test.ts`
- Modify: `lib/database.types.ts` (regenerado)

**Interfaces:**
- Produces: `skill_versions` wins `manifest jsonb not null default '[]'` (list `{path,size,sha256,kind}`) and `forked_from_version_id uuid null references skill_versions(id) on delete set null`; new table `skill_activations` (`organization_id`, `skill_name`, `skill_version_id`, `trigger` `hard|probe`, `job_id`, `created_at`); private bucket `skill-assets`; policy SELECT from catalog at `skill_versions`/`skill_pointers` to `organization_id is null`.

- [ ] **Step 1: Write the migration** (`<timestamp>` = use a timestamp after `20260724010000`, e.g.: `20260724120000`):

```sql
-- 0068: Skills instaláveis + marketplace (Fase 2 do épico harness — spec 2026-07-23).
-- Manifest de arquivos na versão de skill + telemetria de ativação + bucket de
-- assets + leitura do catálogo de plataforma por clientes user-scoped.

alter table skill_versions add column if not exists manifest jsonb not null default '[]'::jsonb;
alter table skill_versions add column if not exists forked_from_version_id uuid references skill_versions(id) on delete set null;

create table if not exists skill_activations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  skill_name text not null,
  skill_version_id uuid references skill_versions(id) on delete set null,
  trigger text not null check (trigger in ('hard', 'probe')),
  job_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_skill_activations_org_created
  on skill_activations (organization_id, created_at);
create index if not exists idx_skill_activations_skill
  on skill_activations (organization_id, skill_name, created_at);

-- RLS das tabelas org-scoped novas (skill_activations). skill_versions/pointers já
-- estão no loop tenant_isolation do baseline; a leitura de catálogo é policy extra abaixo.
do $$
declare t text;
begin
  foreach t in array array['skill_activations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists tenant_isolation_%s_all on public.%I', t, t);
    execute format(
      'create policy tenant_isolation_%s_all on public.%I for all
         using (organization_id in (select * from public.fn_user_org_ids()))
         with check (organization_id in (select * from public.fn_user_org_ids()))',
      t, t
    );
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- Catálogo do marketplace: qualquer usuário autenticado LÊ as skills de plataforma
-- (organization_id null). Só SELECT; escrita de plataforma continua service-role.
drop policy if exists catalog_read_skill_versions on skill_versions;
create policy catalog_read_skill_versions on skill_versions for select
  to authenticated using (organization_id is null);
drop policy if exists catalog_read_skill_pointers on skill_pointers;
create policy catalog_read_skill_pointers on skill_pointers for select
  to authenticated using (organization_id is null);
```

- [ ] **Step 2: Bucket block in `baseline.sql`** (in the storage block at the end of the file, after the existing buckets; the migration above does NOT create a bucket — buckets only live in the baseline/storage block because they are Storage infrastructure, following the repo pattern). To add:

```sql
-- ---- bucket de assets de skills (migration 0068) ----
insert into storage.buckets (id, name, public, file_size_limit)
values ('skill-assets', 'skill-assets', false, 5242880)
on conflict (id) do nothing;

-- Leitura por org (path {org_id}/...) OU plataforma (path platform/...) por qualquer
-- usuário autenticado (assets de plataforma são públicos p/ tenants; conteúdo é curado).
create policy "skill_assets_read" on storage.objects for select to authenticated
  using (
    bucket_id = 'skill-assets'
    and (
      split_part(name, '/', 1) = 'platform'
      or exists (
        select 1 from public.user_organizations uo
        where uo.user_id = auth.uid() and uo.revoked_at is null
          and uo.organization_id = (split_part(name, '/', 1))::uuid
      )
    )
  );
-- Escrita/DELETE de assets é sempre via service role (rota de import) — sem policy de write.
```

- [ ] **Step 3: Appendix schema in `baseline.sql`** — the content of Step 1 (ALTERs + skill_activations + policies), verbatim and idempotent, preceded by:

```sql
-- ---- skills instaláveis: manifest + skill_activations + catálogo (migration 0068) ----
```

- [ ] **Step 4: Line in MANIFEST** (`supabase/migrations/MANIFEST.md`):

```
| `20260724120000` | `0068_skills_marketplace` | Épico Harness (F2): `skill_versions` ganha `manifest` (lista de arquivos {path,size,sha256,kind}) + `forked_from_version_id`; tabela `skill_activations` (telemetria hard/probe por turno); bucket `skill-assets` (privado, 5MB); policy SELECT de catálogo (`organization_id is null`) em skill_versions/pointers p/ o marketplace ser legível user-scoped. RLS `tenant_isolation` em skill_activations. NNNN=0068 (maior real era 0067; verificado em todas as branches). `database.types.ts` regenerado. |
```

- [ ] **Step 5: Apply and prove idempotence** (cloud dev database — `SUPABASE_DB_URL` from `.env.local`; if the env role does not have DDL privileges, apply via `supabase db query --linked` as in Phase 1):

Run: apply the file, then reapply it → no errors. `psql "$DBURL" -tAc "select count(*) from skill_activations;"` → `0`. `psql "$DBURL" -tAc "select id from storage.buckets where id='skill-assets';"` → 1 row.

- [ ] **Step 6: Regenerate types** (Standard from Phase 1 — regenerate from the database and, if it is polluted with tables from other branches, reduce the diff to what 0068 adds: columns from `skill_versions` + table `skill_activations`). `npm run typecheck` → exit 0.

- [ ] **Step 7: RLS isolation test** — at `tests/invariants/rls-isolation.test.ts`: add `"skill_activations"` to array `TABLES` and seed 1 row per org in `beforeAll` (use existing `ORG_A`/`ORG_B` constants):

```sql
insert into skill_activations (organization_id, skill_name, trigger) values ('<ORG_A>', 's', 'hard');
insert into skill_activations (organization_id, skill_name, trigger) values ('<ORG_B>', 's', 'hard');
```

Run: `npm run test:db` (docker) OR the manual smoke from the Phase 1 default (cross-tenant count=0, own-org ≥1).

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/<timestamp>_0068_skills_marketplace.sql supabase/baseline.sql supabase/migrations/MANIFEST.md tests/invariants/rls-isolation.test.ts lib/database.types.ts
git commit -m "feat(harness-f2): schema skills instaláveis (0068) — manifest, skill_activations, bucket, catálogo RLS"
```

---

### Task 2: Expose `version_id` in the skill loader

**Files:**
- Modify: `lib/agent-engine/agent/skills.ts` (`LoadedSkill` ~L64, `loadSkills` SELECT ~L158)
- Test: `lib/agent-engine/agent/skills.test.ts` (extend; if it doesn't exist, create it with the case below)

**Interfaces:**
- Consumes: `skill_versions` schema (has `id`).
- Produces: `LoadedSkill` gains `versionId: string`; `loadSkills` now selects `v.id`. Consumed by telemetry (Task 6). Signatures of `loadSkills`/`renderSkillIndex`/`matchSkills`/`renderMatchedSkillBodies` remain unchanged except for the new field.

- [ ] **Step 1: Test that fails**

```ts
// lib/agent-engine/agent/skills.test.ts — caso novo
import { describe, expect, it, vi } from 'vitest';
import { loadSkills } from './skills';

it('loadSkills expõe versionId de cada skill', async () => {
  const rows = [{ organization_id: null, id: 'ver-1', name: 'frete', description: 'd', body: 'b', matcher: { any_keywords: ['frete'] } }];
  const db = { query: vi.fn().mockResolvedValue({ rows }) } as never;
  const skills = await loadSkills(db, 'org1');
  expect(skills[0]?.versionId).toBe('ver-1');
});
```

- [ ] **Step 2: Run and confirm failure** — `npx vitest run lib/agent-engine/agent/skills.test.ts` → FAIL (`versionId` undefined).

- [ ] **Step 3: Implementar** — em `skills.ts`:
  - `LoadedSkill`: adicionar `versionId: string;`.
  - `loadSkills` SELECT: incluir `v.id`: `select v.id, v.organization_id, v.name, v.description, v.body, v.matcher from skill_pointers p join skill_versions v on v.id = p.version_id where ...`.
  - In the `Map` pile, include `versionId: r.id` in the `LoadedSkill` object.

- [ ] **Step 4: Verde + typecheck + commit**

Run: `npx vitest run lib/agent-engine/agent/skills.test.ts` → PASS; `npm run typecheck` → 0.

```bash
git add lib/agent-engine/agent/skills.ts lib/agent-engine/agent/skills.test.ts
git commit -m "feat(harness-f2): loadSkills expõe versionId (pré-requisito da telemetria)"
```

---

### Task 3: Skill package parser (`.zip` → object validated)

**Files:**
- Modify: `package.json` (add `fflate`)
- Create: `lib/ai/skills/package.ts` (parser puro)
- Test: `lib/ai/skills/package.test.ts`

**Interfaces:**
- Consumes: `fflate` (`unzipSync`); `zod`.
- Produces (Tasks 4-5 consomem):

```ts
export interface SkillManifestEntry { path: string; size: number; sha256: string; kind: 'reference' | 'asset' }
export interface ParsedSkillPackage {
  name: string;
  description: string;
  matcher: { any_keywords: string[]; probe_keywords?: string[] };
  body: string;                              // corpo do SKILL.md (sem o frontmatter), ≤200 linhas
  files: Array<{ path: string; bytes: Uint8Array; entry: SkillManifestEntry }>;  // references/ + assets/
}
export type ParseSkillResult =
  | { ok: true; pkg: ParsedSkillPackage }
  | { ok: false; error: { code: string; message: string } };   // erro de ENSINO ao usuário (pt-br)
export function parseSkillPackage(zipBytes: Uint8Array): ParseSkillResult;
```

- [ ] **Step 1: Add dep** — `npm install fflate` (it's runtime dep, zero-dependency). Confirm at `package.json` `dependencies`.

- [ ] **Step 2: Tests that fail**

```ts
// lib/ai/skills/package.test.ts
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { parseSkillPackage } from './package';

function makeZip(files: Record<string, string>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [p, c] of Object.entries(files)) entries[p] = strToU8(c);
  return zipSync(entries);
}

const validSkillMd = `---
name: frete-gratis
description: Explica a política de frete grátis ao cliente.
matcher:
  any_keywords: [frete, entrega]
  probe_keywords: [envio]
---
Quando o cliente perguntar sobre frete, explique a regra e confirme o CEP.`;

describe('parseSkillPackage', () => {
  it('lê SKILL.md (frontmatter → matcher/name/description, corpo) + references', () => {
    const zip = makeZip({ 'SKILL.md': validSkillMd, 'references/tabela.md': '# Tabela de frete\nSP: grátis' });
    const out = parseSkillPackage(zip);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.pkg.name).toBe('frete-gratis');
      expect(out.pkg.matcher.any_keywords).toEqual(['frete', 'entrega']);
      expect(out.pkg.body).toContain('confirme o CEP');
      expect(out.pkg.body).not.toContain('---'); // frontmatter removido
      const ref = out.pkg.files.find((f) => f.path === 'references/tabela.md');
      expect(ref?.entry.kind).toBe('reference');
      expect(ref?.entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('SKILL.md ausente → erro de ensino', () => {
    const out = parseSkillPackage(makeZip({ 'leia.txt': 'oi' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_md_missing');
  });

  it('frontmatter inválido (sem any_keywords) → erro de ensino', () => {
    const bad = `---\nname: x\ndescription: y\nmatcher: {}\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': bad }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_frontmatter_invalid');
  });

  it('path traversal é recusado', () => {
    const out = parseSkillPackage(makeZip({ 'SKILL.md': validSkillMd, '../evil.md': 'x' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_unsafe_path');
  });

  it('excesso de arquivos é recusado', () => {
    const files: Record<string, string> = { 'SKILL.md': validSkillMd };
    for (let i = 0; i < 65; i++) files[`references/f${i}.md`] = 'x';
    const out = parseSkillPackage(makeZip(files));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_too_many_files');
  });
});
```

- [ ] **Step 3: Run and see failure** — `npx vitest run lib/ai/skills/package.test.ts` → FAIL (module does not exist).

- [ ] **Step 4: Implement** (`lib/ai/skills/package.ts`) — rules: minimal hand-parsed YAML frontmatter (only fields `name`, `description`, `matcher.any_keywords`, `matcher.probe_keywords` — DO NOT add YAML dep; a simple frontmatter parser with known keys is sufficient and safer than arbitrary YAML), validated with `skillMatcherSchema` (reuse from `lib/agent-engine/agent/skills.ts` — export it if not exported) + Zod for name/description; `body` = everything after the second `---`, with `validateSkillBody` (≤200 lines — reuse); files under `references/` = kind `reference`, under `assets/` = kind `asset`, asset extensions in whitelist (`png,jpg,jpeg,webp,gif,pdf,mp3,ogg,mp4`), other paths refused; limits (≤64 files, ≤5MB total, each ≤1MB, no `..`/absolutes); `sha256` via `node:crypto`. Errors like `{ ok:false, error:{ code, message } }` in pt-br.

- [ ] **Step 5: Verde + typecheck + commit**

Run: `npx vitest run lib/ai/skills/package.test.ts` → PASS; `npm run typecheck` → 0.

```bash
git add package.json package-lock.json lib/ai/skills/package.ts lib/ai/skills/package.test.ts
git commit -m "feat(harness-f2): parser de pacote de skill (.zip → SKILL.md + references + assets, com limites)"
```

(If the repo uses a different pnpm/npm lockfile, adjust the lockfile path in `git add`.)

---

### Task 4: Import writer (storage + skill_version com manifest) + fork-on-install

**Files:**
- Create: `lib/ai/skills/install.ts`
- Test: `lib/ai/skills/install.test.ts`

**Interfaces:**
- Consumes: `ParsedSkillPackage` (Task 3); `insertSkillVersion`/`setSkillPointer` of `lib/agent-engine/agent/skills.ts` (note: `insertSkillVersion` needs to accept `manifest` — extend it in this task, keeping compat); admin Supabase client (`createAdminClient`) for storage; pg Pool.
- Produces (consumed by Task 5):

```ts
export async function importSkillPackage(deps: { db: pg.Pool; admin: SupabaseClient }, input: {
  organizationId: string; pkg: ParsedSkillPackage; createdBy: string | null;
}): Promise<{ versionId: string; name: string }>;   // sobe arquivos em {org}/{skill}/{versionId}/... + cria version(manifest)+pointer

export async function installPlatformSkill(deps: { db: pg.Pool }, input: {
  organizationId: string; name: string; createdBy: string | null;
}): Promise<{ versionId: string }>;   // fork-on-install: copia a skill_version de plataforma (name) para uma da org + pointer, forked_from_version_id preenchido
```

- [ ] **Step 1: Failing tests** — cover: (a) `importSkillPackage` uploads each file of the pkg to the path `{org}/{skill}/{versionId}/{path}` and creates the `skill_version` with the pkg's `manifest` + org pointer (admin client mock in the pattern of the route tests `app/api/v1/ai/memory/`; pg pool mock capturing the insert); (b) `installPlatformSkill` reads the platform version by `name`, inserts an org `skill_version` with the same body/manifest and `forked_from_version_id` = platform version id, and moves the org pointer; (c) org_id never comes from the pkg — it is always `input.organizationId`.

Run: `npx vitest run lib/ai/skills/install.test.ts` → FAIL.

- [ ] **Step 2: Extend `insertSkillVersion`** (`skills.ts`) to accept `manifest?: unknown[]` and `forkedFromVersionId?: string | null`, writing to the new columns (default `[]`/null — compatible with existing calls).

- [ ] **Step 3: Implement `install.ts`.** `importSkillPackage`: for each `f` in `pkg.files`, `admin.storage.from('skill-assets').upload(\`${organizationId}/${pkg.name}/${versionId}/${f.path}\`, Buffer.from(f.bytes), { upsert: false })`; on failure, remove those already raised and launch; then `insertSkillVersion(db, { tenantId: organizationId, name, description, body, matcher, manifest: pkg.files.map(f=>f.entry), forkedFromVersionId: null })` + `setSkillPointer`. Order: generate the versionId BEFORE (the `insertSkillVersion` returns the version; for the storage path needs the id, or insert the version first and then upload files with the returned id — reverse the order: insert version → upload files → set pointer; if the upload fails, the orphan version is harmless, but log). `installPlatformSkill`: `select` of platform version (`where organization_id is null and name=$1` on `skill_pointers`→`skill_versions`), `insertSkillVersion(tenantId=org, ..., forkedFromVersionId=platformVersionId)`, `setSkillPointer(org, name, novaVersao)`.

- [ ] **Step 4: Verde + typecheck + commit**

Run: `npx vitest run lib/ai/skills/install.test.ts` → PASS; `npm run typecheck` → 0.

```bash
git add lib/ai/skills/install.ts lib/ai/skills/install.test.ts lib/agent-engine/agent/skills.ts
git commit -m "feat(harness-f2): import de pacote (storage+manifest) e fork-on-install do catálogo"
```

---

### Task 5: Skill API routes

**Files:**
- Create: `app/api/v1/ai/skills/route.ts` (GET: installed + catalog)
- Create: `app/api/v1/ai/skills/import/route.ts` (POST multipart)
- Create: `app/api/v1/ai/skills/[name]/install/route.ts` (POST: install from catalog)
- Create: `app/api/v1/ai/skills/[name]/route.ts` (DELETE: remover pointer da org / desinstalar)
- Test: `app/api/v1/ai/skills/route.test.ts`, `app/api/v1/ai/skills/import/route.test.ts`

**Interfaces:**
- Consumes: `importSkillPackage`/`installPlatformSkill` (Task 4); `parseSkillPackage` (Task 3); `requireRole`, `ok`/`fail`, `audit`, `createAdminClient`, molde multipart de `app/api/v1/ai/knowledge/sources/upload/route.ts`.
- Produces (consumed by Task 7):
  - `GET /api/v1/ai/skills` → `ok({ installed: [{ name, description, version_id, source: 'manual'|'catalog', updated_at }], catalog: [{ name, description }] })` (roll `agent`; `installed` = org skills resolved; `catalog` = platform skills NOT installed by the org). Audit no.
  - `POST /api/v1/ai/skills/import` multipart `file=<zip>` → `ok({ name, version_id })` (role `manager`; parseSkillPackage → importSkillPackage; parse errors become `fail(error.code, error.message, 422)`; audit `ai.skill_imported`).
  - `POST /api/v1/ai/skills/[name]/install` → `ok({ version_id })` (role `manager`; installPlatformSkill; audit `ai.skill_installed`).
  - `DELETE /api/v1/ai/skills/[name]` → `ok({ name })` (role `manager`; removes the `skill_pointers` from the org for that name — the skill disappears from the agent; audit `ai.skill_uninstalled`). DO NOT delete versions (immutable history).

- [ ] **Step 1: Read the templates** — `app/api/v1/ai/knowledge/sources/upload/route.ts` (multipart), `app/api/v1/ai/memory/route.ts` (GET+audit). Add the 3 new actions to the union `AuditAction` in `lib/audit/actions.ts` (`ai.skill_imported`, `ai.skill_installed`, `ai.skill_uninstalled`).

- [ ] **Step 2: Tests that fail** — `route.test.ts`: GET returns `installed`/`catalog` correctly separated (mock admin); `import/route.test.ts`: POST with a valid zip (mounted with `fflate` in the test) calls importSkillPackage and responds `{data:{name,version_id}}` without double-nest; invalid zip → 422 with parser code; org always from `requireRole`, never from form. (mock of `requireRole` + `createAdminClient` in the `app/api/v1/ai/memory/` test pattern.)

Run: `npx vitest run app/api/v1/ai/skills` → FAIL.

- [ ] **Step 3: Implement the 4 routes** following the templates (Zod in the inputs; `organization_id` always from `requireRole`; native multipart parse; `fail("validation_failed",...,422,{requestId,details})`).

- [ ] **Step 4: Verde + typecheck + lint + commit**

Run: `npx vitest run app/api/v1/ai/skills` → PASS; `npm run typecheck` → 0; `npx eslint app/api/v1/ai/skills` → 0.

```bash
git add app/api/v1/ai/skills lib/audit/actions.ts
git commit -m "feat(harness-f2): API de skills (import .zip, listar instaladas+catálogo, instalar, desinstalar)"
```

---

### Task 6: Tool `read_skill_reference` no turno + telemetria `skill_activations`

**Files:**
- Modify: `lib/agent-engine/agent/inbound-turn.ts` (AGENT_TOOL_DEFS; rawTools; ponto do `matchSkills` ~L1134-1143)
- Modify: `lib/agent-engine/agent/tool-breaker.ts` (READ_ONLY_TOOLS)
- Create: `lib/agent-engine/agent/skill-references.ts` (helper that reads a reference from the storage per skill matched in the turn)
- Test: `lib/agent-engine/agent/skill-references.test.ts`

**Interfaces:**
- Consumes: `skillMatch.matched` (with `versionId` from Task 2); `manifest` da `skill_version` (paths of references); admin storage client to download the reference.
- Produces: tool `read_skill_reference(skill_name, ref_path)` — only reads MARRIED skill references this turn (no leakage between skills), returns the text (or teaching error); `skill_activations` recorded (one line per skill matched `trigger='hard'` + one per near-miss `trigger='probe'`) at the `matchSkills` point, fire-and-forget (failure only logs in).

- [ ] **Step 1: READ_ONLY_TOOLS** — add `'read_skill_reference'` to `tool-breaker.ts` (with test, Phase 0 pattern).

- [ ] **Step 2: Helper + tool** — `skill-references.ts` exposes `readSkillReference(deps, { matchedSkills, skillName, refPath })`: validates that `skillName` is in `matchedSkills` (otherwise teaching error `skill_not_active`), validates that `refPath` is in `manifest` of the skill as kind `reference` (otherwise `reference_not_found`), downloads it from storage (`admin.storage.from('skill-assets').download(...)`) and returns the text. Static def at `AGENT_TOOL_DEFS` (stable prefix); execute by closure in `rawTools`; gate: only enters when there is ≥1 skill matched with references.

- [ ] **Step 3: Telemetry** — at the `matchSkills` point (~L1134-1143), after mounting `skillMatch`, insert fire-and-forget:

```ts
// Fase 2: telemetria de ativação de skill (hard match + near-miss probe).
try {
  const rows: Array<[string, string | null, string]> = [
    ...skillMatch.matched.map((s) => [s.name, s.versionId, 'hard'] as [string, string | null, string]),
    ...skillMatch.missCandidates.map((m) => [m.skill, null, 'probe'] as [string, string | null, string]),
  ];
  for (const [name, verId, trig] of rows) {
    await pool.query(
      `insert into skill_activations (organization_id, skill_name, skill_version_id, trigger, job_id)
       values ($1,$2,$3,$4,$5)`,
      [tenantId, name, verId, trig, job.id],
    );
  }
} catch (err) {
  runLog.warn('skill_activations não gravadas', { error: (err instanceof Error ? err.message : String(err)).slice(0, 120) });
}
```

(`missCandidates` brings `{ skill, reason }` — use `m.skill`; if you need the versionId of near-miss, it is not at `missCandidates` today, so `null` is acceptable — near-miss is signal, not full activation.)

- [ ] **Step 4: Green + typecheck + engine suite + commit**

Run: `npx vitest run lib/agent-engine` → PASS (byte-identidade do prefixo intacta); `npm run typecheck` → 0.

```bash
git add lib/agent-engine/agent/inbound-turn.ts lib/agent-engine/agent/tool-breaker.ts lib/agent-engine/agent/tool-breaker.test.ts lib/agent-engine/agent/skill-references.ts lib/agent-engine/agent/skill-references.test.ts
git commit -m "feat(harness-f2): tool read_skill_reference + telemetria skill_activations no turno"
```

---

### Task 7: Marketplace UI `app/app/ai/skills`

**Files:**
- Create: `app/app/ai/skills/page.tsx` (server), `app/app/ai/skills/_client.tsx` (client)
- Create: `hooks/ai/useSkills.ts`
- Modify: `components/shell/Sidebar.tsx` (item "Skills da IA" → `/app/ai/skills`), `hooks/auth/AuthProvider.tsx` (`ai.skills.view: manager`, `ai.skills.manage: manager`)

**Interfaces:**
- Consumes: Task 5 API; patterns of `app/app/ai/memory` (server guard + initialData) and `hooks/ai/useOrgMemory.ts` (React Query + apiClient). Query key `["skills"]`.
- Produces: screen with two sections — **Installed** (skill cards with name, description, manual source/catalog, Uninstall button) and **Catalog** (platform skills not installed, Install button) — and a "Submit skill (.zip)" button that uploads multipart to `/import`.

- [ ] **Step 1: Hooks** (`hooks/ai/useSkills.ts`) — `useSkills(initial?)` (GET), `useInstallSkill()` (POST install), `useUninstallSkill()` (DELETE), `useImportSkill()` (POST multipart with `FormData`). All invalidate `["skills"]`. Exact pattern of `useOrgMemory.ts`.

- [ ] **Step 2: Page + client** — `page.tsx` mirrors `memory/page.tsx` (auth, guard manager, initial fetch). `_client.tsx`: "Installed skills" section (empty state teaches "install from catalog or send a .zip"), "Catalog" section (cards with Install), upload button (input file `.zip` → useImportSkill; success/error toast with parser message). Layman's pt-br copy, visual consistent with neighboring AI screens. Subtitle: "Specialized skills your agents bring to bear only when the conversation calls for it — install ready-made from the catalog or send your own." Include a short help text explaining that **to customize an installed skill, simply resend a `.zip` with the same name** (your version will be valid instead of the one in the catalogue) — no in-app editor at this stage.

- [ ] **Step 3: Sidebar + permissions** — item "AI Skills" next to "AI Memory"; permissions declared in `AuthProvider` consumed via `usePermission` (Phase 1 T6 default — no duplicate inline gate).

- [ ] **Step 4: Test on Playwright (CLICKING — protocol).** Login manager (`.e2e-creds.json`; if it points to a disconnected local environment, use the e2e users in the cloud with the file password — see HANDOFF). Flow: open the screen → view the catalog (after Task 8 there is a seed) → Install a skill from the catalog → it appears in Installed → Uninstall. E: send a skill `.zip` (assemble a locally valid minimum zip) → appears in Installed. Evaluate experience (does laypeople understand what a "skill" is? Does the catalog invite you?). Any "no" → fix. Screenshot `f2-skills-tela.png`. **Cleanup**: remove from the bank/storage the test skills that the org installed/sent; confirm.

- [ ] **Step 5: Verde + commit**

Run: `npm run typecheck` → 0; `npx eslint app/app/ai/skills hooks/ai/useSkills.ts` → 0.

```bash
git add app/app/ai/skills hooks/ai/useSkills.ts components/shell/Sidebar.tsx hooks/auth/AuthProvider.tsx
git commit -m "feat(harness-f2): marketplace de skills (instaladas + catálogo + upload .zip)"
```

---

### Task 8: Seed platform skills by niche

**Files:**
- Create: `supabase/migrations/<timestamp>_0069_seed_platform_skills.sql`
- Modify: `supabase/baseline.sql` (appendix), `supabase/migrations/MANIFEST.md`

**Interfaces:**
- Consumes: `skill_versions`/`skill_pointers` (org_id null = plataforma).
- Produces: 2 well-made factory skills (quality > quantity), idempotent, visible in the catalog of the entire org: e.g. `objecao-preco` (overcome price objection — niche sales/generic) and `agendamento` (book an appointment — niche clinics/services). Each: `SKILL.md` inline in SQL as `insert into skill_versions (organization_id=null, name, description, body, matcher, manifest='[]')` + `insert into skill_pointers (organization_id=null, name, version_id)`, idempotent (`on conflict do nothing` in the pointer; version only inserted if the pointer does not yet exist — use a `where not exists` guard).

- [ ] **Step 1: Write the seed** (idempotent — does not duplicate on re-application; the + unique version of the pointer guarantees immutability, but the guard `where not exists (select 1 from skill_pointers where organization_id is null and name=...)` prevents orphaned versions on re-run). Quality bodies (≤200 lines, pt-br, with real situational if-then; matcher with strong `any_keywords`).

- [ ] **Step 2: MANIFEST + baseline appendix** (same pattern; NNNN=0069).

- [ ] **Step 3: Apply + prove** — apply; `psql -tAc "select name from skill_pointers where organization_id is null order by name;"` → the 2 skills; re-apply → no duplication.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/<timestamp>_0069_seed_platform_skills.sql supabase/baseline.sql supabase/migrations/MANIFEST.md
git commit -m "feat(harness-f2): seed de skills de plataforma (catálogo inicial por nicho)"
```

---

### Task 9: Prova real ponta-a-ponta + fechamento

**Files:**
- Modify: `HANDOFF-harness-evolution.md`; `docs/architecture/` (skills in the live map, ≥2 edges: screen/import→skill, skill→turn)

**Interfaces:**
- Consumes: everything from Tasks 1-8; dev environment (dev server + worker from MAIN REPO; session WAHA real; published agent; credit Anthropic).

- [ ] **Step 1: Suite completa** — `npm run typecheck` → 0; `npm run lint` → 0; `npx vitest run` → PASS.

- [ ] **Step 2: Environment coordination** (lesson from previous phases) — inventory living processes; proof worker = main repo; register agent/config state BEFORE.

- [ ] **Step 3: Real test.** (a) From the SCREEN: install a skill from the catalog (e.g.: `objecao-preco`) OR send a `.zip` with a skill that has a `reference` and a verifiable keyword. (b) From the real WhatsApp, send a message that triggers the skill keyword. (c) PROOF: the response reflects the content of the skill body (which only loads in the match) — behavior that the agent would NOT have without the skill installed; and if the skill has a reference, check the worker log that `read_skill_reference` was called. (d) Check `skill_activations`: `select skill_name, trigger from skill_activations where organization_id=... order by created_at desc` shows the `hard` activation of the skill in the turn. (e) Counter-proof: send a message WITHOUT the keyword → the skill is NOT active (no line `hard` for it), proving disclosure on demand.
- [ ] **Step 4: Experience assessment** — is the catalog/screen clear to a layman? Did the skill change the answer in a noticeable and correct way? Any "no" → correct before closing.
- [ ] **Step 5: Close** — screenshots (screen + conversation) as evidence; **restore** agent config and **remove** test skills from the org (bank + storage) — but KEEP the platform seed (it's catalog, not trash); skills on the living map; update `HANDOFF-harness-evolution.md`; commit `docs(harness-f2): fase 2 fechada com prova real`.
