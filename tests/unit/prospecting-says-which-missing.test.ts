import { describe, expect, it, vi } from "vitest";

import { ProspectingError } from "@/lib/prospecting/provider";
import * as store from "@/lib/prospecting/store";

const ORG = "0b110000-0000-4000-8000-000000000001";
const OTHER_ORG = "0b110000-0000-4000-8000-000000000009";
const AGENT = "0b110000-1111-4000-8000-000000000001";
const CHANNEL = "0b110000-2222-4000-8000-000000000002";
const PIPELINE = "0b110000-3333-4000-8000-000000000003";
const STAGE = "0b110000-4444-4000-8000-000000000004";
const QUALIFIED = "0b110000-4444-4000-8000-000000000005";
const NAME_PIPELINE = "Clínicas de Sorocaba";

const CONFIG = {
  agent_id: AGENT,
  channel_session_id: CHANNEL,
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  qualified_stage_id: QUALIFIED,
  instruction: "Oferecer uma avaliação comercial.",
  qualification: "Confirmou a necessidade e quer conversar.",
  ofertas: ["site"],
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "Avaliação de legítimo interesse nº 03/2026",
};

interface Scene {

  agente: { tool_ids: string[] | null; pipeline_ids: string[] | null } | null;

  nomeDoFunil?: string | null;

  organizacao?: string;
}

function database(scene: Scene) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (sql.includes("from ai_router_members")) {


      return { rows: [{ agent_id: AGENT, intent_name: "vendas" }] };
    }
    if (sql.includes("join ai_agent_versions")) {
      if (scene.agente === null || params[0] !== (scene.organizacao ?? ORG)) return { rows: [] };
      return { rows: [{ ...scene.agente }] };
    }
    if (sql.includes("from crm_pipelines")) {
      const name = scene.nomeDoFunil === undefined ? NAME_PIPELINE : scene.nomeDoFunil;
      return { rows: name === null ? [] : [{ name: name }] };
    }
    if (sql.includes("from channel_sessions")) {
      return { rows: [{ provider: "waha", status: "WORKING" }] };
    }
    if (sql.includes("from ai_routers")) {
      return {
        rows: [{ id: "roteador-1", name: "Roteador do comercial", config: {}, fallback_agent_id: null }],
      };
    }
    if (sql.includes("from crm_stages")) {
      return { rows: [{ id: STAGE }, { id: QUALIFIED }] };
    }
    return { rows: [] };
  });
  return { db: { query } as never, consultas: queries };
}

async function refusal(scene: Scene, org = ORG): Promise<ProspectingError> {
  const { db } = database(scene);
  try {
    await store.validateConfig(db, org, CONFIG as never);
  } catch (error) {
    if (error instanceof ProspectingError) return error;
    throw error;
  }
  throw new Error("validateConfig aceitou um agente que não serve para a campanha");
}

describe("validateConfig — each agent fault has YOUR phrase", () => {
  it("without the tool: the phrase names 'Move stage opportunity' and does not talk about a funnel", async () => {
    const error = await refusal({ agente: { tool_ids: ["crm_get_lead"], pipeline_ids: [PIPELINE] } });

    expect(error.message).toContain('Turn on "Move opportunity between stages" in the agent\'s "Organizes the system" tab.');

    expect(error.message).toContain("Organizes the system");

    expect(error.message).not.toContain("doesn't have access to the pipeline");
  });

  it("with the tool and without the funnel: the sentence mentions the funnel BY NAME", async () => {
    const error = await refusal({
      agente: { tool_ids: ["crm_move_lead_stage"], pipeline_ids: [] },
    });

    expect(error.message).toContain(`doesn't have access to the pipeline "${NAME_PIPELINE}"`);
    expect(error.message).toContain('"Which deals it can work on"');
    expect(error.message).not.toContain("Move opportunity between stages");
  });

  it("both together: the TWO causes appear, in that order", async () => {
    const error = await refusal({ agente: { tool_ids: [], pipeline_ids: null } });

    const tool = error.message.indexOf("Move opportunity between stages");
    const pipeline = error.message.indexOf("doesn't have access to the pipeline");
    expect(tool, "a falta da ferramenta sumiu da frase").toBeGreaterThanOrEqual(0);
    expect(pipeline, "a falta do funil sumiu da frase").toBeGreaterThanOrEqual(0);
    expect(tool).toBeLessThan(pipeline);
  });

  it("the sentence says that the campaign reads the PUBLISHED VERSION", async () => {
    const error = await refusal({ agente: { tool_ids: [], pipeline_ids: [] } });
    expect(error.message).toContain("published version");
    expect(error.message).toContain("the adjustment only applies after publishing.");
  });

  it("draft with ability turned on and old published version: keeps refusing", async () => {
    const { db, consultas: queries } = database({ agente: { tool_ids: [], pipeline_ids: [] } });
    await expect(store.validateConfig(db, ORG, CONFIG as never)).rejects.toThrow(
      /published version/,
    );
    const ofVersion = queries.find((c) => c.sql.includes("join ai_agent_versions"));
    expect(ofVersion?.sql).toContain("published_version_id");
    expect(ofVersion?.sql).toContain("v.status='published'");
  });

  it("full published agent: no refusal, nor querying the funnel name", async () => {
    const { db, consultas: queries } = database({
      agente: { tool_ids: ["crm_move_lead_stage"], pipeline_ids: [PIPELINE] },
    });

    const config = await store.validateConfig(db, ORG, CONFIG as never);

    expect(config.pipeline_id).toBe(PIPELINE);
    expect(queries.some((c) => c.sql.includes("from crm_pipelines"))).toBe(false);
  });

  it("other organization does not inherit the row: agent is not found", async () => {
    const error = await refusal(
      { agente: { tool_ids: ["crm_move_lead_stage"], pipeline_ids: [PIPELINE] }, organizacao: OTHER_ORG },
      ORG,
    );

    expect(error.message).toBe("Choose a published agent in automatic operation.");
  });

  it("takes the wire code and the agent ID to the screen to assemble the link", async () => {
    const error = await refusal({ agente: { tool_ids: [], pipeline_ids: [] } });

    expect(error.codigo).toBe("prospecting_agent_incompleto");
    expect(error.status).toBe(422);
    expect(error.escopo).toBe("campanha");
    expect(error.detalhes).toMatchObject({
      agent_id: AGENT,
      pipeline_id: PIPELINE,
      faltando: ["ferramenta", "funil"],
    });
  });

  it("funnel without a name in the bank: the sentence does not invent a name or show uuid", async () => {
    const error = await refusal({
      agente: { tool_ids: ["crm_move_lead_stage"], pipeline_ids: [] },
      nomeDoFunil: null,
    });

    expect(error.message).toContain("The published agent doesn't have access to this campaign's pipeline.");
    expect(error.message).not.toContain(PIPELINE);
  });
});

describe("absencesDoAgentePublicado — the rule, without a bench in the middle", () => {
  const faltas = (
    agent: { tool_ids: string[] | null; pipeline_ids: string[] | null },
    name: string | null = NAME_PIPELINE,
  ) => store.publishedAgentGaps(agent, { id: PIPELINE, name: name });

  it("complete agent does not generate any faults", () => {
    expect(faltas({ tool_ids: ["crm_move_lead_stage"], pipeline_ids: [PIPELINE] })).toEqual([]);
  });

  it("each fault has its cause — the server screen uses this in `details.faltando`", () => {
    expect(faltas({ tool_ids: [], pipeline_ids: [] }).map((f) => f.causa)).toEqual([
      "ferramenta",
      "funil",
    ]);
  });

  it("the funnel marked by id, not by name: the same name in another funnel is not valid", () => {
    const other = store.publishedAgentGaps(
      { tool_ids: ["crm_move_lead_stage"], pipeline_ids: ["outro-funil-qualquer"] },
      { id: PIPELINE, name: NAME_PIPELINE },
    );
    expect(other.map((f) => f.causa)).toEqual(["funil"]);
  });

  it("the message is the sentences + the closing of the published version, once", () => {
    const list = faltas({ tool_ids: [], pipeline_ids: [] });
    const message = store.incompleteAgentMessage(list);
    expect(message).toBe(`${list.map((f) => f.frase).join(" ")} ${store.PUBLISHED_VERSION_CLOSING}`);


    expect(message.split("published version")).toHaveLength(2);
  });
});
