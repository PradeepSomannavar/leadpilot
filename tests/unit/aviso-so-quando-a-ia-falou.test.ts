import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => send(...args),
}));
vi.mock("@/lib/escalacao/atendentes", () => ({
  carregarRosterDeAtendimento: vi.fn(async () => []),
  podeAssumirAgora: vi.fn(() => false),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";

type Speech = { metadata: Record<string, unknown> | null; created_at: string; status: string };


let filters: [string, unknown][] = [];

function database(speeches: Speech[] | { erro: string }) {
  filters = [];
  return {
    from(table: string) {
      if (table === "messages") {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            return chain;
          },
          order: () => chain,
          limit: async () =>
            Array.isArray(speeches)
              ? { data: speeches, error: null }
              : { data: null, error: { message: speeches.erro } },
        };
        return chain;
      }
      if (table === "organizations") {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: { locale: "pt-BR" }, error: null }),
        };
        return chain;
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  } as never;
}

const ENTRY = {
  organizationId: ORG,
  conversationId: CONVERSATION,
  contactId: "22222222-2222-4222-8222-222222222222",
  reason: "low_sentiment",
};

const now = () => new Date().toISOString();
const hoursBehind = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();
const speechOfIa = (created_at: string): Speech => ({ metadata: null, created_at, status: "sent" });
const notice = (created_at: string, status = "sent"): Speech => ({
  metadata: { aviso_de_escalacao: true, handoff_reason: "low_sentiment" },
  created_at,
  status,
});

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ status: "sent", error_code: null });
});

describe("guard 1 — the AI needs to have spoken in this conversation", () => {
  it("AI that never spoke in the conversation has no withdrawal to announce: nothing comes out", async () => {
    const r = await avisarLeadDoCrm(database([]), ENTRY);
    expect(r).toEqual({ avisado: false, porque: "ia_nunca_falou_nesta_conversa" });
    expect(send).not.toHaveBeenCalled();
  });

  it("previous warning does NOT count as AI speech — otherwise the first undue warning would legitimize the second", async () => {


    const r = await avisarLeadDoCrm(database([notice(hoursBehind(30))]), ENTRY);
    expect(r).toEqual({ avisado: false, porque: "ia_nunca_falou_nesta_conversa" });
    expect(send).not.toHaveBeenCalled();
  });

  it("the AI has spoken and there is no warning: the sentence comes out, once", async () => {
    const r = await avisarLeadDoCrm(database([speechOfIa(now())]), ENTRY);
    expect(r).toEqual({ avisado: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("external agent via MCP (speech recorded as 'system'): the sentence comes out, once", async () => {
    const r = await avisarLeadDoCrm(database([]), { ...ENTRY, origem: "mcp_externo" });
    expect(r).toEqual({ avisado: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("the exception is ONLY the external MCP: AI's speechless feeling remains silent", async () => {
    const r = await avisarLeadDoCrm(database([]), { ...ENTRY, origem: "sentimento" });
    expect(r).toEqual({ avisado: false, porque: "ia_nunca_falou_nesta_conversa" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("guard 2 — one warning per conversation every 24 hours", () => {
  it("recent notice DELIVERED: does not repeat, and the outcome says that the customer was notified", async () => {


    const r = await avisarLeadDoCrm(database([notice(hoursBehind(1)), speechOfIa(hoursBehind(2))]), ENTRY);
    expect(r).toEqual({ avisado: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("recent warning IN THE QUEUE (channel outside): does not repeat, and the outcome says it is in the queue", async () => {


    const r = await avisarLeadDoCrm(database([notice(hoursBehind(1), "queued"), speechOfIa(hoursBehind(2))]), ENTRY);
    expect(r).toEqual({
      avisado: false,
      porque: "aviso_ja_enviado_na_janela",
      motivoCodigo: "na_fila_canal_fora",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("recent warning that FAILED does not count: the customer never received it, the sentence comes out", async () => {
    const r = await avisarLeadDoCrm(database([notice(hoursBehind(1), "failed"), speechOfIa(hoursBehind(2))]), ENTRY);
    expect(r).toEqual({ avisado: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("OLD warning (25 h) does not block the new one — tomorrow's honest passage warns", async () => {
    const r = await avisarLeadDoCrm(database([notice(hoursBehind(25)), speechOfIa(hoursBehind(26))]), ENTRY);
    expect(r).toEqual({ avisado: true });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("reading the lines", () => {
  it("filters by organization AND conversation — the customer is a service role, without RLS", async () => {
    await avisarLeadDoCrm(database([speechOfIa(now())]), ENTRY);
    expect(filters).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["conversation_id", CONVERSATION],
        ["direction", "outbound"],
        ["sent_via", "ai"],
      ]),
    );
  });

  it("reading that fails does not warn (fail-closed) and says why", async () => {
    const r = await avisarLeadDoCrm(database({ erro: "PostgREST fora" }), ENTRY);
    expect(r).toEqual({ avisado: false, porque: "falas_da_ia_nao_lidas" });
    expect(send).not.toHaveBeenCalled();
  });
});
