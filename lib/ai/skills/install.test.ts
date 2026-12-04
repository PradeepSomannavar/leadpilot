import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';

import { importSkillPackage, installPlatformSkill } from './install';
import { ALFABETO_DO_NOME_NO_STORAGE } from './package';
import type { ParsedSkillPackage } from './package';

const ORG = '11111111-0000-4000-8000-000000000001';


function poolSeq(responses: Array<{ rows?: unknown[]; rowCount?: number }>): pg.Pool {
  const query = vi.fn();
  for (const r of responses) query.mockResolvedValueOnce(r);
  return { query } as unknown as pg.Pool;
}

function stubAdmin(opts?: { failPath?: string }) {
  const uploaded: string[] = [];
  const upload = vi.fn(async (path: string) => {
    if (opts?.failPath === path) return { data: null, error: { message: 'boom' } };
    uploaded.push(path);
    return { data: { path }, error: null };
  });
  const remove = vi.fn(async (paths: string[]) => ({ data: paths.map((p) => ({ name: p })), error: null }));
  const admin = { storage: { from: () => ({ upload, remove }) } } as unknown as SupabaseClient;
  return { admin, upload, remove };
}

function makePkg(overrides: Partial<ParsedSkillPackage> = {}): ParsedSkillPackage {
  return {
    name: 'frete-gratis',
    description: 'Explica a política de frete grátis.',
    matcher: { any_keywords: ['frete'] },
    body: 'Quando o cliente perguntar sobre frete, confirme o CEP.',
    files: [
      {
        path: 'references/tabela.md',
        bytes: new TextEncoder().encode('# tabela de frete'),
        entry: { path: 'references/tabela.md', size: 18, sha256: 'a'.repeat(64), kind: 'reference' },
      },
    ],
    ...overrides,
  };
}

describe('importSkillPackage', () => {
  it("inserts version first, uploads files under {org}/{skill}/{versionId}/... and moves the pointer", async () => {
    const pool = poolSeq([
      {
        rows: [
          { id: 'ver-1', organization_id: ORG, name: 'frete-gratis', description: 'd', body: 'b', matcher: {}, created_at: new Date() },
        ],
      }, // insertSkillVersion
      { rowCount: 1 }, // setSkillPointer
    ]);
    const { admin, upload } = stubAdmin();
    const pkg = makePkg();

    const out = await importSkillPackage({ db: pool, admin }, { organizationId: ORG, pkg, createdBy: 'user-1' });

    expect(out).toEqual({ versionId: 'ver-1', name: 'frete-gratis' });
    expect(upload).toHaveBeenCalledWith(
      `${ORG}/frete-gratis/ver-1/references/tabela.md`,
      expect.anything(),
      { upsert: false },
    );
    const insertValues = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0]![1] as unknown[];
    expect(insertValues).toContain(JSON.stringify(pkg.files.map((f) => f.entry)));
  });

  it("org_id never comes from pkg: always input.organizationId", async () => {
    const pool = poolSeq([
      { rows: [{ id: 'ver-2', organization_id: ORG, name: 'x', description: 'd', body: 'b', matcher: {}, created_at: new Date() }] },
      { rowCount: 1 },
    ]);
    const { admin } = stubAdmin();
    // pkg "malicioso" com um campo organization_id estranho — install.ts não pode olhar pra ele.
    const pkg = { ...makePkg(), organizationId: 'org-evil' } as ParsedSkillPackage;

    await importSkillPackage({ db: pool, admin }, { organizationId: ORG, pkg, createdBy: null });

    const insertValues = (pool.query as ReturnType<typeof vi.fn>).mock.calls[0]![1] as unknown[];
    expect(insertValues[0]).toBe(ORG);
  });

  it("failed upload removes already uploaded files and throws; orphan version remains without pointer movement", async () => {
    const pkg = makePkg({
      files: [
        { path: 'a.md', bytes: new TextEncoder().encode('a'), entry: { path: 'a.md', size: 1, sha256: 'a'.repeat(64), kind: 'reference' } },
        { path: 'b.md', bytes: new TextEncoder().encode('b'), entry: { path: 'b.md', size: 1, sha256: 'b'.repeat(64), kind: 'reference' } },
      ],
    });
    const pool = poolSeq([
      {
        rows: [
          { id: 'ver-3', organization_id: ORG, name: pkg.name, description: pkg.description, body: pkg.body, matcher: pkg.matcher, created_at: new Date() },
        ],
      }, // só o insert — upload falha antes do setSkillPointer
    ]);
    const { admin, remove } = stubAdmin({ failPath: `${ORG}/${pkg.name}/ver-3/b.md` });

    await expect(
      importSkillPackage({ db: pool, admin }, { organizationId: ORG, pkg, createdBy: null }),
    ).rejects.toThrow();

    expect(remove).toHaveBeenCalledWith([`${ORG}/${pkg.name}/ver-3/a.md`]);
    expect((pool.query as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1); // setSkillPointer nunca chamado
  });

  it("every key crossing to Storage obeys its alphabet (shape, not stability)", async () => {
    const pool = poolSeq([
      {
        rows: [
          { id: 'ver-4', organization_id: ORG, name: 'frete gratis', description: 'd', body: 'b', matcher: {}, created_at: new Date() },
        ],
      },
      { rowCount: 1 },
    ]);
    const { admin, upload } = stubAdmin();
    const pkg = makePkg({
      name: 'frete gratis',
      files: [
        {
          path: 'references/tabela de frete.md',
          bytes: new TextEncoder().encode('# x'),
          entry: { path: 'references/tabela de frete.md', size: 3, sha256: 'a'.repeat(64), kind: 'reference' },
        },
        {
          path: 'assets/capa.png',
          bytes: new TextEncoder().encode('x'),
          entry: { path: 'assets/capa.png', size: 1, sha256: 'b'.repeat(64), kind: 'asset' },
        },
      ],
    });

    await importSkillPackage({ db: pool, admin }, { organizationId: ORG, pkg, createdBy: null });

    const keys = upload.mock.calls.map((c) => c[0] as string);
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      for (const segment of key.split('/')) expect(segment).toMatch(ALFABETO_DO_NOME_NO_STORAGE);
    }
  });
});

describe('installPlatformSkill', () => {
  it("copies platform skill_version by name into the org with forked_from_version_id and moves the pointer", async () => {
    const pool = poolSeq([
      {
        rows: [
          { id: 'plat-1', name: 'frete-gratis', description: 'd', body: 'b', matcher: { any_keywords: ['frete'] }, manifest: [] },
        ],
      },
      {
        rows: [
          { id: 'org-ver-1', organization_id: ORG, name: 'frete-gratis', description: 'd', body: 'b', matcher: { any_keywords: ['frete'] }, created_at: new Date() },
        ],
      },
      { rowCount: 1 }, // setSkillPointer
    ]);

    const out = await installPlatformSkill({ db: pool }, { organizationId: ORG, name: 'frete-gratis', createdBy: 'user-1' });

    expect(out).toEqual({ versionId: 'org-ver-1' });
    const insertValues = (pool.query as ReturnType<typeof vi.fn>).mock.calls[1]![1] as unknown[];
    expect(insertValues[0]).toBe(ORG);
    expect(insertValues).toContain('plat-1'); // forked_from_version_id aponta pra origem
  });

  it("nonexistent platform skill throws: nothing to install", async () => {
    const pool = poolSeq([{ rows: [] }]);
    await expect(
      installPlatformSkill({ db: pool }, { organizationId: ORG, name: 'sumida', createdBy: null }),
    ).rejects.toThrow();
  });
});
