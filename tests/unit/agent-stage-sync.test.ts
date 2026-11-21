import { beforeEach, describe, expect, it, vi } from "vitest";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import {
  razaoDaMudancaPeloAgente,
  resolveDestinoDoAgente,
  sincronizaEstagioDoAgente,
  type EstagioCandidato,
} from "@/lib/leads/agent-stage-sync";
import {
  avisoDoEspelhoRecusado,
  MIRROR_WARN_ONLY,
  mirrorLeadStageToCrm,
} from "@/lib/agent-engine/edge/crm/move-lead-stage";

vi.mock("@/lib/leads/activity-emitter", async (orig) => ({
  ...(await orig<typeof import("@/lib/leads/activity-emitter")>()),
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));

const clinica: EstagioCandidato[] = [
  { id: "c1", name: "First contact", agent_stage_hint: "contacted", is_archived: false },
  { id: "c2", name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false },
  { id: "c3", name: "Sent proposal", agent_stage_hint: "negotiating", is_archived: false },
  { id: "c4", name: "Tratamento fechado", agent_stage_hint: "won", is_archived: false },
];
const ecommerce: EstagioCandidato[] = [
  { id: "e1", name: "Carrinho abandonado", agent_stage_hint: null, is_archived: false },
  { id: "e2", name: "Aguardando pagamento", agent_stage_hint: "negotiating", is_archived: false },
  { id: "e3", name: "Pago", agent_stage_hint: "won", is_archived: false },
  { id: "e4", name: "Em separação", agent_stage_hint: null, is_archived: false },
];

describe("resolveDestinoDoAgente", () => {
  it("cenário 26: o mesmo passo cai em nomes diferentes por nicho", () => {
    const naClinica = resolveDestinoDoAgente(clinica, "negotiating", "c1");
    const noEcommerce = resolveDestinoDoAgente(ecommerce, "negotiating", "e1");
    expect(naClinica).toEqual({ move: true, stageId: "c3", stageName: "Sent proposal" });
    expect(noEcommerce).toEqual({ move: true, stageId: "e2", stageName: "Aguardando pagamento" });
  });

  it("sem mapeamento: NÃO move, e não inventa o mais próximo", () => {
    expect(resolveDestinoDoAgente(ecommerce, "qualifying", "e1")).toEqual({
      move: false,
      motivo: "sem_mapeamento",
      passo: "qualifying",
    });
  });

  it("já está lá: não é falha, é ausência de trabalho", () => {
    // Distinguir de `sem_mapeamento` importa: um vira rastro de configuração
    // faltando, o outro é o caso normal de o agente reafirmar onde já está.
    expect(resolveDestinoDoAgente(clinica, "qualifying", "c2")).toEqual({
      move: false,
      motivo: "ja_esta_la",
      passo: "qualifying",
    });
  });

  it("estágio ARQUIVADO não é destino", () => {
    // Mandar um negócio vivo para um estágio arquivado o esconderia do board —
    // desaparecer é pior que não se mover.
    const comArquivado: EstagioCandidato[] = [
      { id: "x1", name: "Active", agent_stage_hint: null, is_archived: false },
      { id: "x2", name: "Antigo", agent_stage_hint: "qualifying", is_archived: true },
    ];
    expect(resolveDestinoDoAgente(comArquivado, "qualifying", "x1")).toEqual({
      move: false,
      motivo: "sem_mapeamento",
      passo: "qualifying",
    });
  });

  it("pipeline SEM hint nenhum nunca move — e isso é o estado de todo clone novo", () => {
    const semHints: EstagioCandidato[] = ecommerce.map((e) => ({ ...e, agent_stage_hint: null }));
    for (const passo of ["new", "contacted", "qualifying", "qualified", "negotiating", "won", "lost"]) {
      expect(resolveDestinoDoAgente(semHints, passo, "e1").move).toBe(false);
    }
  });

  it("a razão nomeia OS DOIS lados da tradução", () => {
    // Quem lê a timeline conhece só o nome do tenant; quem depura conhece só o
    // passo do agente. Um sem o outro deixa metade das pessoas sem contexto.
    const r = razaoDaMudancaPeloAgente("Avaliação", "qualifying");
    expect(r).toContain("Avaliação");
    expect(r).toContain("qualifying");
    expect(r).toContain("Moved to Avaliação by the assistant (conversation step \"");
  });
});

type Resposta = { data: unknown; error: { message: string } | null };
interface Cenario {
  /** Os `update` em `crm_leads`, na ordem (#3461: a posição de entrada). */
  escritas?: unknown[];
  /** O primeiro card da etapa de destino, lido para pôr o que chega no topo. */
  topo?: Resposta;
  leads: Resposta;
  stages: Resposta;
  update: Resposta;
  /** Erro devolvido pelo `emit_event` — o rastro pode falhar sem desfazer o movimento. */
  rpcError?: { message: string } | null;
  /** O `crm_pipelines.settings` que a régua de campos obrigatórios lê (#1536). */
  funil?: Resposta;
}

const ORG = "org-1";
const CONTATO = "contato-1";
const LEAD = { id: "lead-1", organization_id: ORG, pipeline_id: "pipe-1", stage_id: "s1", status: "open", created_at: "2026-01-01T00:00:00Z", last_activity_at: null };
const STAGES = [
  { id: "s1", name: "First contact", agent_stage_hint: "contacted", is_archived: false },
  { id: "s2", name: "Sent proposal", agent_stage_hint: "negotiating", is_archived: false },
];

function cenario(over: Partial<Cenario> = {}): Cenario {
  return {
    leads: { data: [LEAD], error: null },
    stages: { data: STAGES, error: null },
    update: { data: [{ id: LEAD.id }], error: null },
    ...over,
  };
}

interface ChamadaRpc {
  fn: string;
  args: Record<string, unknown>;
}

function fakeAdmin(c: Cenario, rpcs: ChamadaRpc[] = []) {
  return {
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      return Promise.resolve({ data: null, error: c.rpcError ?? null });
    },
    from(tabela: string) {
      const b = {
        _update: false,
        _select: false,
        _topo: false,
        select: () => {
          b._select = true;
          return b;
        },
        update: (payload?: unknown) => {
          b._update = true;
          if (tabela === "crm_leads") c.escritas?.push(payload);
          return b;
        },
        // A leitura do topo da etapa de destino (#3461): `.order().limit()`.
        order: () => {
          b._topo = true;
          return b;
        },
        limit: () => b,
        eq: () => b,
        maybeSingle: () =>
          Promise.resolve(
            tabela === "crm_leads" && b._topo
              ? (c.topo ?? { data: null, error: null })
              : tabela === "crm_pipelines"
              ? (c.funil ?? { data: { name: "Pipeline" }, error: null })
              : { data: { name: "First contact" }, error: null },
          ),
        then(onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
          const r = b._update
            ? b._select
              ? c.update
              : { ...c.update, data: null } // UPDATE sem .select() não devolve linha nenhuma
            : tabela === "crm_leads"
              ? c.leads
              : c.stages;
          return Promise.resolve(r).then(onF, onR);
        },
      };
      return b;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

const sincroniza = (c: Cenario) =>
  sincronizaEstagioDoAgente(fakeAdmin(c), { organizationId: ORG, contactId: CONTATO, passo: "negotiating" });

/** Como `sincroniza`, mas devolve também o que foi para o `event_log`. */
async function sincronizaObservando(c: Cenario) {
  const rpcs: ChamadaRpc[] = [];
  const r = await sincronizaEstagioDoAgente(fakeAdmin(c, rpcs), {
    organizationId: ORG,
    contactId: CONTATO,
    passo: "negotiating",
  });
  return { r, eventos: rpcs.filter((x) => x.fn === "emit_event") };
}

describe("sincronizaEstagioDoAgente", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  it("caminho feliz: move e emite UMA atividade", async () => {
    const r = await sincroniza(cenario());
    expect(r).toMatchObject({ moveu: true, motivo: "movido", stageName: "Sent proposal" });
    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
  });

  it("o card CHEGA no topo da etapa de destino (#3461), e a leitura que falha não desfaz o move", async () => {
    const escritas: unknown[] = [];
    await sincroniza(cenario({ escritas, topo: { data: { position_in_stage: 2000 }, error: null } }));
    expect(escritas).toEqual([expect.objectContaining({ position_in_stage: 1000 })]);

    const semLeitura: unknown[] = [];
    const r = await sincroniza(cenario({ escritas: semLeitura, topo: { data: null, error: { message: "fetch failed" } } }));
    expect(r).toMatchObject({ moveu: true });
    expect(semLeitura).toHaveLength(1);
    expect(semLeitura[0]).not.toHaveProperty("position_in_stage");
  });

  it("SELECT de leads com erro é INDISPONIBILIDADE, não 'sem_negocio'", async () => {
    const r = await sincroniza(cenario({ leads: { data: null, error: { message: "TypeError: fetch failed" } } }));
    expect(r.motivo).toBe("indisponivel");
    expect(r.detalhe).toContain("fetch failed");
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("SELECT de stages com erro é INDISPONIBILIDADE, não 'sem_mapeamento'", async () => {
    const r = await sincroniza(cenario({ stages: { data: null, error: { message: "connection refused" } } }));
    expect(r.motivo).toBe("indisponivel");
  });

  it("UPDATE com erro é falha de escrita — jamais 'ja_esta_la' (que a ponte lê como sucesso)", async () => {
    const r = await sincroniza(cenario({ update: { data: null, error: { message: "deadlock detected" } } }));
    expect(r).toMatchObject({ moveu: false, motivo: "falha_de_escrita" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("trava otimista atuou (0 linhas): não moveu, e NÃO fabrica atividade na timeline", async () => {
    const r = await sincroniza(cenario({ update: { data: [], error: null } }));
    expect(r).toMatchObject({ moveu: false, motivo: "conflito_humano" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });
});

describe("sincronizaEstagioDoAgente — o evento que aciona automação e follow-up", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  it("movimento do assistente emite lead.stage_changed, com entity_kind que o motor de automação lê", async () => {
    const { r, eventos } = await sincronizaObservando(cenario());
    expect(r.moveu).toBe(true);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.args).toMatchObject({
      p_event_type: "lead.stage_changed",
      p_entity_kind: "crm_lead",
      p_entity_id: LEAD.id,
      p_organization_id: ORG,
      p_payload: {
        pipeline_id: LEAD.pipeline_id,
        from_stage_id: "s1",
        to_stage_id: "s2",
        status: "open",
      },
    });
  });

  it("o evento diz QUEM moveu — sem ator, quem depurar a regra disparada não tem por onde começar", async () => {
    const { eventos } = await sincronizaObservando(cenario());
    expect(eventos[0]!.args.p_metadata).toMatchObject({
      actor_kind: "ai",
      source: "agent-stage-sync",
      passo_do_agente: "negotiating",
    });
  });

  it("a trava otimista barrou (humano venceu a corrida): NÃO emite evento de um movimento que não houve", async () => {
    const { r, eventos } = await sincronizaObservando(cenario({ update: { data: [], error: null } }));
    expect(r.motivo).toBe("conflito_humano");
    expect(eventos).toHaveLength(0);
  });

  it("escrita falhou: NÃO emite evento", async () => {
    const { r, eventos } = await sincronizaObservando(
      cenario({ update: { data: null, error: { message: "deadlock detected" } } }),
    );
    expect(r.motivo).toBe("falha_de_escrita");
    expect(eventos).toHaveLength(0);
  });

  it("o rastro pode falhar sem desfazer o movimento — o card andou, e isso não se retira", async () => {
    const { r } = await sincronizaObservando(cenario({ rpcError: { message: "event_log indisponível" } }));
    expect(r).toMatchObject({ moveu: true, motivo: "movido" });
  });
});

describe("o assistente move pela MESMA régua dos outros caminhos (#1536)", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  const ETAPA_UUID = "99999999-9999-4999-8999-999999999999";
  const stagesComUuid = STAGES.map((s) => (s.id === "s2" ? { ...s, id: ETAPA_UUID } : s));
  const cenarioExigente = () =>
    cenario({
      stages: { data: stagesComUuid, error: null },
      funil: {
        data: {
          settings: {
            fields: [
              {
                key: "concorrente",
                label: "Concorrente",
                type: "text",
                obrigatorio_em: { etapas: [ETAPA_UUID] },
              },
            ],
          },
        },
        error: null,
      },
    });

  it("não move: devolve `campos_obrigatorios` com o que falta, e NADA é escrito", async () => {
    const { r, eventos } = await sincronizaObservando(cenarioExigente());

    expect(r).toMatchObject({ moveu: false, motivo: "campos_obrigatorios" });
    expect(r.detalhe).toContain("Concorrente");
    // Nem atividade na timeline nem evento: o card ficou onde estava.
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
    expect(eventos).toHaveLength(0);
  });

  it("funil SEM a exigência continua movendo — a recusa não virou bloqueio geral", async () => {
    const { r } = await sincronizaObservando(
      cenario({ stages: { data: stagesComUuid, error: null } }),
    );
    expect(r).toMatchObject({ moveu: true, motivo: "movido" });
    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
  });

  it("o espelho vira aviso ACIONÁVEL: não é warn-only nem incidente", () => {
    expect(MIRROR_WARN_ONLY.has("campos_obrigatorios" as never)).toBe(false);

    const aviso = avisoDoEspelhoRecusado({
      motivo: "campos_obrigatorios",
      detalhe: "Fill in the required fields before continuing: Concorrente.",
      etapaDeDestino: "negotiating",
      etapaDoFunil: "Sent proposal",
    });

    expect(aviso).not.toBeNull();
    expect(aviso!.body).toContain("Concorrente");
    expect(aviso!.body).toContain("Sent proposal");
    // Nada quebrou: não é o aviso de incidente.
    expect(aviso!.body).not.toContain("Reconcilie");
    expect(aviso!.dedupe).toBe("kind_ref_e_titulo");
  });

  it("a passagem pelo espelho traduz o motivo — não cai no `motivo não traduzido`", async () => {
    const sync = vi.fn(async () => ({
      moveu: false as const,
      motivo: "campos_obrigatorios" as const,
      detalhe: "Fill in the required fields before continuing: Concorrente.",
    }));
    const r = await mirrorLeadStageToCrm(
      {} as never,
      { supabase: {} as never } as never,
      { tenantId: "org", leadId: "contato", toStage: "negotiating" as never },
      { sync: sync as never },
    );
    expect(r.ok ? null : r.reason).toBe("campos_obrigatorios");
    expect(r.ok ? null : r.detail).toContain("Concorrente");
  });
});
