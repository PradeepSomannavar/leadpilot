import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_CONTACT_1,
  GOV_CONV_AGENT_B,
  GOV_CONV_UNASSIGNED,
  GOV_ORG,
  seedGov,
  sql,
} from "./gov-helpers";

const VECTOR = `(select array_fill(0.1::real, array[1536])::vector)`;

const AGENT = "dddd3333-1111-4000-8000-000000000001";
const SOURCE = "dddd3333-3333-4000-8000-000000000001";
const VERSION = "dddd3333-2222-4000-8000-000000000001";

const OTHER_ORG = "dddd3333-0000-4000-8000-000000000002";
const OTHER_AGENT = "dddd3333-1111-4000-8000-000000000002";
const OTHER_SOURCE = "dddd3333-3333-4000-8000-000000000002";
const OTHER_VERSION = "dddd3333-2222-4000-8000-000000000002";

const OTHER_CONV = "dddd3333-4444-4000-8000-000000000002";

function excerptsOfOrg(): string[] {
  return sql(
    `select content from public.retrieve_top_k_chunks('${GOV_ORG}', '${VERSION}', ${VECTOR}, 10, -1) order by content;`,
  )
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

function excerptsOfOtherOrg(): string[] {
  return sql(
    `select content from public.retrieve_top_k_chunks('${OTHER_ORG}', '${OTHER_VERSION}', ${VECTOR}, 10, -1) order by content;`,
  )
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${OTHER_ORG}', 'gov-inv-2394', 'Gov Invariant 2394', 'Gov 2394')
      on conflict do nothing;
    insert into public.ai_agents (id, organization_id, name, system_prompt, kind, is_default)
      values ('${AGENT}', '${GOV_ORG}', 'Agente do RAG', 'p', 'mcp_agent', false),
             ('${OTHER_AGENT}', '${OTHER_ORG}', 'Agente vizinho', 'p', 'mcp_agent', false)
      on conflict do nothing;
    insert into public.ai_knowledge_sources
      (id, organization_id, agent_id, source_type, name, status, is_active)
      values ('${SOURCE}', '${GOV_ORG}', null, 'documento', 'Conversas (prova)', 'ready', true),
             ('${OTHER_SOURCE}', '${OTHER_ORG}', null, 'documento', 'Conversas vizinhas', 'ready', true)
      on conflict do nothing;
    insert into public.ai_knowledge_versions
      (id, organization_id, agent_id, knowledge_source_id, version_number, status, is_active)
      values ('${VERSION}', '${GOV_ORG}', '${AGENT}', null, 1, 'ready', true),
             ('${OTHER_VERSION}', '${OTHER_ORG}', '${OTHER_AGENT}', null, 1, 'ready', true)
      on conflict do nothing;
    insert into public.ai_chunks
      (organization_id, knowledge_source_id, kb_version_id, position, content, content_hash, token_count, embedding, metadata)
      values
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 0,
         'trecho A da conversa do contato 1', 'h-2394-a', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${GOV_CONV_UNASSIGNED}')),
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 1,
         'trecho B da conversa do contato 1', 'h-2394-b', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${GOV_CONV_UNASSIGNED}')),
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 2,
         'trecho da conversa do contato 2', 'h-2394-c', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${GOV_CONV_AGENT_B}')),
        ('${OTHER_ORG}', '${OTHER_SOURCE}', '${OTHER_VERSION}', 0,
         'trecho da organização vizinha', 'h-2394-d', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${OTHER_CONV}'));
  `);
});

describe("personal contact: excerpts already ingested leave the RAG (#2394)", () => {
  it("the section of the marked contact is reachable before and goes out of reach afterwards; neighbor and another organization are", () => {
    expect(excerptsOfOrg()).toEqual([
      "trecho A da conversa do contato 1",
      "trecho B da conversa do contato 1",
      "trecho da conversa do contato 2",
    ]);
    expect(excerptsOfOtherOrg()).toEqual(["trecho da organização vizinha"]);

    const removed = sql(
      `select public.fn_contato_pessoal_remove_trechos_do_rag('${GOV_ORG}', '${GOV_CONTACT_1}');`,
    ).trim();
    expect(removed).toBe("2");


    expect(excerptsOfOrg()).toEqual(["trecho da conversa do contato 2"]);
    expect(excerptsOfOtherOrg()).toEqual(["trecho da organização vizinha"]);
    expect(
      sql(`select count(*) from public.ai_chunks where organization_id = '${GOV_ORG}';`).trim(),
    ).toBe("1");
    expect(
      sql(`select count(*) from public.ai_chunks where organization_id = '${OTHER_ORG}';`).trim(),
    ).toBe("1");
  });

  it("idempotent: second call returns 0", () => {
    const removed = sql(
      `select public.fn_contato_pessoal_remove_trechos_do_rag('${GOV_ORG}', '${GOV_CONTACT_1}');`,
    ).trim();
    expect(removed).toBe("0");
    expect(excerptsOfOrg()).toEqual(["trecho da conversa do contato 2"]);
  });
});
