import { beforeEach, describe, expect, it, vi } from "vitest";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import {
  moverLeadParaEtapaDeAgendamento,
  SLUG_ETAPA_POR_TRANSICAO,
} from "@/lib/leads/appointment-stage-move";

vi.mock("@/lib/leads/activity-emitter", async (orig) => ({
  ...(await orig<typeof import("@/lib/leads/activity-emitter")>()),
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));

const ORG = "org-1";
const LEAD = {
  id: "lead-1",
  pipeline_id: "pipe-1",
  stage_id: "s1",
  contact_id: "contato-1",
  status: "open",
};
const STAGE_AGENDADO = { id: "s-agendado", name: "Agendado" };
const STAGE_ORIGIN = { name: "Agendamento solicitado" };

interface Answer {
  data: unknown;
  error: { message: string } | null;
}
interface Scenario {

  escritas?: unknown[];

  topo?: Answer;
  lead: Answer;
  etapaDestino: Answer;
  update: Answer;
  rpcError?: { message: string } | null;
  etapaPorSlug?: (slug: string) => Answer;

  funil?: Answer;
}

function scenario(over: Partial<Scenario> = {}): Scenario {
  return {
    lead: { data: LEAD, error: null },
    etapaDestino: { data: STAGE_AGENDADO, error: null },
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
        _eqKeys: [] as string[],
        _slugVal: undefined as string | undefined,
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
        eq: (key: string, val?: unknown) => {
          b._eqKeys.push(key);
          if (key === "slug" && typeof val === "string") b._slugVal = val;
          return b;
        },
        maybeSingle: () => {
          if (table === "crm_pipelines")
            return Promise.resolve(c.funil ?? { data: STAGE_ORIGIN, error: null });
          if (table === "crm_leads" && b._topo) return Promise.resolve(c.topo ?? { data: null, error: null });
          if (table === "crm_leads") return Promise.resolve(c.lead);
          if (b._eqKeys.includes("slug")) {
            if (c.etapaPorSlug && b._slugVal) return Promise.resolve(c.etapaPorSlug(b._slugVal));
            return Promise.resolve(c.etapaDestino);
          }
          return Promise.resolve({ data: STAGE_ORIGIN, error: null });
        },
        then(onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
          const r = b._update ? c.update : c.lead;
          return Promise.resolve(r).then(onF, onR);
        },
      };
      return b;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

const move = (c: Scenario, transition: "pending" | "confirmed" = "confirmed") =>
  moverLeadParaEtapaDeAgendamento(fakeAdmin(c), {
    organizationId: ORG,
    leadId: LEAD.id,
    transicao: transition,
  });

async function moveObserving(c: Scenario, transition: "pending" | "confirmed" = "confirmed") {
  const rpcs: CallRpc[] = [];
  const r = await moverLeadParaEtapaDeAgendamento(fakeAdmin(c, rpcs), {
    organizationId: ORG,
    leadId: LEAD.id,
    transicao: transition,
  });
  return { r, eventos: rpcs.filter((x) => x.fn === "emit_event") };
}

describe("moverLeadParaEtapaDeAgendamento", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  it("the card ARRIVES at the top of the destination stage (#3461)", async () => {
    const writes: unknown[] = [];
    const r = await move(scenario({ escritas: writes, topo: { data: { position_in_stage: -3000 }, error: null } }));
    expect(r).toMatchObject({ moveu: true });
    expect(writes).toEqual([expect.objectContaining({ position_in_stage: -4000 })]);
  });

  it("happy path: confirmed moves to 'scheduled' and emits activity + event", async () => {
    const { r, eventos: events } = await moveObserving(scenario(), "confirmed");
    expect(r).toEqual({ moveu: true, motivo: "movido" });
    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.args).toMatchObject({
      p_event_type: "lead.stage_changed",
      p_payload: expect.objectContaining({ to_stage_id: STAGE_AGENDADO.id }),
    });
  });

  it("pending move to 'scheduling-requested'", async () => {
    const stage = { id: "s-solicitado", name: "Agendamento solicitado" };
    const r = await move(scenario({ etapaDestino: { data: stage, error: null } }), "pending");
    expect(r).toEqual({ moveu: true, motivo: "movido" });
  });

  it("transition without map (e.g. cancelled) is no-op without touching the bank", async () => {
    // @ts-expect-error -- transition outside the mapped vocabulary, on purpose
    const r = await move(scenario(), "cancelled");
    expect(r).toEqual({ moveu: false, motivo: "transicao_nao_mapeada" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("pipeline without mapped step: no-op, no moving or recording activity", async () => {
    const r = await move(scenario({ etapaDestino: { data: null, error: null } }));
    expect(r).toEqual({ moveu: false, motivo: "sem_etapa_mapeada" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("lead is already at the target stage: does not move again", async () => {
    const r = await move(
      scenario({ lead: { data: { ...LEAD, stage_id: STAGE_AGENDADO.id }, error: null } }),
    );
    expect(r).toEqual({ moveu: false, motivo: "ja_esta_la" });
  });

  it("closed lead (won/lost) is not moved — closed deal does not return to the funnel", async () => {
    const r = await move(scenario({ lead: { data: { ...LEAD, status: "lost" }, error: null } }));
    expect(r).toEqual({ moveu: false, motivo: "lead_fechado" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("lead not found (wrong or deleted org): does not move, it is not a system error", async () => {
    const r = await move(scenario({ lead: { data: null, error: null } }));
    expect(r).toEqual({ moveu: false, motivo: "lead_nao_encontrado" });
  });

  it("UPDATE no line affected = human moved the card in the middle of the operation (optimistic lock)", async () => {
    const r = await move(scenario({ update: { data: [], error: null } }));
    expect(r).toEqual({ moveu: false, motivo: "conflito_humano" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("lead SELECT error is unavailability, not 'lead_not_found'", async () => {
    const r = await move(scenario({ lead: { data: null, error: { message: "fetch failed" } } }));
    expect(r).toEqual({ moveu: false, motivo: "indisponivel" });
  });

  it("UPDATE error is writing_failure", async () => {
    const r = await move(scenario({ update: { data: null, error: { message: "constraint violation" } } }));
    expect(r).toEqual({ moveu: false, motivo: "falha_de_escrita" });
  });

  it("slug map is the stable contract that the Pipelines screen documents", () => {
    expect(SLUG_ETAPA_POR_TRANSICAO).toEqual({
      pending: "agendamento-solicitado",
      confirmed: "agendado",
    });
  });

  it("finds legacy step with underscore ('scheduling_requested') if there is no step with hyphen", async () => {
    const c = scenario({
      etapaPorSlug: (slug: string) => {
        if (slug === "agendamento_solicitado") {
          return { data: { id: "s-legada", name: "Agendamento Solicitado" }, error: null };
        }
        return { data: null, error: null };
      },
    });
    const r = await move(c, "pending");
    expect(r).toEqual({ moveu: true, motivo: "movido" });
  });

  it("database error when searching for the legacy slug is unavailability, not 'sem_etapa_mapeada'", async () => {
    const c = scenario({
      etapaPorSlug: (slug: string) =>
        slug === "agendamento_solicitado"
          ? { data: null, error: { message: "fetch failed" } }
          : { data: null, error: null },
    });
    const r = await move(c, "pending");
    expect(r).toEqual({ moveu: false, motivo: "indisponivel" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });
});



describe("moveLeadParaEtapaDeAgendamento and the required fields ruler", () => {
  beforeEach(() => vi.mocked(emitLeadActivity).mockClear());

  const STAGE_UUID = "99999999-9999-4999-8999-999999999999";
  const destinationExigente = () =>
    scenario({
      etapaDestino: { data: { ...STAGE_AGENDADO, id: STAGE_UUID }, error: null },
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

  it("does not move: returns `campos_obrigatorios` with what is missing, without recording anything", async () => {
    const r = await move(destinationExigente());

    expect(r).toEqual({
      moveu: false,
      motivo: "campos_obrigatorios",
      detalhe: expect.stringContaining("Concorrente"),
    });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("funnel WITHOUT the requirement continues moving as always (fail-open)", async () => {
    const r = await move(
      scenario({ etapaDestino: { data: { ...STAGE_AGENDADO, id: STAGE_UUID }, error: null } }),
    );
    expect(r).toEqual({ moveu: true, motivo: "movido" });
  });
});
