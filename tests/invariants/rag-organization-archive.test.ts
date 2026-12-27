import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  GOV_VIEWER,
  columnExists,
  countAs,
  indexExists,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const AGENT = "dddddddd-1111-4000-8000-000000000001";
const AGENT_B = "dddddddd-1111-4000-8000-000000000002";
const VERSION = "dddddddd-2222-4000-8000-000000000001";
const VERSION_B = "dddddddd-2222-4000-8000-000000000002";
const SOURCE = "dddddddd-3333-4000-8000-000000000001";
const SOURCE_B = "dddddddd-3333-4000-8000-000000000002";
const KBV_LEGADA = "dddddddd-4444-4000-8000-000000000001";
const CRED = "dddddddd-5555-4000-8000-000000000001";



const VECTOR = `(select array_fill(0.1::real, array[1536])::vector)`;

function seedAcervo(): void {
  sql(`
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4, validated_at)
      values ('${CRED}', '${GOV_ORG}', 'openai', 'Chave do acervo',
              '\\x01'::bytea, '\\x02'::bytea, '\\x03'::bytea, '4242', now())
      on conflict do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt, kind, is_default)
      values ('${AGENT}', '${GOV_ORG}', 'Acervo A', 'p', 'mcp_agent', false),
             ('${AGENT_B}', '${GOV_ORG}', 'Acervo B', 'p', 'mcp_agent', false)
      on conflict do nothing;

    -- DUAS fontes do MESMO tipo, ativas, na mesma organização. Era exatamente o
    -- que o índice único derrubado impedia.
    insert into public.ai_knowledge_sources
      (id, organization_id, agent_id, source_type, name, status, is_active)
      values ('${SOURCE}', '${GOV_ORG}', null, 'documento', 'Manual do suporte', 'ready', true),
             ('${SOURCE_B}', '${GOV_ORG}', null, 'documento', 'Tabela de comissões', 'ready', true)
      on conflict do nothing;

    -- UMA versão de índice compartilhada pelas duas fontes: é a forma das
    -- versões anteriores à 0181, e ela precisa continuar funcionando.
    insert into public.ai_knowledge_versions
      (id, organization_id, agent_id, knowledge_source_id, version_number, status, is_active)
      values ('${KBV_LEGADA}', '${GOV_ORG}', '${AGENT}', null, 1, 'ready', true)
      on conflict do nothing;

    update public.ai_knowledge_sources
       set active_kb_version_id = '${KBV_LEGADA}'
     where id in ('${SOURCE}', '${SOURCE_B}');

    insert into public.ai_chunks
      (organization_id, knowledge_source_id, kb_version_id, position, content, content_hash, token_count, embedding)
      values ('${GOV_ORG}', '${SOURCE}', '${KBV_LEGADA}', 0, 'trecho do manual do suporte', 'h1', 6, ${VECTOR}),
             ('${GOV_ORG}', '${SOURCE_B}', '${KBV_LEGADA}', 0, 'trecho da tabela de comissoes', 'h2', 6, ${VECTOR})
      on conflict do nothing;

    insert into public.ai_agent_versions
      (id, organization_id, agent_id, version_number, system_prompt, provider, model,
       credential_id, channel_session_id, status, knowledge_source_ids)
      values ('${VERSION}', '${GOV_ORG}', '${AGENT}', 1, 'p', 'openai', 'gpt-5-mini',
              '${CRED}', '${GOV_SESSION}', 'draft', array['${SOURCE}']::uuid[]),
             ('${VERSION_B}', '${GOV_ORG}', '${AGENT_B}', 1, 'p', 'openai', 'gpt-5-mini',
              '${CRED}', '${GOV_SESSION}', 'draft', array['${SOURCE_B}']::uuid[])
      on conflict do nothing;
  `);
}

function excerptsOf(sources: string[]): string[] {
  const list = sources.map((f) => `'${f}'`).join(",");
  const out = sql(`
    select content from public.fn_buscar_trechos_das_fontes(
      '${GOV_ORG}', array[${list}]::uuid[], ${VECTOR}, 10, -1
    ) order by content;
  `);
  return out.split("\n").filter((l) => l.trim().length > 0);
}

beforeAll(() => {
  seedGov();
  seedAcervo();
});

describe("0181 — the collection no longer belongs to an agent", () => {
  it("the source may not have an agent: `agent_id` is nullable", () => {
    expect(
      sql(`
        select is_nullable from information_schema.columns
         where table_schema='public' and table_name='ai_knowledge_sources' and column_name='agent_id';
      `),
    ).toBe("YES");
  });

  it("the index that gave ONE material per category per agent no longer exists", () => {
    expect(indexExists("ai_knowledge_sources_unique_per_agent")).toBe(false);
  });

  it("two ACTIVE sources of the same type coexist in the organization", () => {


    expect(
      Number(
        sql(`
          select count(*) from public.ai_knowledge_sources
           where organization_id='${GOV_ORG}' and source_type='documento' and is_active;
        `),
      ),
    ).toBeGreaterThanOrEqual(2);
  });

  it("duplicate name in the SAME organization is rejected — this is how the person distinguishes", () => {
    let refused = false;
    try {
      sql(`
        insert into public.ai_knowledge_sources
          (organization_id, source_type, name, status, is_active)
          values ('${GOV_ORG}', 'faq', 'Manual do suporte', 'ready', true);
      `);
    } catch (err) {
      refused = /duplicate key|unique/i.test(String((err as { stderr?: string }).stderr ?? err));
    }
    expect(refused, "dois materiais ativos com o mesmo nome passaram").toBe(true);
  });

  it("filing halfway is refused by the bank", () => {


    let refused = false;
    try {
      sql(`
        update public.ai_knowledge_sources
           set status='archived'
         where id='${SOURCE_B}';
      `);
    } catch (err) {
      refused = /arquivada_nao_e_ativa|check constraint/i.test(
        String((err as { stderr?: string }).stderr ?? err),
      );
    }
    expect(refused, "arquivou e deixou a fonte ativa").toBe(true);
  });
});

describe("0181 — the search returns only material that the agent can read", () => {
  it("each assistant receives HIS collection", () => {
    expect(excerptsOf([SOURCE])).toEqual(["trecho do manual do suporte"]);
    expect(excerptsOf([SOURCE_B])).toEqual(["trecho da tabela de comissoes"]);
  });

  it("a LEGACY version (multi-source) continues to respond by source", () => {
    const together = excerptsOf([SOURCE, SOURCE_B]);
    expect(together).toHaveLength(2);
  });

  it("empty list returns empty — failure CLOSED, not 'all'", () => {
    expect(excerptsOf([])).toEqual([]);
  });

  it("ARCHIVED source leaves the search without having to delete any chunk", () => {
    sql(`
      update public.ai_knowledge_sources
         set status='archived', is_active=false
       where id='${SOURCE_B}';
    `);
    expect(excerptsOf([SOURCE_B])).toEqual([]);

    sql(`
      update public.ai_knowledge_sources
         set status='ready', is_active=true
       where id='${SOURCE_B}';
    `);
    expect(excerptsOf([SOURCE_B])).toHaveLength(1);
  });

  it("material indexed with ANOTHER model is left out — unmatched vector answers wrong", () => {
    sql(`update public.ai_knowledge_versions set embedding_model='outro-modelo' where id='${KBV_LEGADA}';`);
    const out = sql(`
      select count(*) from public.fn_buscar_trechos_das_fontes(
        '${GOV_ORG}', array['${SOURCE}']::uuid[], ${VECTOR}, 10, -1, 'openai/text-embedding-3-small'
      );
    `);
    expect(Number(out), "trecho de outro modelo entrou na busca").toBe(0);



    sql(`update public.ai_knowledge_versions set embedding_model='openai/text-embedding-3-small' where id='${KBV_LEGADA}';`);
    const ok = sql(`
      select count(*) from public.fn_buscar_trechos_das_fontes(
        '${GOV_ORG}', array['${SOURCE}']::uuid[], ${VECTOR}, 10, -1, 'openai/text-embedding-3-small'
      );
    `);
    expect(Number(ok)).toBe(1);
  });

  it("function is not reachable by anonymous key", () => {


    const grants = sql(`
      select coalesce(string_agg(distinct grantee, ','), '') from information_schema.role_routine_grants
       where routine_schema='public' and routine_name='fn_buscar_trechos_das_fontes'
         and grantee in ('anon','PUBLIC');
    `);
    expect(grants.trim()).toBe("");
  });
});

describe("0181 — scope lives in published version", () => {
  it("`knowledge_source_ids` exists in ai_agent_versions", () => {
    expect(columnExists("ai_agent_versions", "knowledge_source_ids")).toBe(true);
  });

  it("PUBLISHED version does not change collection without becoming a new version", () => {
    sql(`update public.ai_agent_versions set status='published' where id='${VERSION}';`);
    let refused = false;
    try {
      sql(`
        update public.ai_agent_versions
           set knowledge_source_ids = array['${SOURCE_B}']::uuid[]
         where id='${VERSION}';
      `);
    } catch (err) {
      refused = /imutável|immutable/i.test(String((err as { stderr?: string }).stderr ?? err));
    }
    sql(`update public.ai_agent_versions set status='draft' where id='${VERSION}';`);
    expect(
      refused,
      "escopo de leitura editável em versão publicada é a própria ausência de escopo",
    ).toBe(true);
  });

  it("DRAFT version changes normally (positive pair)", () => {

    sql(`
      update public.ai_agent_versions
         set knowledge_source_ids = array['${SOURCE}']::uuid[]
       where id='${VERSION}';
    `);
    expect(
      sql(`select array_length(knowledge_source_ids, 1) from public.ai_agent_versions where id='${VERSION}';`),
    ).toBe("1");
  });
});

describe("0181 — weakest paper does not delete knowledge base", () => {
  it("viewer READS the collection (the screen is accurate)", () => {
    expect(
      countAs(GOV_VIEWER, `select count(*) from public.ai_knowledge_sources where organization_id='${GOV_ORG}';`),
    ).toBeGreaterThan(0);
  });

  it("viewer DOES NOT delete knowledge source", () => {
    expect(
      writeCountAs(GOV_VIEWER, `delete from public.ai_knowledge_sources where id='${SOURCE}'`),
    ).toBe(0);
  });

  it("viewer DOES NOT delete indexed section", () => {
    expect(
      writeCountAs(GOV_VIEWER, `delete from public.ai_chunks where organization_id='${GOV_ORG}'`),
    ).toBe(0);
  });

  it("manager EDIT the collection — the positive pair of the gate", () => {


    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.ai_knowledge_sources set name='Manual do suporte' where id='${SOURCE}'`,
      ),
    ).toBe(1);
  });

  it("admin deletes indexed section — the positive pair of the engine's write gate", () => {
    expect(
      writeCountAs(
        GOV_ADMIN,
        `update public.ai_chunks set content = content where organization_id='${GOV_ORG}'`,
      ),
    ).toBeGreaterThan(0);
  });

  it("`anon` does not have any GRANT in the four tables in the collection", () => {
    const grants = sql(`
      select coalesce(string_agg(distinct table_name, ','), '') from information_schema.role_table_grants
       where grantee='anon'
         and table_name in ('ai_chunks','ai_faq_items','ai_knowledge_sources','ai_knowledge_versions');
    `);
    expect(grants.trim()).toBe("");
  });
});
