import { describe, expect, it } from "vitest";

import {
  abreAvisoDoEspelhoRecusado,
  avisoDoEspelhoRecusado,
  mirrorLeadStageToCrm,
} from "@/lib/agent-engine/edge/crm/move-lead-stage";

const ORG = "org-1";
const CONTATO = "contato-1";
const PIPELINE = "pipe-1";

type Resposta = { data: unknown; error: { message: string } | null };

interface Cenario {
  leads?: Resposta;
  stages?: Resposta;
  funil?: Resposta;
}

function funilDoTeste(stages: unknown[]): Resposta {
  return { data: stages, error: null };
}

function fakeAdmin(c: Cenario = {}) {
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
  const stages = c.stages ?? funilDoTeste([]);
  const funil = c.funil ?? { data: { settings: { fields: [] } }, error: null };
  return {
    rpc: () => Promise.resolve({ data: null, error: null }),
    from(tabela: string) {
      const b = {
        select: () => b,
        update: () => b,
        eq: () => b,
        maybeSingle: () =>
          Promise.resolve(tabela === "crm_pipelines" ? funil : { data: { name: "s1" }, error: null }),
        then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
          Promise.resolve(tabela === "crm_leads" ? leads : stages).then(onF, onR),
      };
      return b;
    },
  } as never;
}

const cfg = (c: Cenario = {}) => ({ supabase: fakeAdmin(c) }) as never;

/** O funil de uma clínica: uma etapa comum e a etapa de PERDA, com o nome do tenant. */
const funilComPerda = (nomeDaPerda: string) =>
  funilDoTeste([
    { id: "s1", name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false, is_lost: false },
    { id: "s9", name: nomeDaPerda, agent_stage_hint: "lost", is_archived: false, is_lost: true },
  ]);

async function avisoQueChegaNaCentral(
  c: Cenario,
  toStage: string,
  pipelineIds?: readonly string[],
): Promise<{ motivo: string; nomeDaEtapa: string | undefined; titulo: string; corpo: string }> {
  const mirror = await mirrorLeadStageToCrm({} as never, cfg(c), {
    tenantId: ORG,
    leadId: CONTATO,
    toStage: toStage as never,
    ...(pipelineIds !== undefined ? { pipelineIds } : {}),
  });
  if (mirror.ok) throw new Error("esperava recusa do espelho");

  const chamadas: Array<{ params: unknown[] }> = [];
  const db = {
    query: async (_sql: string, params: unknown[]) => {
      chamadas.push({ params });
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

  if (chamadas.length !== 1) throw new Error(`esperava 1 item na Central, veio ${chamadas.length}`);
  // Ordem dos parâmetros de `insertInboxItem`: org, kind, severity, title, body, ref_kind, ref_id…
  const params = chamadas[0]!.params;
  return {
    motivo: mirror.reason,
    nomeDaEtapa: mirror.stageName,
    titulo: params[3] as string,
    corpo: params[4] as string,
  };
}

describe("o aviso do espelho nomeia a etapa do FUNIL, não o passo interno (#3148)", () => {
  it("(a) a perda sem motivo mostra o nome do funil e NUNCA o rótulo interno", async () => {
    const a = await avisoQueChegaNaCentral({ stages: funilComPerda("Lost") }, "lost");

    expect(a.motivo).toBe("perda_sem_motivo");
    // O nome atravessou o caminho REAL: etapas → resolvedor → sync → espelho.
    expect(a.nomeDaEtapa).toBe("Lost");
    expect(a.corpo).toContain('should go to "Lost"');
    // O defeito da issue: o passo interno do agente no texto para humano.
    expect(a.corpo).not.toContain('should go to "lost"');
    expect(a.titulo).toBe("The assistant tried to mark a deal as lost — and that requires a reason");
  });

  it("(b) o nome é o do FUNIL do tenant — em espanhol, e sem tradução nossa", async () => {
    // O MESMO passo interno (`lost`) num funil em espanhol: se o texto viesse de
    // uma tradução nossa, ele não seria este. O que decide é o nome cadastrado.
    const a = await avisoQueChegaNaCentral({ stages: funilComPerda("Perdido por precio") }, "lost");

    expect(a.motivo).toBe("perda_sem_motivo");
    expect(a.nomeDaEtapa).toBe("Perdido por precio");
    expect(a.corpo).toContain('should go to "Perdido por precio"');
    expect(a.corpo).not.toContain('should go to "lost"');
  });

  it("(c) sem nome resolvido o aviso cai em texto legível — e não vaza o rótulo interno", async () => {
    // A recusa de ESCOPO decide ANTES de ler as etapas (não há consulta nova ao CRM
    // só para nomear): o nome genuinamente não existe neste ponto.
    const a = await avisoQueChegaNaCentral({ stages: funilComPerda("Lost") }, "lost", ["outro-funil"]);

    expect(a.motivo).toBe("fora_do_escopo");
    expect(a.nomeDaEtapa).toBeUndefined();
    expect(a.corpo).toContain("the pipeline's destination stage");
    expect(a.corpo).not.toContain("lost");
    expect(a.corpo).not.toBe("");
  });

  it("a outra recusa de estado legítimo (`campos_obrigatorios`) também nomeia a etapa do funil", async () => {
    const AVALIACAO = "11111111-1111-4111-8111-111111111111";
    const PROPOSTA = "22222222-2222-4222-8222-222222222222";
    const c: Cenario = {
      stages: funilDoTeste([
        { id: AVALIACAO, name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false, is_lost: false },
        { id: PROPOSTA, name: "Sent proposal", agent_stage_hint: "negotiating", is_archived: false, is_lost: false },
      ]),
      funil: {
        data: {
          settings: {
            fields: [
              { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [PROPOSTA] } },
            ],
          },
        },
        error: null,
      },
    };
    const a = await avisoQueChegaNaCentral(c, "negotiating");

    expect(a.motivo).toBe("campos_obrigatorios");
    expect(a.nomeDaEtapa).toBe("Sent proposal");
    expect(a.corpo).toContain("Sent proposal");
    expect(a.corpo).not.toContain("negotiating");
  });

  it("o ramo de INCIDENTE mantém o passo interno — é diagnóstico, não texto para humano", () => {
    const incidente = avisoDoEspelhoRecusado({
      motivo: "crm_unavailable",
      detalhe: "o banco do CRM não respondeu",
      etapaDeDestino: "lost",
    });

    expect(incidente).not.toBeNull();
    expect(incidente!.body).toContain("lost");
    expect(incidente!.body).toContain("Reconcile the stage in the CRM manually.");
  });

  it("nome em branco não vira aspas vazias no meio do aviso", () => {
    // Guarda de borda: um `stageName` que chegou como "" (trim) cai no texto de
    // reserva, e não em `deveria ir para ""`.
    const aviso = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: "lost",
      etapaDoFunil: "   ",
    });

    expect(aviso!.body).toContain("the pipeline's destination stage");
    expect(aviso!.body).not.toContain('""');
    expect(aviso!.body).not.toContain('should go to "lost"');
  });
});
