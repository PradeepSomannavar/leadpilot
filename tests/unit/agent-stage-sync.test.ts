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

const clinic: EstagioCandidato[] = [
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
  it("scenario 26: the same pitch falls under different names by niche", () => {
    const inClinic = resolveDestinoDoAgente(clinic, "negotiating", "c1");
    const inEcommerce = resolveDestinoDoAgente(ecommerce, "negotiating", "e1");
    expect(inClinic).toEqual({ move: true, stageId: "c3", stageName: "Sent proposal" });
    expect(inEcommerce).toEqual({ move: true, stageId: "e2", stageName: "Aguardando pagamento" });
  });

  it("no mapping: DOES NOT move, and does not invent the closest", () => {
    expect(resolveDestinoDoAgente(ecommerce, "qualifying", "e1")).toEqual({
      move: false,
      motivo: "sem_mapeamento",
      passo: "qualifying",
    });
  });

  it("It’s already there: it’s not a failure, it’s the absence of work", () => {


    expect(resolveDestinoDoAgente(clinic, "qualifying", "c2")).toEqual({
      move: false,
      motivo: "ja_esta_la",
      passo: "qualifying",
    });
  });

  it("ARCHIVED internship is not destiny", () => {


    const withArchived: EstagioCandidato[] = [
      { id: "x1", name: "Active", agent_stage_hint: null, is_archived: false },
      { id: "x2", name: "Antigo", agent_stage_hint: "qualifying", is_archived: true },
    ];
    expect(resolveDestinoDoAgente(withArchived, "qualifying", "x1")).toEqual({
      move: false,
      motivo: "sem_mapeamento",
      passo: "qualifying",
    });
  });

  it("pipeline WITHOUT hint none ever moves — and this is the state of every new clone", () => {
    const withoutHints: EstagioCandidato[] = ecommerce.map((e) => ({ ...e, agent_stage_hint: null }));
    for (const step of ["new", "contacted", "qualifying", "qualified", "negotiating", "won", "lost"]) {
      expect(resolveDestinoDoAgente(withoutHints, step, "e1").move).toBe(false);
    }
  });

  it("reason names BOTH sides of the translation", () => {


    const r = razaoDaMudancaPeloAgente("Avaliação", "qualifying");
    expect(r).toContain("Avaliação");
    expect(r).toContain("qualifying");
    expect(r).toContain("Moved to Avaliação by the assistant (conversation step \"");
  });
});

type Answer = { data: unknown; error: { message: string } | null };
interface Scenario {

  escritas?: unknown[];

  topo?: Answer;
  leads: Answer;
  stages: Answer;
  update: Answer;

  rpcError?: { message: string } | null;

  funil?: Answer;
}

const ORG = "org-1";
const CONTACT = "contato-1";
const LEAD = { id: "lead-1", organization_id: ORG, pipeline_id: "pipe-1", stage_id: "s1", status: "open", created_at: "2026-01-01T00:00:00Z", last_activity_at: null };
const STAGES = [
  { id: "s1", name: "First contact", agent_stage_hint: "contacted", is_archived: false },
  { id: "s2", name: "Sent proposal", agent_stage_hint: "negotiating", is_archived: false },
];

function scenario(over: Partial<Scenario> = {}): Scenario {
  return {
    leads: { data: [LEAD], error: null },
    stages: { data: STAGES, error: null },
    update: { data: [{ id: LEAD.id }], error: null },
    ...over,
  };
}

interface CallRpc {
  fn: string;
  args: Record<string, unknown>;
}

function fakeAdmin(c: Scenario, rpcs: CallRpc[] = []) {
  return {
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      return Promise.resolve({ data: null, error: c.rpcError ?? null });
    },
    from(table: string) {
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
          if (table === "crm_leads") c.escritas?.push(payload);
          return b;
        },

        order: () => {
          b._topo = true;
          return b;
        },
        limit: () => b,
        eq: () => b,
        maybeSingle: () =>
          Promise.resolve(
            table === "crm_leads" && b._topo
              ? (c.topo ?? { data: null, error: null })
              : table === "crm_pipelines"
              ? (c.funil ?? { data: { name: "Pipeline" }, error: null })
              : { data: { name: "First contact" }, error: null },
          ),
        then(onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
          const r = b._update
            ? b._select
              ? c.update
              : { ...c.update, data: null }
            : table === "crm_leads"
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

const syncs = (c: Scenario) =>
  sincronizaEstagioDoAgente(fakeAdmin(c), { organizationId: ORG, contactId: CONTACT, passo: "negotiating" });


async function syncsObserving(c: Scenario) {
  const rpcs: CallRpc[] = [];
  const r = await sincronizaEstagioDoAgente(fakeAdmin(c, rpcs), {
    organizationId: ORG,
    contactId: CONTACT,
    passo: "negotiating",
  });
  return { r, eventos: rpcs.filter((x) => x.fn === "emit_event") };
}

describe("sincronizaEstagioDoAgente", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  it("happy path: moves and emits ONE activity", async () => {
    const r = await syncs(scenario());
    expect(r).toMatchObject({ moveu: true, motivo: "movido", stageName: "Sent proposal" });
    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
  });

  it("the card ARRIVES at the top of the destination step (#3461), and the failed read does not undo the move", async () => {
    const writes: unknown[] = [];
    await syncs(scenario({ escritas: writes, topo: { data: { position_in_stage: 2000 }, error: null } }));
    expect(writes).toEqual([expect.objectContaining({ position_in_stage: 1000 })]);

    const withoutReading: unknown[] = [];
    const r = await syncs(scenario({ escritas: withoutReading, topo: { data: null, error: { message: "fetch failed" } } }));
    expect(r).toMatchObject({ moveu: true });
    expect(withoutReading).toHaveLength(1);
    expect(withoutReading[0]).not.toHaveProperty("position_in_stage");
  });

  it("SELECT of leads with error is UNAVAILABILITY, not 'sem_negocio'", async () => {
    const r = await syncs(scenario({ leads: { data: null, error: { message: "TypeError: fetch failed" } } }));
    expect(r.motivo).toBe("indisponivel");
    expect(r.detalhe).toContain("fetch failed");
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("SELECT of stages with error is UNAVAILABILITY, not 'no_mapping'", async () => {
    const r = await syncs(scenario({ stages: { data: null, error: { message: "connection refused" } } }));
    expect(r.motivo).toBe("indisponivel");
  });

  it("UPDATE with error is a writing failure — never 'ja_esta_la' (which the bridge reads as success)", async () => {
    const r = await syncs(scenario({ update: { data: null, error: { message: "deadlock detected" } } }));
    expect(r).toMatchObject({ moveu: false, motivo: "falha_de_escrita" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("optimistic lock acted (0 lines): did not move, and does NOT create activity on the timeline", async () => {
    const r = await syncs(scenario({ update: { data: [], error: null } }));
    expect(r).toMatchObject({ moveu: false, motivo: "conflito_humano" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });
});

describe("synchronaEstagioDoAgente — the event that triggers automation and follow-up", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  it("assistant movement emits lead.stage_changed, with entity_kind which the automation engine reads", async () => {
    const { r, eventos: events } = await syncsObserving(scenario());
    expect(r.moveu).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]!.args).toMatchObject({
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

  it("the event says WHO moved it — without an actor, whoever debugs the triggered rule has nowhere to start", async () => {
    const { eventos: events } = await syncsObserving(scenario());
    expect(events[0]!.args.p_metadata).toMatchObject({
      actor_kind: "ai",
      source: "agent-stage-sync",
      passo_do_agente: "negotiating",
    });
  });

  it("the optimistic lock blocked (human won the race): DOES NOT emit event of a movement that did not occur", async () => {
    const { r, eventos: events } = await syncsObserving(scenario({ update: { data: [], error: null } }));
    expect(r.motivo).toBe("conflito_humano");
    expect(events).toHaveLength(0);
  });

  it("writing failed: DOES NOT emit event", async () => {
    const { r, eventos: events } = await syncsObserving(
      scenario({ update: { data: null, error: { message: "deadlock detected" } } }),
    );
    expect(r.motivo).toBe("falha_de_escrita");
    expect(events).toHaveLength(0);
  });

  it("the trail can fail without undoing the movement — the card has moved, and it cannot be removed", async () => {
    const { r } = await syncsObserving(scenario({ rpcError: { message: "event_log indisponível" } }));
    expect(r).toMatchObject({ moveu: true, motivo: "movido" });
  });
});

describe("the assistant moves by the SAME ruler as the other paths (#1536)", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  const STAGE_UUID = "99999999-9999-4999-8999-999999999999";
  const stagesWithUuid = STAGES.map((s) => (s.id === "s2" ? { ...s, id: STAGE_UUID } : s));
  const scenarioExigente = () =>
    scenario({
      stages: { data: stagesWithUuid, error: null },
      funil: {
        data: {
          settings: {
            fields: [
              {
                key: "concorrente",
                label: "Concorrente",
                type: "text",
                obrigatorio_em: { etapas: [STAGE_UUID] },
              },
            ],
          },
        },
        error: null,
      },
    });

  it("does not move: returns `campos_obrigatorios` with what is missing, and NOTHING is written", async () => {
    const { r, eventos: events } = await syncsObserving(scenarioExigente());

    expect(r).toMatchObject({ moveu: false, motivo: "campos_obrigatorios" });
    expect(r.detalhe).toContain("Concorrente");

    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it("funnel WITHOUT the requirement continues to move — the refusal did not become a general blockage", async () => {
    const { r } = await syncsObserving(
      scenario({ stages: { data: stagesWithUuid, error: null } }),
    );
    expect(r).toMatchObject({ moveu: true, motivo: "movido" });
    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
  });

  it("the mirror becomes an ACTIONABLE warning: it is neither warn-only nor an incident", () => {
    expect(MIRROR_WARN_ONLY.has("campos_obrigatorios" as never)).toBe(false);

    const notice = avisoDoEspelhoRecusado({
      motivo: "campos_obrigatorios",
      detalhe: "Fill in the required fields before continuing: Concorrente.",
      etapaDeDestino: "negotiating",
      etapaDoFunil: "Sent proposal",
    });

    expect(notice).not.toBeNull();
    expect(notice!.body).toContain("Concorrente");
    expect(notice!.body).toContain("Sent proposal");

    expect(notice!.body).not.toContain("Reconcilie");
    expect(notice!.dedupe).toBe("kind_ref_e_titulo");
  });

  it("passing through the mirror translates the reason — it does not fall into `motivo não traduzido`", async () => {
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
