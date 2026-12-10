import { readFileSync } from "node:fs";
import path from "node:path";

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
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";
import type { ActionCtx } from "@/lib/automation/types";

import "@/lib/automation/actions/create-or-move-lead";

const REASON_OF_TRANSFER = "moved_to_another_pipeline";

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "c0c0c0c0-0000-0000-0000-000000000001";
const PIPELINE_OF_RULE = "f0f0f0f0-0000-0000-0000-000000000002";
const OTHER_PIPELINE = "f0f0f0f0-0000-0000-0000-000000000003";
const STAGE_INITIAL = "e0e0e0e0-0000-0000-0000-000000000001";
const STAGE_CHOSEN = "e0e0e0e0-0000-0000-0000-000000000002";
const STAGE_OF_LOSS = "e0e0e0e0-0000-0000-0000-0000000000ff";

const TITULO_OF_ORIGIN = "Reforma da cozinha";
const DEAL_IN_OTHER_PIPELINE = {
  id: "1ea1-0000-0000-0000-000000000001",
  pipeline_id: OTHER_PIPELINE,
  status: "open",
  title: TITULO_OF_ORIGIN,
  contact_id: CONTACT,
  value_cents: 250000,
  currency: "BRL",
  tags: ["orcamento"],
  source: "whatsapp",
  custom_fields: { ambiente: "cozinha" },
  source_metadata: {},
};

const STAGES_OF_DESTINATION = [
  {
    id: STAGE_INITIAL,
    pipeline_id: PIPELINE_OF_RULE,
    position: 1,
    is_won: false,
    is_lost: false,
    is_archived: false,
  },
  {
    id: STAGE_CHOSEN,
    pipeline_id: PIPELINE_OF_RULE,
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

function context(scenarios: Parameters<typeof adminFalse>[0] = {}) {
  const ctx = {
    admin: adminFalse(scenarios),
    organizationId: ORG,
    ruleId: "r0r0r0r0-0000-0000-0000-000000000001",
    ruleName: "Novo negócio no funil A",
    event: {},
    context: {
      contact: { id: CONTACT, name: "Marina Prado", phone_number: "+5511900000000" },
    },
    requestId: "rule:r0r0r0r0-0000-0000-0000-000000000001",
  } as unknown as ActionCtx;
  return ctx;
}

const CONFIG = { pipeline_id: PIPELINE_OF_RULE, stage_id: STAGE_CHOSEN };


function argumentOfCall(
  spy: { mock: { calls: unknown[][] } },
  index = 0,
): Record<string, unknown> {
  const call = spy.mock.calls[index];
  expect(call).toBeDefined();
  return (call as unknown[])[2] as Record<string, unknown>;
}

describe("create_or_move_lead — the rule moves the deal between funnels", () => {
  it("THE DEFECT: contact with a business opened in ANOTHER funnel transfers, does not create a second", async () => {
    spies.createLeadHandler.mockReset();
    spies.moveLeadHandler.mockReset();
    spies.encerraDemanda.mockReset();
    spies.createLeadHandler.mockResolvedValue({
      id: "clone-0001",
      pipeline_id: PIPELINE_OF_RULE,
      stage_id: STAGE_CHOSEN,
      contact_id: CONTACT,
    });
    spies.encerraDemanda.mockResolvedValue({ lead: { id: DEAL_IN_OTHER_PIPELINE.id } });

    const ctx = context({ negocioEmOutroFunil: DEAL_IN_OTHER_PIPELINE, etapasDoDestino: STAGES_OF_DESTINATION, etapaDePerda: { id: STAGE_OF_LOSS } });
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("success");


    expect(spies.createLeadHandler).toHaveBeenCalledTimes(1);
    const payload = argumentOfCall(spies.createLeadHandler);
    expect(payload.pipeline_id).toBe(PIPELINE_OF_RULE);
    expect(payload.stage_id).toBe(STAGE_CHOSEN);
    expect(payload.title).toBe(TITULO_OF_ORIGIN);
    expect(payload.contact_id).toBe(CONTACT);
    expect(payload.value_cents).toBe(250000);
    expect(payload.custom_fields).toEqual({ ambiente: "cozinha" });
    expect(payload.source_metadata).toMatchObject({
      clonado_de: { lead_id: DEAL_IN_OTHER_PIPELINE.id, pipeline_id: OTHER_PIPELINE },
    });


    expect(spies.encerraDemanda).toHaveBeenCalledTimes(1);
    const closing = argumentOfCall(spies.encerraDemanda);
    expect(closing.leadId).toBe(DEAL_IN_OTHER_PIPELINE.id);
    expect(closing.desfecho).toBe("lost");
    expect(closing.motivo).toBe(REASON_OF_TRANSFER);
    expect(closing.payloadNaTimeline).toMatchObject({ to_pipeline_id: PIPELINE_OF_RULE });


    const published = (ctx.context.lead ?? {}) as Record<string, unknown>;
    expect(published.id).toBe("clone-0001");
    expect(spies.moveLeadHandler).not.toHaveBeenCalled();
  });

  it("CONTROL: business opened in the SAME funnel continues to be moved to another stage", async () => {
    spies.createLeadHandler.mockReset();
    spies.moveLeadHandler.mockReset();
    spies.encerraDemanda.mockReset();
    spies.moveLeadHandler.mockResolvedValue({ id: "no-mesmo-funil", pipeline_id: PIPELINE_OF_RULE });

    const ctx = context({ negocioNoFunilDaRegra: { id: "no-mesmo-funil" }, etapasDoDestino: STAGES_OF_DESTINATION, etapaDePerda: { id: STAGE_OF_LOSS } });
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("success");
    expect(spies.moveLeadHandler).toHaveBeenCalledTimes(1);
    expect(spies.createLeadHandler).not.toHaveBeenCalled();
    expect(spies.encerraDemanda).not.toHaveBeenCalled();
  });

  it("CONTROL: without an open business, action creates — as it always has", async () => {
    spies.createLeadHandler.mockReset();
    spies.moveLeadHandler.mockReset();
    spies.encerraDemanda.mockReset();
    spies.createLeadHandler.mockResolvedValue({ id: "novo-0001", contact_id: CONTACT });

    const ctx = context({ etapasDoDestino: STAGES_OF_DESTINATION });
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("success");
    expect(spies.createLeadHandler).toHaveBeenCalledTimes(1);
    const payload = argumentOfCall(spies.createLeadHandler);
    expect(payload.source).toBe("automation");
    expect(payload.title).toBe("Marina Prado");
    expect(payload.source_metadata).toBeUndefined();
    expect(spies.encerraDemanda).not.toHaveBeenCalled();
  });

  it("origin without loss step is explicit refusal, never half transfer", async () => {
    spies.createLeadHandler.mockReset();
    spies.encerraDemanda.mockReset();
    spies.createLeadHandler.mockResolvedValue({ id: "clone-0002" });

    const ctx = context({
      negocioEmOutroFunil: DEAL_IN_OTHER_PIPELINE,
      etapasDoDestino: STAGES_OF_DESTINATION,
      etapaDePerda: null,
    });
    const action = getAction("create_or_move_lead");
    const result = await action!.execute(ctx, CONFIG);

    expect(result.status).toBe("failed");
    expect(spies.createLeadHandler).not.toHaveBeenCalled();
    expect(spies.encerraDemanda).not.toHaveBeenCalled();
  });
});

describe("the reason for the transfer — the two halves of the same name", () => {
  const root = process.cwd();
  const baseline = readFileSync(path.join(root, "supabase/baseline.sql"), "utf8");

  it("is the exchange pattern and enters the vocabulary of the code", () => {
    expect(DEFAULT_CHANGE_REASON).toBe(REASON_OF_TRANSFER);
    expect([...CANONICAL_LOST_REASONS]).toContain(REASON_OF_TRANSFER);
  });

  it("the trigger accepts the reason — otherwise the bank refuses to close with 22023", () => {

    const cut = baseline.lastIndexOf(
      "create or replace function public.fn_validate_lost_reason_required",
    );
    expect(cut).toBeGreaterThan(0);
    expect(baseline.slice(cut, cut + 2000)).toContain(`'${REASON_OF_TRANSFER}'`);
  });

  it("the loss metric does not count the transfer", () => {
    const cut = baseline.lastIndexOf("create or replace function public.fn_attendant_metrics(");
    expect(cut, "fn_attendant_metrics não encontrada no baseline").toBeGreaterThan(-1);
    const metric = baseline.slice(cut);
    expect(metric).toContain(`coalesce(lost_reason, '') <> '${REASON_OF_TRANSFER}'`);
  });

  it("migration 0266 exists, it is in the baseline and in the MANIFEST", () => {
    const files = readFileSync(path.join(root, "supabase/migrations/MANIFEST.md"), "utf8");
    expect(files).toContain("0266_");
    expect(baseline).toContain("migration 0266");
  });
});
