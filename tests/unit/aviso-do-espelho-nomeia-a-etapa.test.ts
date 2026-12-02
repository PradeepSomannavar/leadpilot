import { describe, expect, it } from "vitest";

import {
  abreAvisoDoEspelhoRecusado,
  avisoDoEspelhoRecusado,
  mirrorLeadStageToCrm,
} from "@/lib/agent-engine/edge/crm/move-lead-stage";

const ORG = "org-1";
const CONTACT = "contato-1";
const PIPELINE = "pipe-1";

type Answer = { data: unknown; error: { message: string } | null };

interface Scenario {
  leads?: Answer;
  stages?: Answer;
  funil?: Answer;
}

function pipelineOfTeste(stages: unknown[]): Answer {
  return { data: stages, error: null };
}

function fakeAdmin(c: Scenario = {}) {
  const leads = c.leads ?? {
    data: [
      {
        id: "lead-1",
        organization_id: ORG,
        pipeline_id: PIPELINE,
        stage_id: "s1",
        status: "open",
        created_at: "2026-01-01T00:00:00Z",
        last_activity_at: null,
        custom_fields: null,
        won_reason: null,
      },
    ],
    error: null,
  };
  const stages = c.stages ?? pipelineOfTeste([]);
  const pipeline = c.funil ?? { data: { settings: { fields: [] } }, error: null };
  return {
    rpc: () => Promise.resolve({ data: null, error: null }),
    from(table: string) {
      const b = {
        select: () => b,
        update: () => b,
        eq: () => b,
        maybeSingle: () =>
          Promise.resolve(table === "crm_pipelines" ? pipeline : { data: { name: "s1" }, error: null }),
        then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
          Promise.resolve(table === "crm_leads" ? leads : stages).then(onF, onR),
      };
      return b;
    },
  } as never;
}

const cfg = (c: Scenario = {}) => ({ supabase: fakeAdmin(c) }) as never;


const pipelineWithLoss = (nameOfLoss: string) =>
  pipelineOfTeste([
    { id: "s1", name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false, is_lost: false },
    { id: "s9", name: nameOfLoss, agent_stage_hint: "lost", is_archived: false, is_lost: true },
  ]);

async function noticeThatArrivesInCentral(
  c: Scenario,
  toStage: string,
  pipelineIds?: readonly string[],
): Promise<{ motivo: string; nomeDaEtapa: string | undefined; titulo: string; corpo: string }> {
  const mirror = await mirrorLeadStageToCrm({} as never, cfg(c), {
    tenantId: ORG,
    leadId: CONTACT,
    toStage: toStage as never,
    ...(pipelineIds !== undefined ? { pipelineIds } : {}),
  });
  if (mirror.ok) throw new Error("esperava recusa do espelho");

  const calls: Array<{ params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ params });
      return { rows: [] };
    },
  };
  await abreAvisoDoEspelhoRecusado(db as never, ORG, {
    ...(mirror.negocioId !== undefined ? { negocioId: mirror.negocioId } : {}),
    motivo: mirror.reason,
    detalhe: mirror.detail,
    etapaDeDestino: toStage,
    ...(mirror.stageName !== undefined ? { etapaDoFunil: mirror.stageName } : {}),
  });

  if (calls.length !== 1) throw new Error(`esperava 1 item na Central, veio ${calls.length}`);

  const params = calls[0]!.params;
  return {
    motivo: mirror.reason,
    nomeDaEtapa: mirror.stageName,
    titulo: params[3] as string,
    corpo: params[4] as string,
  };
}

describe("mirror warning names the FUNNEL step, not the inner step (#3148)", () => {
  it("(a) loss without reason shows the name of the funnel and NEVER the internal label", async () => {
    const a = await noticeThatArrivesInCentral({ stages: pipelineWithLoss("Lost") }, "lost");

    expect(a.motivo).toBe("perda_sem_motivo");

    expect(a.nomeDaEtapa).toBe("Lost");
    expect(a.corpo).toContain('should go to "Lost"');

    expect(a.corpo).not.toContain('should go to "lost"');
    expect(a.titulo).toBe("The assistant tried to mark a deal as lost — and that requires a reason");
  });

  it("(b) the name is that of the tenant's PIPELINE — in Spanish, and without our translation", async () => {


    const a = await noticeThatArrivesInCentral({ stages: pipelineWithLoss("Perdido por precio") }, "lost");

    expect(a.motivo).toBe("perda_sem_motivo");
    expect(a.nomeDaEtapa).toBe("Perdido por precio");
    expect(a.corpo).toContain('should go to "Perdido por precio"');
    expect(a.corpo).not.toContain('should go to "lost"');
  });

  it("(c) without a resolved name, the warning appears in readable text — and does not leak the internal label", async () => {


    const a = await noticeThatArrivesInCentral({ stages: pipelineWithLoss("Lost") }, "lost", ["outro-funil"]);

    expect(a.motivo).toBe("fora_do_escopo");
    expect(a.nomeDaEtapa).toBeUndefined();
    expect(a.corpo).toContain("the pipeline's destination stage");
    expect(a.corpo).not.toContain("lost");
    expect(a.corpo).not.toBe("");
  });

  it("the other legitimate state refusal (`campos_obrigatorios`) also names the funnel stage", async () => {
    const EVALUATION = "11111111-1111-4111-8111-111111111111";
    const PROPOSAL = "22222222-2222-4222-8222-222222222222";
    const c: Scenario = {
      stages: pipelineOfTeste([
        { id: EVALUATION, name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false, is_lost: false },
        { id: PROPOSAL, name: "Sent proposal", agent_stage_hint: "negotiating", is_archived: false, is_lost: false },
      ]),
      funil: {
        data: {
          settings: {
            fields: [
              { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [PROPOSAL] } },
            ],
          },
        },
        error: null,
      },
    };
    const a = await noticeThatArrivesInCentral(c, "negotiating");

    expect(a.motivo).toBe("campos_obrigatorios");
    expect(a.nomeDaEtapa).toBe("Sent proposal");
    expect(a.corpo).toContain("Sent proposal");
    expect(a.corpo).not.toContain("negotiating");
  });

  it("the INCIDENT branch maintains the internal step — it is diagnosis, not text for human", () => {
    const incident = avisoDoEspelhoRecusado({
      motivo: "crm_unavailable",
      detalhe: "o banco do CRM não respondeu",
      etapaDeDestino: "lost",
    });

    expect(incident).not.toBeNull();
    expect(incident!.body).toContain("lost");
    expect(incident!.body).toContain("Reconcile the stage in the CRM manually.");
  });

  it("Blank name does not become empty quotation marks in the middle of the warning", () => {


    const notice = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: "lost",
      etapaDoFunil: "   ",
    });

    expect(notice!.body).toContain("the pipeline's destination stage");
    expect(notice!.body).not.toContain('""');
    expect(notice!.body).not.toContain('should go to "lost"');
  });
});
