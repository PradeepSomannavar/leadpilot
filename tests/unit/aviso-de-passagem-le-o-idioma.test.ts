import { beforeEach, describe, expect, it, vi } from "vitest";

const bodyOfEngine = vi.hoisted(() => ({ valor: null as string | null }));
const sendByCrm = vi.fn();

vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({
  runBeforeSend: vi.fn(async (args: { body: string }) => {
    bodyOfEngine.valor = args.body;
    return { status: "sent", outcome: { kind: "sent" }, trace: [] };
  }),
}));
vi.mock("@/lib/escalacao/disponibilidade", () => ({
  expectativaDeAtendimento: vi.fn(async () => ({ quem: null, frase: "" })),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => sendByCrm(...args),
}));
vi.mock("@/lib/escalacao/atendentes", () => ({
  carregarRosterDeAtendimento: vi.fn(async () => []),
  podeAssumirAgora: vi.fn(() => false),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { notifyLeadOfEscalation } from "@/lib/agent-engine/agent/aviso-de-escalacao";
import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";
import { motivoDoAviso, textoDoAviso } from "@/lib/escalacao/aviso-ao-lead";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };


function poolWithIdioma(locale: string | null | Error) {
  return {
    query: vi.fn(async (sql: string) => {
      if (/from organizations/.test(sql)) {
        if (locale instanceof Error) throw locale;
        return { rows: [{ locale }] };
      }
      return { rows: [] };
    }),
  };
}

function warnsByEngine(pool: ReturnType<typeof poolWithIdioma>) {
  return notifyLeadOfEscalation(
    pool as never,
    { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION, channelSessionId: "sessao", jobId: "job" },
    {
      motivo: "pediu_humano",
      channel: {} as never,
      optedOutThisTurn: false,
      now: new Date("2026-09-26T15:00:00Z"),
      log: log as never,
    },
  );
}

function adminWithIdioma(locale: string | null | Error) {
  return {
    from: (table: string) => {
      if (table === "messages") {
        const speeches = { data: [{ metadata: null, created_at: new Date().toISOString() }], error: null };
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: async () => speeches,
        };
        return chain;
      }
      if (table !== "organizations") throw new Error(`tabela inesperada: ${table}`);
      if (locale instanceof Error) throw locale;
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { locale }, error: null }),
      };
      return chain;
    },
  };
}

function warnsByCrm(admin: ReturnType<typeof adminWithIdioma>) {
  return avisarLeadDoCrm(admin as never, {
    organizationId: ORG,
    conversationId: CONVERSATION,
    contactId: LEAD,
    reason: "requested_human",
  });
}

function bodySentByCrm(): string {
  const call = sendByCrm.mock.calls.at(-1);
  return (call?.[2] as { body: string }).body;
}

beforeEach(() => {
  bodyOfEngine.valor = null;
  sendByCrm.mockReset();
  sendByCrm.mockResolvedValue({ status: "sent", error_code: null });
});

describe("conversation engine (`notifyLeadOfEscalation`)", () => {
  it("organization in Spanish: the customer receives the phrase in Spanish", async () => {
    const outcome = await warnsByEngine(poolWithIdioma("es"));
    expect(outcome).toEqual({ avisado: true });
    expect(bodyOfEngine.valor).toBe(textoDoAviso("pediu_humano", null, LEAD, "es"));
    expect(bodyOfEngine.valor).not.toBe(textoDoAviso("pediu_humano", null, LEAD));
  });

  it("organization in Portuguese: the usual phrase", async () => {
    await warnsByEngine(poolWithIdioma("pt-BR"));
    expect(bodyOfEngine.valor).toBe(textoDoAviso("pediu_humano", null, LEAD));
  });

  it("reading the language that fails does not cancel the warning: it comes out in Portuguese", async () => {
    const outcome = await warnsByEngine(poolWithIdioma(new Error("conexão caiu")));
    expect(outcome).toEqual({ avisado: true });
    expect(bodyOfEngine.valor).toBe(textoDoAviso("pediu_humano", null, LEAD));
  });
});

describe("CRM side (`avisarLeadDoCrm`)", () => {


  const WITHOUT_TEAM = { total: 0, disponiveis: 0 };

  it("organization in Spanish: the customer receives the phrase in Spanish", async () => {
    const outcome = await warnsByCrm(adminWithIdioma("es"));
    expect(outcome).toEqual({ avisado: true });
    expect(bodySentByCrm()).toBe(
      textoDoAviso(motivoDoAviso("requested_human"), WITHOUT_TEAM, LEAD, "es"),
    );
  });

  it("reading the language that fails does not cancel the warning: it comes out in Portuguese", async () => {
    const outcome = await warnsByCrm(adminWithIdioma(new Error("PostgREST fora")));
    expect(outcome).toEqual({ avisado: true });
    expect(sendByCrm).toHaveBeenCalledTimes(1);
    expect(bodySentByCrm()).toBe(textoDoAviso(motivoDoAviso("requested_human"), WITHOUT_TEAM, LEAD));
  });
});
