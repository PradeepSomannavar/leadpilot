import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_VIEWER, seedGov, sql } from "./gov-helpers";


const NEIGHBORORG = "dddddddd-0000-4000-8000-000000000001";
const NEIGHBORAGENT = "dddddddd-2222-4000-8000-000000000001";
const NEIGHBORSOURCE = "dddddddd-3333-4000-8000-000000000001";
const NEIGHBORKBV = "dddddddd-4444-4000-8000-000000000001";
const NEIGHBORCHUNK = "dddddddd-5555-4000-8000-000000000001";
const SEGREDONEIGHBOR = "SEGREDO DA ORG VIZINHA: tabela de precos interna";


const HOME_AGENT = "dddddddd-2222-4000-8000-000000000002";
const HOME_SOURCE = "dddddddd-3333-4000-8000-000000000002";
const HOME_KBV = "dddddddd-4444-4000-8000-000000000002";
const HOME_CHUNK = "dddddddd-5555-4000-8000-000000000002";

const EMBEDDING = "array_fill(0.1::real, array[1536])::vector";

function seedKb(): void {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${NEIGHBORORG}', 'viz-inv', 'Vizinha Invariant Org', 'Vizinha Inv')
      on conflict do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt) values
      ('${NEIGHBORAGENT}', '${NEIGHBORORG}', 'Agente Vizinho', 'prompt vizinho'),
      ('${HOME_AGENT}',    '${GOV_ORG}',     'Agente Casa',    'prompt casa')
      on conflict do nothing;

    insert into public.ai_knowledge_sources (id, organization_id, agent_id, source_type, name, status) values
      ('${NEIGHBORSOURCE}', '${NEIGHBORORG}', '${NEIGHBORAGENT}', 'faq', 'Fonte Vizinha', 'ready'),
      ('${HOME_SOURCE}',    '${GOV_ORG}',     '${HOME_AGENT}',    'faq', 'Fonte Casa',    'ready')
      on conflict do nothing;

    insert into public.ai_knowledge_versions (id, organization_id, agent_id, version_number, is_active) values
      ('${NEIGHBORKBV}', '${NEIGHBORORG}', '${NEIGHBORAGENT}', 1, true),
      ('${HOME_KBV}',    '${GOV_ORG}',     '${HOME_AGENT}',    1, true)
      on conflict do nothing;

    insert into public.ai_chunks
      (id, organization_id, knowledge_source_id, kb_version_id, position, content,
       content_hash, token_count, embedding, metadata)
    values
      ('${NEIGHBORCHUNK}', '${NEIGHBORORG}', '${NEIGHBORSOURCE}', '${NEIGHBORKBV}',
       0, '${SEGREDONEIGHBOR}', 'hash-viz', 9, ${EMBEDDING}, '{}'::jsonb),
      ('${HOME_CHUNK}', '${GOV_ORG}', '${HOME_SOURCE}', '${HOME_KBV}',
       0, 'conteudo da propria organizacao', 'hash-casa', 9, ${EMBEDDING}, '{}'::jsonb)
      on conflict do nothing;
  `);
}

function call(userId: string, select: string): { ok: boolean; stderr: string } {
  try {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${select}
    `);
    return { ok: true, stderr: out };
  } catch (err) {
    return { ok: false, stderr: (err as { stderr?: string }).stderr ?? String(err) };
  }
}

beforeAll(() => {
  seedGov();
  seedKb();
});

describe("0149 — define checks the organization of the caller", () => {
  it("CONTROL: RLS already bars the DIRECT path (otherwise the hole would be in the table, not in the function)", () => {
    const direct = call(
      GOV_VIEWER,
      `select count(*) from public.ai_chunks where organization_id = '${NEIGHBORORG}';`,
    );
    expect(direct.ok).toBe(true);
    expect(direct.stderr.trim().endsWith("0")).toBe(true);
  });

  it("viewer DOES NOT emit event in NEIGHBOR organization (emit_event)", () => {
    const r = call(
      GOV_VIEWER,
      `select public.emit_event('lead.moved', 'lead', null, '{}'::jsonb, '{}'::jsonb, '${NEIGHBORORG}');`,
    );
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain("caller_not_authorized_for_org");
  });

  it("viewer DOES NOT read the NEIGHBOR knowledge base (retrieve_top_k_chunks)", () => {
    const r = call(
      GOV_VIEWER,
      `select content from public.retrieve_top_k_chunks('${NEIGHBORORG}', '${NEIGHBORKBV}', ${EMBEDDING}, 5, -1);`,
    );
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain("caller_not_authorized_for_org");

    expect(r.stderr).not.toContain(SEGREDONEIGHBOR);
  });

  it("POSITIVE CONTROL: viewer ISSUES event in OWN organization", () => {
    const r = call(
      GOV_VIEWER,
      `select public.emit_event('lead.moved', 'lead', null, '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}');`,
    );
    expect(r.ok).toBe(true);
  });

  it("POSITIVE CONTROL: viewer READS the organization’s OWN knowledge base", () => {
    const r = call(
      GOV_VIEWER,
      `select content from public.retrieve_top_k_chunks('${GOV_ORG}', '${HOME_KBV}', ${EMBEDDING}, 5, -1);`,
    );
    expect(r.ok).toBe(true);
    expect(r.stderr).toContain("conteudo da propria organizacao");
  });

  it("POSITIVE CONTROL: worker (service_role, no JWT) issues in any organization", () => {


    const out = sql(`
      set role service_role;
      select public.emit_event('worker.tick', 'system', null, '{}'::jsonb, '{}'::jsonb, '${NEIGHBORORG}') is not null;
    `);
    expect(out.trim().endsWith("t")).toBe(true);
  });
});
