import { describe, expect, it, vi } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { applyLeadStateUpdate, proximaAcaoGenerica } from "@/lib/agent-engine/agent/lead-state";
import type { Queryable } from "@/lib/agent-engine/queue/queue";

const IDS = { tenantId: "org-1", leadId: "contato-1" };


const GENERICAS = [
  "Respond to the client",
  "responder ao cliente.",
  "Responder cliente",
  "Responder o lead",
  "Responder à dúvida do cliente",
  "Responder a nova mensagem do cliente",
  "Serve the client",
  "Retornar ao cliente",
  "Reply",
  "Responder al cliente",
];


const WITH_CONTENT = [
  "Enviar o orçamento do modelo X até sexta",
  "Responder ao cliente com o orçamento do modelo X",
  "Responder a objeção de preço com o plano anual",
  "Aguardar o comprovante do Pix",
  "Aguardar resposta do cliente",
  "Ligar amanhã às 10h para confirmar o endereço",
];

function database(current: { stage: string; next_action: string | null } | null = null) {
  const upserts: unknown[][] = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes("from lead_state where")) {
        return { rows: current ? [{ ...current, qualification: {} }] : [] };
      }
      upserts.push(params);
      return {
        rows: [{ stage: params[2], qualification: {}, next_action: params[4], next_action_seq: 1 }],
      };
    }),
  };
  return { db: db as unknown as Queryable, upserts };
}

describe("update_lead_state with a sentence that says nothing", () => {
  it("does not record the sentence, does not advance the identity of the proposal and warns the model", async () => {
    const { db, upserts } = database();
    const r = await applyLeadStateUpdate(db, IDS, { next_action: "Respond to the client" });

    expect(upserts[0]?.[4]).toBeNull();
    expect(upserts[0]?.[5]).toBe(false);
    expect(r.ok && r.message).toContain("The next action was NOT saved:");
  });

  it("the rest of the call counts: the stage advances even with the empty sentence", async () => {
    const { db, upserts } = database({ stage: "new", next_action: null });
    const r = await applyLeadStateUpdate(db, IDS, {
      stage: "contacted",
      reason: "cliente respondeu",
      next_action: "Respond to the client",
    });

    expect(r.ok && r.transition).toMatchObject({ from: "new", to: "contacted" });
    expect(upserts[0]?.[2]).toBe("contacted");
    expect(upserts[0]?.[4]).toBeNull();
  });

  it("the proposal that was already on the card remains as it was", async () => {
    const { db, upserts } = database({ stage: "new", next_action: "Enviar o orçamento até sexta" });
    await applyLeadStateUpdate(db, IDS, { next_action: "Respond to the client" });

    expect(upserts[0]?.[4]).toBe("Enviar o orçamento até sexta");
    expect(upserts[0]?.[5]).toBe(false);
  });
});

describe("proximaAcaoGenerica", () => {
  it.each(GENERICAS)("%s is not next action", (phrase) => {
    expect(proximaAcaoGenerica(phrase)).toBe(true);
  });

  it.each(WITH_CONTENT)("control: %s has content", (phrase) => {
    expect(proximaAcaoGenerica(phrase)).toBe(false);
  });
});

describe("the field description teaches the model", () => {
  it("says what the next action is, denies the empty sentence and omits the field", () => {
    const shape = (
      AGENT_TOOL_DEFS.update_lead_state.inputSchema as unknown as {
        shape: Record<string, { description?: string }>;
      }
    ).shape;
    const description = shape.next_action?.description ?? "";

    expect(description).toContain("concrete next action agreed with the lead (what and by when; e.g.:");
    expect(description).toContain("\"Respond to the client\" isn't a next action:");
    expect(description).toContain("don't send this field");
  });
});

describe("controls: what is still valid", () => {
  it("a concrete action continues to be recorded, and the identity advances", async () => {
    const { db, upserts } = database();
    const r = await applyLeadStateUpdate(db, IDS, {
      next_action: "Enviar o orçamento do modelo X até sexta",
    });

    expect(upserts[0]?.[4]).toBe("Enviar o orçamento do modelo X até sexta");
    expect(upserts[0]?.[5]).toBe(true);
    expect(r.ok && r.message).not.toContain("NÃO foi gravada");
  });

  it("null clears the proposal, as before", async () => {
    const { db, upserts } = database({ stage: "new", next_action: "Enviar o orçamento até sexta" });
    await applyLeadStateUpdate(db, IDS, { next_action: null });

    expect(upserts[0]?.[4]).toBeNull();
    expect(upserts[0]?.[5]).toBe(true);
  });
});
