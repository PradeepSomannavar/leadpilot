import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  listarMateriaisDoAgente,
  prepararMaterialDaEmpresa,
} from "@/lib/agent-engine/agent/materiais-da-empresa";

import { DOCUMENT_MIMES } from "@/lib/messaging/media/upload-validation";
import { BUCKET_DOS_MATERIAIS, TAMANHO_MAXIMO_DO_MATERIAL } from "@/lib/materiais/materiais";

import { countAs, lastLine, sql } from "./gov-helpers";

const ORG = "c4a7e012-0000-4000-8000-00000000000a";
const ORG_B = "c4a7e012-0000-4000-8000-00000000000b";
const AGENT = "c4a7e012-1111-4000-8000-00000000000a";
const AGENT_B = "c4a7e012-1111-4000-8000-00000000000b";
const MATERIAL = "c4a7e012-2222-4000-8000-00000000000a";
const MATERIAL_B = "c4a7e012-2222-4000-8000-00000000000b";
const FILE = `${ORG}/11111111-2222-4333-8444-55555555555a.pdf`;
const FILE_B = `${ORG_B}/11111111-2222-4333-8444-55555555555b.pdf`;


function refusal(script: string): string {
  try {
    sql(script);
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? "";
  }
  throw new Error("a escrita deveria ter sido recusada, e passou");
}

function objectsVisible(userId: string): number | "negado" {
  try {
    return countAs(
      userId,
      `select count(*) from storage.objects where bucket_id = '${BUCKET_DOS_MATERIAIS}';`,
    );
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? "";
    if (/permission denied|row-level security/i.test(stderr)) return "negado";
    throw err;
  }
}

sql(`
  do $t$ begin
    if not (select c.relrowsecurity
              from pg_class c
              join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'storage' and c.relname = 'objects') then
      -- O stub do harness nasce sem RLS; o Supabase real nasce com ela ligada.
      alter table storage.objects enable row level security;
    end if;
  end $t$;

  insert into auth.users (id, email) values
    ('${AGENT}', 'materiais-agent-a@invariant.test'),
    ('${AGENT_B}', 'materiais-agent-b@invariant.test')
    on conflict (id) do nothing;

  insert into public.organizations (id, slug, legal_name, display_name) values
    ('${ORG}', 'materiais-inv-a', 'Materiais Invariant A', 'Materiais A'),
    ('${ORG_B}', 'materiais-inv-b', 'Materiais Invariant B', 'Materiais B')
    on conflict (id) do nothing;

  insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
    ('${AGENT}', '${ORG}', 'agent', now()),
    ('${AGENT_B}', '${ORG_B}', 'agent', now())
    on conflict do nothing;

  insert into public.ai_agents (id, organization_id, name, system_prompt) values
    ('${AGENT}', '${ORG}', 'Agente do invariante A', 'oi'),
    ('${AGENT_B}', '${ORG_B}', 'Agente do invariante B', 'oi')
    on conflict (id) do nothing;

  insert into public.crm_materiais
    (id, organization_id, nome, storage_path, mime, tamanho, quando_enviar, legenda)
  values
    ('${MATERIAL}', '${ORG}', 'Catálogo A', '${FILE}', 'application/pdf', 1000, 'quando pedirem o catálogo', 'Segue o catálogo'),
    ('${MATERIAL_B}', '${ORG_B}', 'Catálogo B', '${FILE_B}', 'application/pdf', 1000, 'quando pedirem o catálogo', 'Segue o catálogo')
  on conflict (id) do nothing;

  insert into public.crm_materiais_do_agente (organization_id, agent_id, material_id) values
    ('${ORG}', '${AGENT}', '${MATERIAL}'),
    ('${ORG_B}', '${AGENT_B}', '${MATERIAL_B}')
  on conflict do nothing;

  insert into storage.objects (bucket_id, name) values
    ('${BUCKET_DOS_MATERIAIS}', '${FILE}'),
    ('${BUCKET_DOS_MATERIAIS}', '${FILE_B}')
  on conflict do nothing;
`);

describe("crm_materiais — the organization line, in both directions", () => {
  it("member of org A reads the material and the link itself (positive control)", () => {
    expect(countAs(AGENT, `select count(*) from public.crm_materiais where id = '${MATERIAL}';`)).toBe(1);
    expect(
      countAs(
        AGENT,
        `select count(*) from public.crm_materiais_do_agente where material_id = '${MATERIAL}';`,
      ),
    ).toBe(1);
  });

  it("member of org A reads ZERO material from org B — and vice versa", () => {
    expect(countAs(AGENT, `select count(*) from public.crm_materiais where organization_id = '${ORG_B}';`)).toBe(0);
    expect(countAs(AGENT_B, `select count(*) from public.crm_materiais where organization_id = '${ORG}';`)).toBe(0);
  });

  it("the agent↔material connection also does not cross", () => {
    expect(
      countAs(
        AGENT,
        `select count(*) from public.crm_materiais_do_agente where organization_id = '${ORG_B}';`,
      ),
    ).toBe(0);
    expect(
      countAs(
        AGENT_B,
        `select count(*) from public.crm_materiais_do_agente where organization_id = '${ORG}';`,
      ),
    ).toBe(0);
  });

  it("member does not WRITE: the registration belongs to the server, not PostgREST", () => {
    const error = refusal(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${AGENT}"}', false);
      insert into public.crm_materiais (organization_id, nome, storage_path, mime, tamanho)
        values ('${ORG}', 'Forjado', '${ORG}/forjado.pdf', 'application/pdf', 10);
    `);
    expect(error).toMatch(/permission denied|row-level security/i);
  });
});

describe("storage — the file only goes out through the server port", () => {
  it(`bucket ${BUCKET_DOS_MATERIAIS} exists PRIVATE, with the upload ceiling and allowlist`, () => {
    const row = lastLine(
      sql(`select public::text || '|' || file_size_limit::text
             from storage.buckets where id = '${BUCKET_DOS_MATERIAIS}';`),
    );
    expect(row).toBe(`false|${TAMANHO_MAXIMO_DO_MATERIAL}`);

    const types = new Set(
      lastLine(
        sql(`select coalesce(array_to_string(allowed_mime_types, ','), 'NULO')
               from storage.buckets where id = '${BUCKET_DOS_MATERIAIS}';`),
      ).split(","),
    );


    for (const mime of DOCUMENT_MIMES) expect(types.has(mime), `bucket sem ${mime}`).toBe(true);
    for (const image of ["image/jpeg", "image/png"]) expect(types.has(image)).toBe(true);
  });

  it("NO storage.objects policy names the bucket — only the service_role reads and writes", () => {
    const policies = lastLine(
      sql(`select coalesce(string_agg(policyname, ',' order by policyname), 'NENHUMA')
             from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual, '') || coalesce(with_check, '')) like '%${BUCKET_DOS_MATERIAIS}%';`),
    );
    expect(policies).toBe("NENHUMA");
  });

  it("member of NO organization reaches objects directly (zero by client)", () => {


    expect([0, "negado"]).toContain(objectsVisible(AGENT));
    expect([0, "negado"]).toContain(objectsVisible(AGENT_B));
  });

  it("both files exist (positive instrument control)", () => {
    const total = lastLine(
      sql(`select count(*) from storage.objects where bucket_id = '${BUCKET_DOS_MATERIAIS}'
             and name in ('${FILE}', '${FILE_B}');`),
    );
    expect(Number(total)).toBe(2);
  });
});

describe("the bank holds what TypeScript also checks", () => {
  it("storage_path of ANOTHER organization is refused by CHECK", () => {
    const error = refusal(`
      insert into public.crm_materiais (organization_id, nome, storage_path, mime, tamanho)
        values ('${ORG}', 'Caminho alheio', '${FILE_B}', 'application/pdf', 10);
    `);
    expect(error).toMatch(/crm_materiais_caminho_da_organizacao|check constraint/i);
    expect(
      lastLine(sql(`select count(*) from public.crm_materiais where nome = 'Caminho alheio';`)),
    ).toBe("0");
  });

  it("linking the agent from org A to a material from org B is rejected by the trigger", () => {
    const error = refusal(`
      insert into public.crm_materiais_do_agente (organization_id, agent_id, material_id)
        values ('${ORG}', '${AGENT}', '${MATERIAL_B}');
    `);
    expect(error).toMatch(/não é da organização/);
    expect(
      lastLine(
        sql(`select count(*) from public.crm_materiais_do_agente
              where organization_id = '${ORG}' and material_id = '${MATERIAL_B}';`),
      ),
    ).toBe("0");
  });

  it("no new table was left without RLS", () => {
    const without = lastLine(
      sql(`select coalesce(string_agg(c.relname, ',' order by c.relname), 'NENHUMA')
             from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r'
              and c.relname in ('crm_materiais', 'crm_materiais_do_agente')
              and c.relrowsecurity = false;`),
    );
    expect(without).toBe("NENHUMA");
  });
});

describe("the preparation of the shipment only finds material from the organization ITSELF", () => {
  const pool = new pg.Pool({
    connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
    max: 2,
  });
  afterAll(() => pool.end());
  const CONVERSATION = "c4a7e012-3333-4000-8000-00000000000a";

  it("the list offered to agent A does not contain material from org B", async () => {
    const list = await listarMateriaisDoAgente(pool, { tenantId: ORG, agentId: AGENT, canal: "whatsapp" });
    expect(list.map((m) => m.id)).toEqual([MATERIAL]);
  });

  it.each([
    ["no turno do agente A", AGENT],
    ["por token, sem agente", null],
  ])("id of org B requested on behalf of org A (%s): not found, nothing copied", async (caseValue, agentId) => {
    const copy = vi.fn(async () => true);
    const r = await prepararMaterialDaEmpresa(pool, copy, {
      tenantId: ORG,
      agentId,
      conversationId: CONVERSATION,
      materialId: MATERIAL_B,
      canal: "whatsapp",
      clientePediu: true,
    });
    expect(r).toMatchObject({ ok: false, code: "material_nao_encontrado" });
    expect(copy).not.toHaveBeenCalled();
  });

  it("positive control: the org's own material goes to its conversation folder", async () => {
    const copy = vi.fn(async () => true);
    const r = await prepararMaterialDaEmpresa(pool, copy, {
      tenantId: ORG,
      agentId: AGENT,
      conversationId: CONVERSATION,
      materialId: MATERIAL,
      canal: "whatsapp",
    });
    expect(r).toMatchObject({ ok: true, material: { id: MATERIAL } });
    expect(copy).toHaveBeenCalledWith(FILE, expect.stringMatching(new RegExp(`^${ORG}/${CONVERSATION}/material-`)));
  });
});
