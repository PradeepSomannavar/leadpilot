import { describe, expect, it } from "vitest";

import {
  contatosQueSoResponderamAAutomacao,
  JANELA_DA_RESPOSTA_A_AUTOMACAO_MS,
  type CandidatoDoSilencio,
} from "./resposta-a-automacao";

function fakeAdmin(replies: Array<Array<Record<string, unknown>>>) {
  const queries: Array<Array<{ metodo: string; args: unknown[] }>> = [];
  const from = (table: string) => {
    const calls: Array<{ metodo: string; args: unknown[] }> = [{ metodo: "from", args: [table] }];
    const rows = replies[queries.length] ?? [];
    queries.push(calls);
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
          }
          return (...args: unknown[]) => {
            calls.push({ metodo: String(prop), args });
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as never, consultas: queries };
}

const ORG = "org-1";

function candidate(contactId: string, conversationId: string, inboundAt: string): CandidatoDoSilencio {
  return { contactId, conversationId, inboundAt };
}

describe("contatosQueSoResponderamAAutomacao — question and decision", () => {
  it("reported birthday automation at 09h07 and heart at 09h11 excludes flow", async () => {
    const { admin, consultas: queriesLocal } = fakeAdmin([
      [

        { conversation_id: "conv-1", sent_via: "ai", sent_at: "2026-10-28T12:11:30.000Z" },
        { conversation_id: "conv-1", sent_via: "automation", sent_at: "2026-10-28T12:07:00.000Z" },
      ],
    ]);

    const outside = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-1", "2026-10-28T12:11:00.000Z"),
    ]);

    expect(outside).toEqual(new Set(["contato-1"]));
    const callsLocal = queriesLocal[0]!;
    expect(callsLocal[0]).toEqual({ metodo: "from", args: ["messages"] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["organization_id", ORG] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["direction", "outbound"] });
    expect(callsLocal).toContainEqual({ metodo: "in", args: ["conversation_id", ["conv-1"]] });


    const since = callsLocal.find((c) => c.metodo === "gte")!.args[1] as string;
    const window = Date.parse("2026-10-28T12:11:00.000Z") - Date.parse(since);
    expect(window).toBeGreaterThanOrEqual(48 * 3_600_000);
    expect(window).toBeLessThanOrEqual(72 * 3_600_000);
  });

  it("replies to AI rather than automation remain eligible", async () => {
    const { admin } = fakeAdmin([
      [{ conversation_id: "conv-1", sent_via: "ai", sent_at: "2026-10-28T12:07:00.000Z" }],
    ]);

    const outsideLocal = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-1", "2026-10-28T12:11:00.000Z"),
    ]);

    expect(outsideLocal).toEqual(new Set());
  });

  it("LATEST prior outbound decides; intervening human reply stays eligible", async () => {


    const { admin } = fakeAdmin([
      [
        { conversation_id: "conv-1", sent_via: "user", sent_at: "2026-10-28T12:09:00.000Z" },
        { conversation_id: "conv-1", sent_via: "automation", sent_at: "2026-10-28T12:07:00.000Z" },
      ],
    ]);

    const outsideLocal2 = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-1", "2026-10-28T12:11:00.000Z"),
    ]);

    expect(outsideLocal2).toEqual(new Set());
  });

  it("automation older than 48h does not exclude replies", async () => {
    const { admin } = fakeAdmin([
      [{ conversation_id: "conv-1", sent_via: "automation", sent_at: "2026-10-20T12:07:00.000Z" }],
    ]);

    const outsideLocal3 = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-1", "2026-10-28T12:11:00.000Z"),
    ]);

    expect(outsideLocal3).toEqual(new Set());
    expect(Date.parse("2026-10-28T12:11:00.000Z") - Date.parse("2026-10-20T12:07:00.000Z")).toBeGreaterThan(
      JANELA_DA_RESPOSTA_A_AUTOMACAO_MS,
    );
  });

  it("campaign sends use the SAME automation marker", async () => {
    const { admin } = fakeAdmin([
      [{ conversation_id: "conv-campanha", sent_via: "automation", sent_at: "2026-10-28T11:00:00.000Z" }],
    ]);

    const outsideLocal4 = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-campanha", "conv-campanha", "2026-10-28T11:04:00.000Z"),
    ]);

    expect(outsideLocal4).toEqual(new Set(["contato-campanha"]));
  });

  it("no preceding outbound means genuine eligible silence", async () => {
    const { admin } = fakeAdmin([[]]);

    const outsideLocal5 = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-1", "2026-10-28T12:11:00.000Z"),
    ]);

    expect(outsideLocal5).toEqual(new Set());
  });

  it("dual-number contacts use only winning-inbound conversation", async () => {


    const { admin } = fakeAdmin([
      [{ conversation_id: "conv-b", sent_via: "automation", sent_at: "2026-10-28T12:07:00.000Z" }],
    ]);

    const outsideLocal6 = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-a", "2026-10-28T08:00:00.000Z"),
      candidate("contato-1", "conv-b", "2026-10-28T12:11:00.000Z"),
    ]);

    expect(outsideLocal6).toEqual(new Set(["contato-1"]));
  });

  it("empty lists avoid database queries", async () => {
    const { admin, consultas: queriesLocal2 } = fakeAdmin([[{ conversation_id: "conv-1" }]]);

    const outsideLocal7 = await contatosQueSoResponderamAAutomacao(admin, ORG, []);

    expect(outsideLocal7).toEqual(new Set());
    expect(queriesLocal2).toHaveLength(0);
  });
});

describe("contatosQueSoResponderamAAutomacao — excludes only wholly contentless replies", () => {

  const AUTOMATION = { conversation_id: "conv-1", sent_via: "automation", sent_at: "2026-10-28T12:07:00.000Z" };
  const INBOUND_AT = "2026-10-28T12:11:00.000Z";

  it("bodyless type=reaction replies are excluded", async () => {
    const { admin, consultas: queriesLocal3 } = fakeAdmin([
      [AUTOMATION],
      [{ conversation_id: "conv-1", type: "reaction", body: null, sent_at: INBOUND_AT }],
    ]);

    const outsideLocal8 = await contatosQueSoResponderamAAutomacao(admin, ORG, [candidate("contato-1", "conv-1", INBOUND_AT)]);

    expect(outsideLocal8).toEqual(new Set(["contato-1"]));
    const content = queriesLocal3[1]!;
    expect(content[0]).toEqual({ metodo: "from", args: ["messages"] });
    expect(content).toContainEqual({ metodo: "eq", args: ["organization_id", ORG] });
    expect(content).toContainEqual({ metodo: "eq", args: ["direction", "inbound"] });
    expect(content).toContainEqual({ metodo: "in", args: ["conversation_id", ["conv-1"]] });
    expect(content.some((c) => c.metodo === "gte")).toBe(true);
    expect(content.some((c) => c.metodo === "lte")).toBe(true);
  });

  it("emoji-only text without letters/digits is excluded", async () => {
    const { admin } = fakeAdmin([
      [AUTOMATION],
      [{ conversation_id: "conv-1", type: "text", body: "❤️", sent_at: INBOUND_AT }],
    ]);

    const outsideLocal9 = await contatosQueSoResponderamAAutomacao(admin, ORG, [candidate("contato-1", "conv-1", INBOUND_AT)]);

    expect(outsideLocal9).toEqual(new Set(["contato-1"]));
  });

  it("substantive campaign replies remain eligible for resumption", async () => {
    const { admin } = fakeAdmin([
      [AUTOMATION],
      [
        { conversation_id: "conv-1", type: "text", body: "quero, quanto custa?", sent_at: INBOUND_AT },
      ],
    ]);

    const outsideLocal10 = await contatosQueSoResponderamAAutomacao(admin, ORG, [candidate("contato-1", "conv-1", INBOUND_AT)]);

    expect(outsideLocal10).toEqual(new Set());
  });

  it("reaction followed by substantive text in SAME period is retained", async () => {


    const { admin } = fakeAdmin([
      [AUTOMATION],
      [
        { conversation_id: "conv-1", type: "text", body: "quanto fica o plano de 2 linhas?", sent_at: "2026-10-28T12:14:00.000Z" },
        { conversation_id: "conv-1", type: "reaction", body: null, sent_at: "2026-10-28T12:11:00.000Z" },
      ],
    ]);

    const outsideLocal11 = await contatosQueSoResponderamAAutomacao(admin, ORG, [
      candidate("contato-1", "conv-1", "2026-10-28T12:14:00.000Z"),
    ]);

    expect(outsideLocal11).toEqual(new Set());
  });
});
