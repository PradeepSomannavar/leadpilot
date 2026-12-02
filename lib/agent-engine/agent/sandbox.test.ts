import { beforeEach, describe, expect, it, vi } from "vitest";

const loadConfig = vi.hoisted(() => vi.fn());
const runPreview = vi.hoisted(() => vi.fn());

vi.mock("./agent-config", () => ({ loadAgentVersionConfig: loadConfig }));


vi.mock("./inbound-turn", () => ({
  runAgentPreview: runPreview,
  ferramentasDeAgendaDoAgente: () => [],
  temFerramentaDeAgenda: () => false,
}));

import { testAgentVersion } from "./sandbox";

const POOL = {} as never;
const DEPS = { clock: () => new Date("2026-11-11T12:00:00.000Z") } as never;

type Mensagem = { direction: "inbound" | "outbound"; body: string };
type History = Array<{ direction: "inbound" | "outbound"; body: string }>;

function agent(extra: Record<string, unknown> = {}) {
  return { historyMessageWindow: 20, historyTokenWindow: 8000, ...extra } as never;
}


async function contextOfTurn(history: History | undefined, config = agent()): Promise<Mensagem[]> {
  loadConfig.mockResolvedValue(config);
  await testAgentVersion(POOL, DEPS, {
    organizationId: "org-1",
    agentId: "agente-1",
    versionId: "versao-1",
    runId: "run-1",
    sampleMessage: "e o prazo de entrega?",
    history,
    channelId: null,
  });
  const call = runPreview.mock.calls.at(-1);
  return call?.[2].context.context.messages as Mensagem[];
}

describe("testAgentVersion — test conversation reaches the engine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("includes previous turns in order and the new message last", async () => {
    const messagesLocal = await contextOfTurn([
      { direction: "inbound", body: "quanto custa o clareamento?" },
      { direction: "outbound", body: "O clareamento custa R$ 600." },
      { direction: "inbound", body: "e quantas sessões são?" },
      { direction: "outbound", body: "São três sessões." },
    ]);

    expect(messagesLocal.map((m) => [m.direction, m.body])).toEqual([
      ["inbound", "quanto custa o clareamento?"],
      ["outbound", "O clareamento custa R$ 600."],
      ["inbound", "e quantas sessões são?"],
      ["outbound", "São três sessões."],
      ["inbound", "e o prazo de entrega?"],
    ]);
  });

  it("version message window cuts oldest turns, never the new one", async () => {
    const messagesLocal2 = await contextOfTurn(
      [
        { direction: "inbound", body: "um" },
        { direction: "outbound", body: "dois" },
        { direction: "inbound", body: "três" },
        { direction: "outbound", body: "quatro" },
      ],
      agent({ historyMessageWindow: 3 }),
    );

    expect(messagesLocal2.map((m) => m.body)).toEqual(["três", "quatro", "e o prazo de entrega?"]);
    expect(messagesLocal2.at(-1)?.direction).toBe("inbound");
  });

  it("version token budget cuts the conversation's beginning", async () => {
    const long = "x".repeat(3000);
    const messagesLocal3 = await contextOfTurn(
      [
        { direction: "inbound", body: long },
        { direction: "outbound", body: "resposta curta" },
      ],
      agent({ historyTokenWindow: 50 }),
    );

    expect(messagesLocal3).toHaveLength(1);
    expect(messagesLocal3[0]?.body).toBe("e o prazo de entrega?");
  });

  it("without history, turn includes only the new message for backward compatibility", async () => {
    const messagesLocal4 = await contextOfTurn(undefined);

    expect(messagesLocal4).toEqual([
      expect.objectContaining({ direction: "inbound", body: "e o prazo de entrega?" }),
    ]);
  });
});
