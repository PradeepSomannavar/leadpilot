import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { McpContext } from "@/lib/mcp/types";
import type * as ActivityEmitter from "@/lib/leads/activity-emitter";
import type * as ServiceBoundary from "@/lib/atendimento/fronteira-server";
import {
  chaveDaEscritaDoNegocio,
  criarFilaDeEscritasDoNegocio,
  PRAZO_ESCRITA_NEGOCIO_MS,
} from "@/lib/ai/runtime/escritas-do-negocio";

const dublS = vi.hoisted(() => ({ banco: null as unknown, comandoVigente: true }));
vi.mock("@/lib/atendimento/fronteira-server", async (original) => ({
  ...(await original() as typeof ServiceBoundary),
  guardServiceEffect: vi.fn(async () => {
    if (!dublS.comandoVigente) throw new Error("service_boundary_stale");
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => dublS.banco }));
vi.mock("@/lib/atendimento/origem", () => ({
  observeServiceOrigin: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/leads/activity-emitter", async (original) => ({
  ...(await original() as typeof ActivityEmitter),
  emitLeadActivity: vi.fn(async () => {
    (dublS.banco as ReturnType<typeof database>).atividade();
    return { ok: true };
  }),
}));
vi.mock("@/lib/mcp/tools", async () => {
  const { crmUpdateLead, crmMoveLeadStage } = await import("@/lib/mcp/tools/leads");
  const { crmManageTags } = await import("@/lib/mcp/tools/governance");
  const tools = [crmUpdateLead, crmMoveLeadStage, crmManageTags];
  return { allTools: tools, getToolByName: (name: string) => tools.find((t) => t.name === name) };
});

const { crmUpdateLead, crmMoveLeadStage } = await import("@/lib/mcp/tools/leads");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");
const { auditMcpToolCall } = await import("@/lib/mcp/audit");
const { audit } = await import("@/lib/audit");
const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const STAGE = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";

function port() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { espera: wait, liberar: release };
}

function database({ segurarEdicao: holdEdit = false } = {}) {
  let review = 0;
  const readStage = port();
  const releasesStage = port();
  const edited = port();
  const releasesEdit = port();
  let readingsStage = 0;
  let pause = true;
  const lead: Record<string, unknown> = {
    id: LEAD,
    organization_id: ORG,
    pipeline_id: PIPELINE,
    stage_id: "origem",
    status: "open",
    contact_id: null,
    updated_at: "r0",
    description: "Antes",
    custom_fields: {},
    tags: [],
    owner_user_id: null,
  };
  const bump = () => {
    lead.updated_at = `r${++review}`;
  };
  return {
    lead,
    leuEtapa: readStage,
    liberaEtapa: releasesStage,
    editou: edited,
    liberaEdicao: releasesEdit,
    get leiturasEtapa() { return readingsStage; },
    atividade: () => bump(),
    humano: () => {
      lead.description = "Edição humana";
      bump();
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      const q = {
        then: (resolveLocal: (r: unknown) => unknown) => {
          if (patch) {
            Object.assign(lead, patch);
            bump();
          }
          return resolveLocal({ data: [{ ...lead }], error: null });
        },
        select: () => q,
        eq: (field: string, value: unknown) => {
          filters[field] = value;
          return q;
        },
        update: (value: Record<string, unknown>) => {
          patch = value;
          return q;
        },
        maybeSingle: async () => {
          if (table === "crm_pipelines") return { data: { settings: {} }, error: null };
          if (table === "crm_stages") {
            if (filters.id === STAGE) readingsStage++;
            if (pause && filters.id === STAGE) {
              pause = false;
              readStage.liberar();
              await releasesStage.espera;
            }
            return {
              data: {
                id: filters.id,
                name: "Stage",
                pipeline_id: PIPELINE,
                organization_id: ORG,
                is_lost: false,
                is_won: false,
              },
              error: null,
            };
          }
          if (table !== "crm_leads") throw new Error(`consulta inesperada: ${table}`);
          if (filters.organization_id && filters.organization_id !== ORG)
            return { data: null, error: null };
          if (patch) {
            if (filters.updated_at && filters.updated_at !== lead.updated_at)
              return { data: null, error: null };
            Object.assign(lead, patch);
            bump();
            if (holdEdit && patch.description) {
              edited.liberar();
              await releasesEdit.espera;
            }
          }
          return { data: { ...lead }, error: null };
        },
      };
      return q;
    },
    rpc: async () => ({ data: null, error: null }),
  };
}

function context(sb: unknown): McpContext {
  return {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: "agente-ficticio", role: "ai_operator" },
    apiTokenId: "token-ficticio",
    requestId: "turno-ficticio",
    supabase: sb as SupabaseClient,
  };
}
function build(sb: unknown, contactShift?: string, includeTags = false) {
  const ctx = context(sb);
  return pickToolsFromMcp({
    supabase: ctx.supabase,
    ctx,
    auth: {
      organizationId: ORG,
      role: ctx.role,
      actor: ctx.actor,
      apiTokenId: ctx.apiTokenId,
      scopes: ["mcp:read", "mcp:write"],
    },
    toolIds: [crmUpdateLead.name, crmMoveLeadStage.name, ...(includeTags ? ["crm_manage_tags"] : [])],
    pipelineIds: [PIPELINE],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  });
}
const move = { lead_id: LEAD, to_stage_id: STAGE, position_in_stage: 10 };
const edit = { lead_id: LEAD, description: "Atualização fictícia" };
const options = { toolCallId: "chamada-ficticia", messages: [], context: undefined };

beforeEach(() => {
  vi.clearAllMocks();
  dublS.comandoVigente = true;
});

describe("playback with native handlers", () => {
  it("editing followed by movement in the same step rereads the review after the activity", async () => {
    const sb = database({ segurarEdicao: true });
    dublS.banco = sb;
    sb.liberaEtapa.liberar();
    const tools = build(sb);
    const editLocal = tools.crm_update_lead!.execute!(edit, options);
    await sb.editou.espera;
    const movement = tools.crm_move_lead_stage!.execute!(move, options);
    await new Promise((resolve) => setTimeout(resolve, 0));


    let results: unknown[];
    try {
      expect(sb.lead.description).toBe(edit.description);
      expect(sb.leiturasEtapa).toBe(0);
    } finally {
      sb.liberaEdicao.liberar();
      results = await Promise.all([editLocal, movement]);
    }
    expect(results.every((r) => !!r && typeof r === "object" && "lead" in r)).toBe(true);
    expect(sb.lead).toMatchObject({ stage_id: STAGE, description: edit.description });
    expect(vi.mocked(audit).mock.calls.map(([a]) => a.action)).toEqual([
      "lead.updated",
      "lead.moved",
    ]);
  });

  it("translated contact id and deal id share the same queue", async () => {
    const sb = database();
    dublS.banco = sb;
    const tools = build(sb, CONTACT);
    const movement = tools.crm_move_lead_stage!.execute!({ ...move, lead_id: CONTACT }, options);
    await sb.leuEtapa.espera;
    const editLocal = tools.crm_update_lead!.execute!(edit, options);

    await new Promise((resolve) => setTimeout(resolve, 0));
    sb.liberaEtapa.liberar();
    expect(await Promise.all([movement, editLocal])).toEqual([
      expect.objectContaining({ lead: expect.objectContaining({ id: LEAD, stage_id: STAGE }) }),
      expect.objectContaining({
        lead: expect.objectContaining({ id: LEAD, description: edit.description }),
      }),
    ]);
  });

  it("without the bridge, edit as move read the old review produces the 409", async () => {
    const sb = database();
    dublS.banco = sb;
    const movement = crmMoveLeadStage.handler(move, context(sb));
    const error = expect(movement).rejects.toMatchObject({
      code: "lead_stage_changed_concurrent",
      status: 409,
    });
    await sb.leuEtapa.espera;
    await crmUpdateLead.handler(edit, context(sb));
    sb.liberaEtapa.liberar();
    await error;
    expect(sb.lead.stage_id).toBe("origem");
  });

  it("in the bridge, simultaneous movement and editing ends with both effects and audits", async () => {
    const sb = database();
    dublS.banco = sb;
    const tools = build(sb);
    const movement = tools.crm_move_lead_stage!.execute!(move, options);
    await sb.leuEtapa.espera;
    const editLocal = tools.crm_update_lead!.execute!(edit, options);
    await new Promise((resolve) => setTimeout(resolve, 0));
    sb.liberaEtapa.liberar();
    const results = await Promise.all([movement, editLocal]);
    expect(results).toEqual([
      expect.objectContaining({ lead: expect.objectContaining({ stage_id: STAGE }) }),
      expect.objectContaining({
        lead: expect.objectContaining({ description: edit.description }),
      }),
    ]);
    expect(sb.lead).toMatchObject({ stage_id: STAGE, description: edit.description });
    expect(vi.mocked(audit).mock.calls.map(([a]) => a.action)).toEqual([
      "lead.moved",
      "lead.updated",
    ]);
    expect(vi.mocked(auditMcpToolCall).mock.calls.map(([a]) => a.success)).toEqual([true, true]);
  });

  it("human intervention during the movement still refuses, and the queue continues", async () => {
    const sb = database();
    dublS.banco = sb;
    const tools = build(sb);
    const movement = tools.crm_move_lead_stage!.execute!(move, options);
    await sb.leuEtapa.espera;
    sb.humano();
    sb.liberaEtapa.liberar();
    expect(await movement).toEqual({ error: "Lead was modified concurrently." });
    expect(sb.lead.stage_id).toBe("origem");
    expect(sb.lead.description).toBe("Edição humana");
    expect(await tools.crm_update_lead!.execute!(edit, options)).toHaveProperty("lead");
    expect(vi.mocked(auditMcpToolCall).mock.calls.map(([a]) => a.success)).toEqual([false, true]);
  });

  it("tags that wait for another write revalidate the command before starting; the move that has not yet been written is rejected and a new round continues", async () => {
    const sb = database();
    dublS.banco = sb;
    sb.lead.tags = ["vip"];
    const tools = build(sb, undefined, true);
    const movement = tools.crm_move_lead_stage!.execute!(move, options);
    await sb.leuEtapa.espera;
    const args = { target_kind: "lead", target_id: LEAD, remove: ["vip"] };
    const tags = tools.crm_manage_tags!.execute!(args, options);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sb.lead.tags).toEqual(["vip"]);
    dublS.comandoVigente = false;
    sb.liberaEtapa.liberar();

    expect(await movement).toEqual({ error: "service_boundary_stale" });
    expect(sb.lead).toMatchObject({ stage_id: "origem", updated_at: "r0" });
    expect(await tags).toEqual({ error: "service_boundary_stale" });
    expect(sb.lead.tags).toEqual(["vip"]);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
    expect(vi.mocked(auditMcpToolCall).mock.calls.map(([a]) => a.success)).toEqual([false, false]);

    dublS.comandoVigente = true;
    expect(await build(sb, undefined, true).crm_manage_tags!.execute!(args, options))
      .toMatchObject({ tags: [] });
    expect(sb.lead.tags).toEqual([]);
  });
});

describe("queue for shift business", () => {
  it("wait until the first operation completes, not just until its first update", async () => {
    const queue = criarFilaDeEscritasDoNegocio();
    const lock = port();
    const order: string[] = [];
    const a = queue("org/card", async () => {
      order.push("update");
      await lock.espera;
      order.push("atividade");
    });
    const b = queue("org/card", async () => {
      order.push("move");
    });
    await Promise.resolve();
    expect(order).toEqual(["update"]);
    lock.liberar();
    await Promise.all([a, b]);
    expect(order).toEqual(["update", "atividade", "move"]);
  });
  it("independent deals and reads do not wait for pending writes", async () => {
    const queue = criarFilaDeEscritasDoNegocio();
    const lock = port();
    const a = queue("org/card-a", () => lock.espera);
    expect(await queue("org/card-b", async () => "outro")).toBe("outro");
    expect(await queue(null, async () => "leitura")).toBe("leitura");
    lock.liberar();
    await a;
  });
  it("failure of the first returns the error and does not contaminate the next", async () => {
    const queue = criarFilaDeEscritasDoNegocio();
    const a = queue("org/card", async () => {
      throw new Error("recusa");
    });
    const b = queue("org/card", async () => "ok");
    await expect(a).rejects.toThrow("recusa");
    expect(await b).toBe("ok");
    expect(await queue("org/card", async () => "nova")).toBe("nova");
  });
  it("different organizations do not share keys even with the same id", async () => {
    const def = { name: "crm_update_lead", category: "write" as const };
    const a = chaveDaEscritaDoNegocio("org-a", def, edit)!;
    const b = chaveDaEscritaDoNegocio("org-b", def, edit)!;
    expect(a).not.toBe(b);
    const queue = criarFilaDeEscritasDoNegocio();
    const lock = port();
    const pending = queue(a, () => lock.espera);
    expect(await queue(b, async () => "independente")).toBe("independente");
    lock.liberar();
    await pending;
  });
  it("Different assemblies have different queues", async () => {
    const a = criarFilaDeEscritasDoNegocio();
    const b = criarFilaDeEscritasDoNegocio();
    const lock = port();
    const pending = a("org/card", () => lock.espera);
    expect(await b("org/card", async () => "outro turno")).toBe("outro turno");
    lock.liberar();
    await pending;
  });
  it("key recognizes explicit lead and lead tags; read, contact and indirect targets are out", () => {
    const def = { name: "crm_update_lead", category: "write" as const };
    expect(chaveDaEscritaDoNegocio(ORG, def, edit)).toBe(JSON.stringify([ORG, LEAD]));
    expect(
      chaveDaEscritaDoNegocio(
        ORG,
        { ...def, name: "crm_manage_tags" },
        { target_kind: "lead", target_id: LEAD },
      ),
    ).toBe(JSON.stringify([ORG, LEAD]));
    expect(chaveDaEscritaDoNegocio(ORG, { ...def, category: "read" }, edit)).toBeNull();
    expect(
      chaveDaEscritaDoNegocio(
        ORG,
        { ...def, name: "crm_manage_tags" },
        { target_kind: "contact", target_id: LEAD },
      ),
    ).toBeNull();
    expect(
      chaveDaEscritaDoNegocio(ORG, { ...def, name: "crm_book_appointment" }, { contact_id: LEAD }),
    ).toBeNull();
  });
});

describe("deadline without releasing writing in progress", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("returns uncertain result, refuses queued and re-turns until late writing ends", async () => {
    const queue = criarFilaDeEscritasDoNegocio();
    const lock = port();
    const order: string[] = [];
    const active = queue("prazo/card", async () => {
      order.push("iniciada");
      await lock.espera;
      order.push("escrita tardia");
    });
    const next = vi.fn(async () => order.push("não deve executar"));
    const wait = queue("prazo/card", next);
    const refusalActive = expect(active).rejects.toThrow("lead_write_outcome_unknown");
    const refusalWait = expect(wait).rejects.toThrow("lead_write_outcome_unknown");
    await vi.advanceTimersByTimeAsync(PRAZO_ESCRITA_NEGOCIO_MS);
    await Promise.all([refusalActive, refusalWait]);
    expect(order).toEqual(["iniciada"]);
    const otherShift = criarFilaDeEscritasDoNegocio();
    await expect(otherShift("prazo/card", next)).rejects.toThrow("lead_write_outcome_unknown");
    expect(await otherShift("outra-org/card", async () => "outro tenant")).toBe("outro tenant");
    expect(await otherShift("prazo/outro-card", async () => "outro card")).toBe("outro card");
    expect(await otherShift(null, async () => "leitura")).toBe("leitura");
    lock.liberar();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["iniciada", "escrita tardia"]);
    expect(next).not.toHaveBeenCalled();

    await expect(queue("prazo/card", next)).rejects.toThrow("lead_write_outcome_unknown");
    expect(await otherShift("prazo/card", async () => "novo turno legítimo")).toBe("novo turno legítimo");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clearing the oldest pending issue does not delete another unfinished operation from the same key", async () => {

    const a = port();
    const b = port();
    const first = criarFilaDeEscritasDoNegocio()("identidade/card", () => a.espera);
    const second = criarFilaDeEscritasDoNegocio()("identidade/card", () => b.espera);
    const refusals = [first, second].map((p) => expect(p).rejects.toThrow("lead_write_outcome_unknown"));
    await vi.advanceTimersByTimeAsync(PRAZO_ESCRITA_NEGOCIO_MS);
    await Promise.all(refusals);
    a.liberar();
    await vi.advanceTimersByTimeAsync(0);
    const newValue = criarFilaDeEscritasDoNegocio();
    const operation = vi.fn(async () => "ok");
    await expect(newValue("identidade/card", operation)).rejects.toThrow("lead_write_outcome_unknown");
    expect(operation).not.toHaveBeenCalled();
    b.liberar();
    await vi.advanceTimersByTimeAsync(0);
    expect(await newValue("identidade/card", operation)).toBe("ok");
  });

  it("late rejection of the handler also clears the pending issue without unhandled error or retry", async () => {
    const lock = port();
    const operation = vi.fn(async () => { await lock.espera; throw new Error("recusa tardia"); });
    const active = criarFilaDeEscritasDoNegocio()("rejeicao/card", operation);
    const refusal = expect(active).rejects.toThrow("lead_write_outcome_unknown");
    await vi.advanceTimersByTimeAsync(PRAZO_ESCRITA_NEGOCIO_MS);
    await refusal;
    lock.liberar();
    await vi.advanceTimersByTimeAsync(0);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(await criarFilaDeEscritasDoNegocio()("rejeicao/card", async () => "ok")).toBe("ok");
  });

  it("in the native bridge, audit marks failure and the model receives uncertainty without starting movement", async () => {
    const sb = database({ segurarEdicao: true });
    dublS.banco = sb;
    sb.liberaEtapa.liberar();
    const tools = build(sb);
    const editLocal = tools.crm_update_lead!.execute!(edit, options);
    await sb.editou.espera;
    const movement = tools.crm_move_lead_stage!.execute!(move, options);
    await vi.advanceTimersByTimeAsync(PRAZO_ESCRITA_NEGOCIO_MS);
    const error = expect.objectContaining({ error: "lead_write_outcome_unknown", resultado_incerto: true });
    expect(await editLocal).toEqual(error);
    expect(await movement).toEqual(error);
    expect(sb.leiturasEtapa).toBe(0);
    expect(await build(sb).crm_move_lead_stage!.execute!(move, options)).toEqual(error);
    expect(vi.mocked(auditMcpToolCall).mock.calls.map(([a]) => [a.success, a.errorMessage])).toEqual([
      [false, "lead_write_outcome_unknown"],
      [false, "lead_write_outcome_unknown"],
      [false, "lead_write_outcome_unknown"],
    ]);
    sb.liberaEdicao.liberar();
    await vi.advanceTimersByTimeAsync(0);

    expect(vi.mocked(audit).mock.calls.map(([a]) => a.action)).toEqual(["lead.updated"]);
    expect(sb.lead.stage_id).toBe("origem");
    expect(await build(sb).crm_move_lead_stage!.execute!(move, options)).toHaveProperty("lead");
    expect(sb.lead.stage_id).toBe(STAGE);
  });
});
