import { beforeEach, describe, expect, it, vi } from "vitest";

const NIL = "00000000-0000-0000-0000-000000000000";
const GOOD = "fb8061a5-27c0-4b13-9728-833b8f06828a";

vi.mock("@/lib/calendar/consulta", async (original) => {
  const real = await original<typeof import("@/lib/calendar/consulta")>();
  return { ...real, organizationAvailableSlots: vi.fn() };
});

vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));

const { organizationAvailableSlots: timesFreeOfOrg } = await import("@/lib/calendar/consulta");
const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");

function buildShift() {
  return pickToolsFromMcp({
    toolIds: ["crm_find_free_slots"],
    auth: {
      organizationId: "org-1",
      role: "ai_operator",
      scopes: ["mcp:read", "mcp:write"],
      actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
      apiTokenId: "tok-1",
    },
    ctx: {
      organizationId: "org-1",
      role: "ai_operator",
      actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
      apiTokenId: "tok-1",
      requestId: "req-1",
    },
    supabase: {} as never,
    pipelineIds: null,
    handoffToolEnabled: false,
  } as never);
}

async function runWithOwner(owner: string): Promise<Record<string, unknown> | undefined> {
  vi.mocked(timesFreeOfOrg).mockResolvedValue({
    ok: true,
    slots: [],
    fusoDaRegra: "America/Sao_Paulo",
    publicouHorarios: true,
    fusoSuposto: false,
    fontesDefasadas: [],
    agendaExternaNuncaLida: false,
  } as never);

  const tools = buildShift();
  const target = tools["crm_find_free_slots"] as unknown as {
    execute: (a: unknown) => Promise<unknown>;
  };
  expect(target, "pickToolsFromMcp não montou crm_find_free_slots").toBeTruthy();

  await target.execute({ event_type_slug: "hof-e-botox", dias_a_frente: 7, owner_user_id: owner });


  return vi.mocked(timesFreeOfOrg).mock.calls[0]?.[2] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the agent seam sanitizes the uuid invented by the model", () => {
  it("the landfill uuid DOES NOT arrive at the consultation — the owner of the type returns to value", async () => {
    const params = await runWithOwner(NIL);

    expect(params, "a coleta não chegou a ser chamada").toBeTruthy();


    expect(params?.ownerUserId).toBeNull();
    expect(params?.ownerUserId).not.toBe(NIL);
  });

  it("a LEGITIMATE owner passes through intact — hygiene is not good data", async () => {


    const params = await runWithOwner(GOOD);

    expect(params?.ownerUserId).toBe(GOOD);
  });
});
