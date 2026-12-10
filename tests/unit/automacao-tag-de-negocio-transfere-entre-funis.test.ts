import { describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  createLeadHandler: vi.fn(),
  moveLeadHandler: vi.fn(),
  encerraDemanda: vi.fn(),
}));

vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: (...args: unknown[]) => spies.createLeadHandler(...args),
  moveLeadHandler: (...args: unknown[]) => spies.moveLeadHandler(...args),
}));

vi.mock("@/lib/leads/encerramento", () => ({
  closeRequest: (...args: unknown[]) => spies.encerraDemanda(...args),
}));

vi.mock("@/lib/customer-service/automation-source", () => ({
  originFromAutomationEvent: async () => null,
}));

import { getAction } from "@/lib/automation/actions";
import { DEFAULT_CHANGE_REASON } from "@/lib/leads/motivo-da-perda";
import type { ActionCtx } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";

import "@/lib/automation/actions/create-or-move-lead";

const REASON_OF_TRANSFER = "moved_to_another_pipeline";

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "c0c0c0c0-0000-0000-0000-000000000001";

const PIPELINE = "f0f0f0f0-0000-0000-0000-00000000000a";

const PIPELINE_B = "f0f0f0f0-0000-0000-0000-00000000000b";
const STAGE_OF_PIPELINE = "e0e0e0e0-0000-0000-0000-00000000000a";
const STAGE_INITIAL_OF_B = "e0e0e0e0-0000-0000-0000-0000000000b1";
const STAGE_CHOSEN = "e0e0e0e0-0000-0000-0000-0000000000b2";
const STAGE_OF_LOSS_OF = "e0e0e0e0-0000-0000-0000-000000000ff";

const TITULO_OF_ORIGIN = "Aporte mensal em ações";


const DEAL_IN_PIPELINE = {
  id: "1ea1-0000-0000-0000-000000000001",
  pipeline_id: PIPELINE,
  stage_id: STAGE_OF_PIPELINE,
  status: "open",
  title: TITULO_OF_ORIGIN,
  description: "Cliente pediu simulação",
  contact_id: CONTACT,
  value_cents: 150000,
  currency: "BRL",
  owner_user_id: null,
  owner_agent_id: null,
  expected_close_date: null,
  tags: ["intencao-b"],
  source: "whatsapp",
  custom_fields: { canal: "rotativo" },
  source_metadata: {},
};

const STAGES_OF_PIPELINE_B = [
  {
    id: STAGE_INITIAL_OF_B,
    pipeline_id: PIPELINE_B,
    position: 1,
    is_won: false,
    is_lost: false,
    is_archived: false,
  },
  {
    id: STAGE_CHOSEN,
    pipeline_id: PIPELINE_B,
    position: 2,
    is_won: false,
    is_lost: false,
    is_archived: false,
  },
];


function adminFalse(scenarios: {
  negocioNoFunilDaRegra?: unknown;
  negocioEmOutroFunil?: unknown;
  etapasDoDestino?: unknown;
  etapaDePerda?: unknown;
}) {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const api: Record<string, unknown> = {};
      const same = () => api;
      api.select = same;
      api.order = same;
      api.limit = same;
      api.eq = (column: string, value: unknown) => {
        filters[column] = value;
        return api;
      };
      api.neq = (column: string, value: unknown) => {
        filters[`neq:${column}`] = value;
        return api;
      };
      const answer = () => {
        if (table === "crm_leads") {
          if (filters["neq:pipeline_id"]) return scenarios.negocioEmOutroFunil ?? null;
          return scenarios.negocioNoFunilDaRegra ?? null;
        }
        if (table === "crm_stages") {
          if (filters.is_lost === true) return scenarios.etapaDePerda ?? null;
          return scenarios.etapasDoDestino ?? null;
        }
        return null;
      };
      const terminal = async () => ({ data: answer(), error: null });
      api.maybeSingle = terminal;
      api.single = terminal;
      api.then = (resolves: (value: unknown) => unknown) => terminal().then(resolves);
      return api;
    },
  };
}


function event(type: string): EventRow {
  return {
    id: "7e7e7e7e-0000-0000-0000-000000000001",
    organization_id: ORG,
    event_type: type,
    entity_kind: "crm_lead",
    entity_id: DEAL_IN_PIPELINE.id,
    payload: { tag: "intencao-b" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  } as EventRow;
}

function contextLocal(
  scenarios: Parameters<typeof adminFalse>[0] = {},
  options: { tipoDoEvento?: string; comNegocio?: boolean } = {},
): ActionCtx {
  const context: Record<string, unknown> = {
    contact: { id: CONTACT, name: "Helena Barros", phone_number: "+551****0001" },
  };
  if (options.comNegocio !== false) context.lead = DEAL_IN_PIPELINE;
  return {
    admin: adminFalse(scenarios),
    organizationId: ORG,
    ruleId: "r0r0r0r0-0000-0000-0000-000000000001",
    ruleName: "Recepção → Funil B",
    event: event(options.tipoDoEvento ?? "lead.tag_added"),
    context,
    requestId: "rule:r0r0r0r0-0000-0000-0000-000000000001",
  } as unknown as ActionCtx;
}

const CONFIG = { pipeline_id: PIPELINE_B, stage_id: STAGE_CHOSEN };

const SCENARIOS_OF_TRANSFER = {
  etapasDoDestino: STAGES_OF_PIPELINE_B,
  etapaDePerda: { id: STAGE_OF_LOSS_OF },
};


function argumentOfCall(
  spy: { mock: { calls: unknown[][] } },
  index = 0,
): Record<string, unknown> {
  const call = spy.mock.calls[index];
  expect(call).toBeDefined();
  return (call as unknown[])[2] as Record<string, unknown>;
}

function cleansSpies(): void {
  spies.createLeadHandler.mockReset();
  spies.moveLeadHandler.mockReset();
  spies.encerraDemanda.mockReset();
}

describe("create_or_move_lead — the lead.tag_added trigger moves the funnel deal", () => {
  it("THE DEFECT (#2155): deal in funnel A + trigger lead.tag_added transfers to funnel B", async () => {
    cleansSpies();
    spies.createLeadHandler.mockResolvedValue({
      id: "clone-tag-0001",
      pipeline_id: PIPELINE_B,
      stage_id: STAGE_CHOSEN,
      contact_id: CONTACT,
    });
    spies.encerraDemanda.mockResolvedValue({ lead: { id: DEAL_IN_PIPELINE.id } });

    const ctx = contextLocal(SCENARIOS_OF_TRANSFER);
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("success");


    expect(spies.createLeadHandler).toHaveBeenCalledTimes(1);
    const payload = argumentOfCall(spies.createLeadHandler);
    expect(payload.pipeline_id).toBe(PIPELINE_B);
    expect(payload.stage_id).toBe(STAGE_CHOSEN);
    expect(payload.title).toBe(TITULO_OF_ORIGIN);
    expect(payload.contact_id).toBe(CONTACT);
    expect(payload.value_cents).toBe(150000);
    expect(payload.custom_fields).toEqual({ canal: "rotativo" });
    expect(payload.source_metadata).toMatchObject({
      clonado_de: { lead_id: DEAL_IN_PIPELINE.id, pipeline_id: PIPELINE },
    });


    expect(spies.encerraDemanda).toHaveBeenCalledTimes(1);
    const closing = argumentOfCall(spies.encerraDemanda);
    expect(closing.leadId).toBe(DEAL_IN_PIPELINE.id);
    expect(closing.desfecho).toBe("lost");
    expect(closing.motivo).toBe(REASON_OF_TRANSFER);
    expect(closing.razaoNaTimeline).toBe("Moved to another pipeline by the automation");
    expect(closing.payloadNaTimeline).toMatchObject({ to_pipeline_id: PIPELINE_B });


    const published = (ctx.context.lead ?? {}) as Record<string, unknown>;
    expect(published.id).toBe("clone-tag-0001");
    expect(published.pipeline_id).toBe(PIPELINE_B);


    expect(spies.moveLeadHandler).not.toHaveBeenCalled();
    expect(result.error).toBeUndefined();
    expect(result.detail).toMatchObject({ origem: DEAL_IN_PIPELINE.id });
  });

  it("CONTROL: business already in the rule funnel continues to be moved to another stage — same as today", async () => {
    cleansSpies();
    spies.moveLeadHandler.mockResolvedValue({ id: DEAL_IN_PIPELINE.id, pipeline_id: PIPELINE_B });

    const ctx = contextLocal({
      ...SCENARIOS_OF_TRANSFER,
      negocioNoFunilDaRegra: { id: DEAL_IN_PIPELINE.id },
    });

    ctx.context.lead = { ...DEAL_IN_PIPELINE, pipeline_id: PIPELINE_B };
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("success");
    expect(spies.moveLeadHandler).toHaveBeenCalledTimes(1);
    expect(spies.createLeadHandler).not.toHaveBeenCalled();
    expect(spies.encerraDemanda).not.toHaveBeenCalled();
  });

  it("CONTROL: without business at the event, today’s behavior does not change — creates", async () => {
    cleansSpies();
    spies.createLeadHandler.mockResolvedValue({ id: "novo-tag-0001", contact_id: CONTACT });

    const ctx = contextLocal({ ...SCENARIOS_OF_TRANSFER, etapaDePerda: null }, { comNegocio: false });
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("success");
    expect(spies.createLeadHandler).toHaveBeenCalledTimes(1);
    const payload = argumentOfCall(spies.createLeadHandler);
    expect(payload.pipeline_id).toBe(PIPELINE_B);
    expect(payload.source).toBe("automation");
    expect(payload.title).toBe("Helena Barros");
    expect(payload.source_metadata).toBeUndefined();
    expect(spies.moveLeadHandler).not.toHaveBeenCalled();
    expect(spies.encerraDemanda).not.toHaveBeenCalled();
  });

  it("CONTROL: another trigger with the business in another funnel continues to refuse (scope of #2155)", async () => {
    cleansSpies();
    spies.createLeadHandler.mockResolvedValue({ id: "clone-fora-de-escopo" });

    const ctx = contextLocal(SCENARIOS_OF_TRANSFER, { tipoDoEvento: "lead.stage_changed" });
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("failed");
    expect(result.error).toBe("cross_pipeline_move_not_allowed");
    expect(spies.createLeadHandler).not.toHaveBeenCalled();
    expect(spies.moveLeadHandler).not.toHaveBeenCalled();
    expect(spies.encerraDemanda).not.toHaveBeenCalled();
  });

  it("ONE transfer per event: the 2nd rule in the SAME context does not take the clone back (A→B→A)", async () => {
    cleansSpies();
    spies.createLeadHandler.mockResolvedValue({
      id: "clone-tag-0001",
      pipeline_id: PIPELINE_B,
      stage_id: STAGE_CHOSEN,
      contact_id: CONTACT,
    });
    spies.encerraDemanda.mockResolvedValue({ lead: { id: DEAL_IN_PIPELINE.id } });

    const stageOpenOf = {
      id: STAGE_OF_PIPELINE,
      pipeline_id: PIPELINE,
      position: 1,
      is_won: false,
      is_lost: false,
      is_archived: false,
    };
    const ctx = contextLocal({
      ...SCENARIOS_OF_TRANSFER,
      etapasDoDestino: [...STAGES_OF_PIPELINE_B, stageOpenOf],
    });
    const action = getAction("create_or_move_lead");

    const first = await action!.execute(ctx, CONFIG);
    const second = await action!.execute(ctx, { pipeline_id: PIPELINE, stage_id: STAGE_OF_PIPELINE });

    expect(first.status).toBe("success");
    expect(second.status).toBe("failed");
    expect(second.error).toBe("lead_already_transferred_in_event");
    expect(spies.createLeadHandler).toHaveBeenCalledTimes(1);
    expect(spies.encerraDemanda).toHaveBeenCalledTimes(1);

    expect((ctx.context.lead as Record<string, unknown>).pipeline_id).toBe(PIPELINE_B);
  });

  it("the reason for the transfer remains the canonical one, not commercial loss", () => {
    expect(DEFAULT_CHANGE_REASON).toBe(REASON_OF_TRANSFER);
  });
});
