import { describe, expect, it } from "vitest";

import { motivoParaNaoRotear } from "./caso-da-conversa";
import { decideRouting, type RoutingCandidate } from "./decide";
import { motivoDoCasoParaRoteamento } from "./worker";
import { routingConfigSchema } from "@/lib/schemas/routing";

const NOW = new Date("2026-10-30T12:00:00Z");
const cand = (userId: string): RoutingCandidate => ({
  userId,
  currentLoad: 0,
  lastAssignedAt: null,
});
const config = routingConfigSchema.parse({ mode: "round_robin" });

describe("Routing exclusion reason — who owns the next action", () => {
  it("Without a case, the queue behaves as before", () => {
    expect(motivoParaNaoRotear(null, null)).toBeNull();
    expect(motivoParaNaoRotear(undefined, "2026-10-30T11:00:00Z")).toBeNull();
  });

  it("awaiting_human REQUESTS a person and remains routable", () => {
    expect(motivoParaNaoRotear({ status: "awaiting_human", encerradoEm: null }, null)).toBeNull();
  });

  it("An escalated case also requests a person", () => {
    expect(
      motivoParaNaoRotear({ status: "escalated", encerradoEm: "2026-10-30T10:00:00Z" }, null),
    ).toBeNull();
  });

  it("awaiting_lead means the CUSTOMER owns the next action; do not distribute", () => {
    expect(motivoParaNaoRotear({ status: "awaiting_lead", encerradoEm: null }, null)).toBe(
      "caso_aguardando_cliente",
    );
  });

  it("A customer reply AFTER the request restores routing", () => {
    expect(
      motivoParaNaoRotear(
        { status: "awaiting_lead", encerradoEm: null, atualizadoEm: "2026-10-30T11:00:00Z" },
        "2026-10-30T11:59:00Z",
      ),
    ).toBeNull();
  });

  it("A customer message BEFORE the request remains blocked", () => {
    expect(
      motivoParaNaoRotear(
        { status: "awaiting_lead", encerradoEm: null, atualizadoEm: "2026-10-30T11:00:00Z" },
        "2026-10-30T10:30:00Z",
      ),
    ).toBe("caso_aguardando_cliente");
  });

  it("A resolved case without new customer input does not distribute", () => {
    expect(
      motivoParaNaoRotear(
        { status: "resolved", encerradoEm: "2026-10-30T10:00:00Z" },
        "2026-10-30T09:00:00Z",
      ),
    ).toBe("caso_encerrado");
  });

  it("A canceled case without new customer input does not distribute", () => {
    expect(
      motivoParaNaoRotear({ status: "cancelled", encerradoEm: "2026-10-30T10:00:00Z" }, null),
    ).toBe("caso_encerrado");
  });

  it("Customer input AFTER closure means a new issue and restores routing", () => {
    expect(
      motivoParaNaoRotear(
        { status: "resolved", encerradoEm: "2026-10-28T10:00:00Z" },
        "2026-10-30T09:00:00Z",
      ),
    ).toBeNull();
  });

  it("Unknown status fails OPEN and distributes", () => {
    expect(
      motivoParaNaoRotear({ status: "estado_novo_do_futuro", encerradoEm: null }, null),
    ).toBeNull();
  });
});

describe("decideRouting — case overrides queue but loses to idempotency", () => {
  it("A case exclusion prevents assignment even with available attendants", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: false,
      eligibles: [cand("agente-a"), cand("agente-b")],
      config,
      attempts: 0,
      now: NOW,
      motivoDoCaso: "caso_aguardando_cliente",
    });
    expect(action).toEqual({ kind: "skip", reason: "caso_aguardando_cliente" });
  });

  it("Case decides WHETHER to distribute before number rules decide WHO receives", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: false,
      eligibles: [],
      config,
      defaultAssigneeUserId: "dono-do-numero",
      attempts: 0,
      now: NOW,
      motivoDoCaso: "caso_encerrado",
    });
    expect(action).toEqual({ kind: "skip", reason: "caso_encerrado" });
  });

  it("An already-owned conversation remains already_assigned; idempotency first", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: true,
      eligibles: [cand("agente-a")],
      config,
      attempts: 0,
      now: NOW,
      motivoDoCaso: "caso_aguardando_cliente",
    });
    expect(action).toEqual({ kind: "skip", reason: "already_assigned" });
  });

  it("Without a case exclusion, assignment remains unchanged", () => {
    const action = decideRouting({
      mode: "round_robin",
      alreadyAssigned: false,
      eligibles: [cand("agente-a")],
      config,
      attempts: 0,
      now: NOW,
      motivoDoCaso: null,
    });
    expect(action).toEqual({ kind: "assign", userId: "agente-a" });
  });
});

function clientDouble(response: { data: unknown; error: { message: string } | null }) {
  const calls: Array<{ tabela: string; filtros: string[]; ordens: string[]; limite?: number }> =
    [];
  const client = {
    from(table: string) {
      const record = {
        tabela: table,
        filtros: [] as string[],
        ordens: [] as string[],
        limite: undefined as number | undefined,
      };
      const chain: Record<string, unknown> = {
        select() {
          return chain;
        },
        eq(col: string, val: unknown) {
          record.filtros.push(`${col}=${String(val)}`);
          return chain;
        },
        order(col: string, opts: { ascending: boolean }) {
          record.ordens.push(`${col}:${opts.ascending ? "asc" : "desc"}`);
          return chain;
        },
        limit(n: number) {
          record.limite = n;
          return chain;
        },
        maybeSingle() {
          calls.push(record);
          return Promise.resolve(response);
        },
      };
      return chain;
    },
  };
  return { client, chamadas: calls };
}

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "22222222-2222-4222-8222-222222222222";

describe("Routing case reason — reads the latest case", () => {
  it("Reads one latest case for the ORGANIZATION and CONVERSATION", async () => {
    const { client, chamadas: callsLocal } = clientDouble({
      data: { status: "awaiting_lead", closed_at: null },
      error: null,
    });

    const reasonLocal = await motivoDoCasoParaRoteamento(client as never, ORG, {
      id: CONVERSATION,
      last_inbound_at: null,
    });
    expect(reasonLocal).toBe("caso_aguardando_cliente");

    const c = callsLocal[0]!;
    expect(c.tabela).toBe("agent_cases");
    // Service role bypassa RLS: o filtro de org é programático, não opcional.
    expect(c.filtros).toContain(`organization_id=${ORG}`);
    expect(c.filtros).toContain(`conversation_id=${CONVERSATION}`);
    expect(c.ordens).toEqual(["created_at:desc", "id:desc"]);
    expect(c.limite).toBe(1);
  });

  it("awaiting_lead uses updated_at as the request instant", async () => {
    const { client } = clientDouble({
      data: { status: "awaiting_lead", closed_at: null, updated_at: "2026-10-30T11:00:00Z" },
      error: null,
    });
    await expect(
      motivoDoCasoParaRoteamento(client as never, ORG, {
        id: CONVERSATION,
        last_inbound_at: "2026-10-30T11:59:00Z",
      }),
    ).resolves.toBeNull();
  });

  it("awaiting_human returns null and permits distribution", async () => {
    const { client } = clientDouble({
      data: { status: "awaiting_human", closed_at: null },
      error: null,
    });
    await expect(
      motivoDoCasoParaRoteamento(client as never, ORG, { id: CONVERSATION, last_inbound_at: null }),
    ).resolves.toBeNull();
  });

  it("A conversation without a case returns null", async () => {
    const { client } = clientDouble({ data: null, error: null });
    await expect(
      motivoDoCasoParaRoteamento(client as never, ORG, { id: CONVERSATION, last_inbound_at: null }),
    ).resolves.toBeNull();
  });

  it("Database failure does NOT crash the event; routing fails open", async () => {
    const { client } = clientDouble({ data: null, error: { message: "boom" } });
    await expect(
      motivoDoCasoParaRoteamento(client as never, ORG, { id: CONVERSATION, last_inbound_at: null }),
    ).resolves.toBeNull();
  });
});
