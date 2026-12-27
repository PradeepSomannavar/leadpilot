import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONV_AGENT_B, GOV_CONV_UNASSIGNED, GOV_ORG, seedGov, sql } from "./gov-helpers";

const VECTOR = `(select array_fill(0.1::real, array[1536])::vector)`;

const AGENT = "dddd3042-1111-4000-8000-000000000001";
const SOURCE = "dddd3042-3333-4000-8000-000000000001";
const VERSION = "dddd3042-2222-4000-8000-000000000001";

const CONV_ALHEIA = "dddd3042-4444-4000-8000-000000000001";

function excerpts(): string[] {
  return sql(
    `select content from public.retrieve_top_k_chunks('${GOV_ORG}', '${VERSION}', ${VECTOR}, 10, -1) order by content;`,
  )
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

const removes = (conversation: string) =>
  sql(`select public.fn_conversa_remove_trechos_do_rag('${GOV_ORG}', '${conversation}');`).trim();

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.ai_agents (id, organization_id, name, system_prompt, kind, is_default)
      values ('${AGENT}', '${GOV_ORG}', 'Agente do RAG 3042', 'p', 'mcp_agent', false)
      on conflict do nothing;
    insert into public.ai_knowledge_sources
      (id, organization_id, agent_id, source_type, name, status, is_active)
      values ('${SOURCE}', '${GOV_ORG}', null, 'documento', 'Conversas (prova 3042)', 'ready', true)
      on conflict do nothing;
    insert into public.ai_knowledge_versions
      (id, organization_id, agent_id, knowledge_source_id, version_number, status, is_active)
      values ('${VERSION}', '${GOV_ORG}', '${AGENT}', null, 1, 'ready', true)
      on conflict do nothing;
    insert into public.ai_chunks
      (organization_id, knowledge_source_id, kb_version_id, position, content, content_hash, token_count, embedding, metadata)
      values
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 0, 'trecho A da conversa desmarcada', 'h-3042-a', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${GOV_CONV_UNASSIGNED}')),
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 1, 'trecho B da conversa desmarcada', 'h-3042-b', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${GOV_CONV_UNASSIGNED}')),
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 2, 'trecho da conversa vizinha', 'h-3042-c', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${GOV_CONV_AGENT_B}')),
        ('${GOV_ORG}', '${SOURCE}', '${VERSION}', 3, 'trecho que cita conversa de fora', 'h-3042-d', 8, ${VECTOR},
         jsonb_build_object('source_type', 'conversas', 'conversation_id', '${CONV_ALHEIA}'));
  `);
});

describe("unmark example: excerpts already learned leave RAG (#3042)", () => {
  it("conversation that is not from the organization does not erase anything", () => {
    expect(removes(CONV_ALHEIA)).toBe("0");
    expect(excerpts()).toContain("trecho que cita conversa de fora");
  });

  it("the unselected part of the conversation goes out of reach; the neighbor's is", () => {
    expect(excerpts()).toEqual([
      "trecho A da conversa desmarcada",
      "trecho B da conversa desmarcada",
      "trecho da conversa vizinha",
      "trecho que cita conversa de fora",
    ]);
    expect(removes(GOV_CONV_UNASSIGNED)).toBe("2");
    expect(excerpts()).toEqual(["trecho da conversa vizinha", "trecho que cita conversa de fora"]);
  });

  it("idempotent: second call returns 0", () => {
    expect(removes(GOV_CONV_UNASSIGNED)).toBe("0");
    expect(excerpts()).toEqual(["trecho da conversa vizinha", "trecho que cita conversa de fora"]);
  });
});
