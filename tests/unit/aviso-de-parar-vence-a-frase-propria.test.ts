import { beforeEach, describe, expect, it, vi } from "vitest";

const runBeforeSend = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());

vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend }));
vi.mock("@/lib/escalacao/disponibilidade", () => ({
  expectativaDeAtendimento: vi.fn(async () => ({ quem: null, frase: "" })),
}));
vi.mock("@/lib/agent-engine/guardrails/lgpd/legal-basis", () => ({
  deriveLgpdFromContact: vi.fn(() => ({})),
}));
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

import { notifyLeadOfEscalation } from "@/lib/agent-engine/agent/aviso-de-escalacao";
import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";

const PHRASE = "Já chamei o time, pode ficar tranquilo!";
const FECHO_OF_OPT_OUT = "I forwarded your request to a person from the team to confirm.";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const AGENT = "55555555-5555-4555-8555-555555555555";

beforeEach(() => {
  runBeforeSend.mockReset();
  runBeforeSend.mockResolvedValue({ status: "sent", outcome: { kind: "sent" }, trace: [] });
  send.mockReset();
  send.mockResolvedValue({ status: "sent", error_code: null });
});

describe("shift sender (`notifyLeadOfEscalation`)", () => {
  const pool = { query: async () => ({ rows: [{ locale: "pt-BR" }] }) } as never;
  const ids = {
    tenantId: ORG,
    leadId: CONTACT,
    conversationId: CONVERSATION,
    channelSessionId: "44444444-4444-4444-8444-444444444444",
    jobId: "job",
  };

  async function bodyLocal(reasonLocal: "suspeita_de_opt_out" | "pediu_humano"): Promise<string> {
    await notifyLeadOfEscalation(pool, ids, {
      motivo: reasonLocal,
      channel: {} as never,
      optedOutThisTurn: false,
      now: new Date("2026-11-10T13:00:00Z"),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      fraseConfigurada: PHRASE,
    });
    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    return (runBeforeSend.mock.calls[0]![0] as { body: string }).body;
  }

  it("opt-out with own phrase: the exit confirmation comes out, not the phrase", async () => {
    const body = await bodyLocal("suspeita_de_opt_out");
    expect(body).toContain(FECHO_OF_OPT_OUT);
    expect(body).not.toContain(PHRASE);
  });

  it("control: another reason with the same phrase — the phrase wins", async () => {
    expect(await bodyLocal("pediu_humano")).toBe(PHRASE);
  });
});

describe("emissor do CRM (`avisarLeadDoCrm`)", () => {

  function database() {
    return {
      from(table: string) {
        const chain: Record<string, unknown> = {};
        let direction = "";
        Object.assign(chain, {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            if (column === "direction") direction = String(value);
            return chain;
          },
          order: () => chain,
          limit: () =>
            Object.assign(
              Promise.resolve({
                data:
                  direction === "outbound"
                    ? [{ metadata: null, created_at: new Date().toISOString(), status: "sent" }]
                    : null,
                error: null,
              }),
              { maybeSingle: async () => ({ data: null, error: null }) },
            ),
          maybeSingle: async () => {
            if (table === "organizations") return { data: { locale: "pt-BR" }, error: null };
            if (table === "conversations") return { data: { active_ai_agent_id: AGENT }, error: null };
            if (table === "ai_agents") return { data: { config: { aviso_de_handoff: PHRASE } }, error: null };
            throw new Error(`tabela inesperada: ${table}`);
          },
        });
        return chain;
      },
    } as never;
  }

  async function bodyLocal(reason: string): Promise<string> {
    await avisarLeadDoCrm(database(), {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
      reason,
    });
    expect(send).toHaveBeenCalledTimes(1);
    return (send.mock.calls[0] as unknown as [unknown, unknown, { body: string }])[2].body;
  }

  it("opt-out with own phrase in the agent: the exit confirmation comes out, not the phrase", async () => {
    const body = await bodyLocal("suspected_optout");
    expect(body).toContain(FECHO_OF_OPT_OUT);
    expect(body).not.toContain(PHRASE);
  });

  it("control: whoever requested a person reads the agent's sentence", async () => {
    expect(await bodyLocal("requested_human")).toBe(PHRASE);
  });
});
