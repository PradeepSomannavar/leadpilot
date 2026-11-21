import { beforeEach, describe, expect, it, vi } from "vitest";

const carregarConfig = vi.hoisted(() => vi.fn());
const rodarPrevia = vi.hoisted(() => vi.fn());

vi.mock("./agent-config", () => ({ loadAgentVersionConfig: carregarConfig }));
// `preview.ts` importa estas duas do mesmo módulo; o dublê precisa oferecê-las
// para o grafo carregar. O alvo do teste é o contexto montado, não a agenda.
vi.mock("./inbound-turn", () => ({
  runAgentPreview: rodarPrevia,
  ferramentasDeAgendaDoAgente: () => [],
  temFerramentaDeAgenda: () => false,
}));

import { testAgentVersion } from "./sandbox";

const POOL = {} as never;
const DEPS = { clock: () => new Date("2026-11-11T12:00:00.000Z") } as never;

type Mensagem = { direction: "inbound" | "outbound"; body: string };
type History = Array<{ direction: "inbound" | "outbound"; body: string }>;

function agente(extra: Record<string, unknown> = {}) {
  return { historyMessageWindow: 20, historyTokenWindow: 8000, ...extra } as never;
}

/** Roda a prévia e devolve as mensagens que chegaram ao motor. */
async function contextoDoTurno(history: History | undefined, config = agente()): Promise<Mensagem[]> {
  carregarConfig.mockResolvedValue(config);
  await testAgentVersion(POOL, DEPS, {
    organizationId: "org-1",
    agentId: "agente-1",
    versionId: "versao-1",
    runId: "run-1",
    sampleMessage: "e o prazo de entrega?",
    history,
    channelId: null,
  });
  const chamada = rodarPrevia.mock.calls.at(-1);
  return chamada?.[2].context.context.messages as Mensagem[];
}

describe("testAgentVersion — a conversa do teste chega ao motor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("leva os turnos anteriores na ordem e a mensagem nova por último", async () => {
    const mensagens = await contextoDoTurno([
      { direction: "inbound", body: "quanto custa o clareamento?" },
      { direction: "outbound", body: "O clareamento custa R$ 600." },
      { direction: "inbound", body: "e quantas sessões são?" },
      { direction: "outbound", body: "São três sessões." },
    ]);

    expect(mensagens.map((m) => [m.direction, m.body])).toEqual([
      ["inbound", "quanto custa o clareamento?"],
      ["outbound", "O clareamento custa R$ 600."],
      ["inbound", "e quantas sessões são?"],
      ["outbound", "São três sessões."],
      ["inbound", "e o prazo de entrega?"],
    ]);
  });

  it("a janela de mensagens da versão corta os turnos mais antigos, nunca o novo", async () => {
    const mensagens = await contextoDoTurno(
      [
        { direction: "inbound", body: "um" },
        { direction: "outbound", body: "dois" },
        { direction: "inbound", body: "três" },
        { direction: "outbound", body: "quatro" },
      ],
      agente({ historyMessageWindow: 3 }),
    );

    expect(mensagens.map((m) => m.body)).toEqual(["três", "quatro", "e o prazo de entrega?"]);
    expect(mensagens.at(-1)?.direction).toBe("inbound");
  });

  it("o orçamento de tokens da versão corta o começo da conversa", async () => {
    const longa = "x".repeat(3000);
    const mensagens = await contextoDoTurno(
      [
        { direction: "inbound", body: longa },
        { direction: "outbound", body: "resposta curta" },
      ],
      agente({ historyTokenWindow: 50 }),
    );

    expect(mensagens).toHaveLength(1);
    expect(mensagens[0]?.body).toBe("e o prazo de entrega?");
  });

  it("sem histórico, o turno leva só a mensagem nova (retrocompatível)", async () => {
    const mensagens = await contextoDoTurno(undefined);

    expect(mensagens).toEqual([
      expect.objectContaining({ direction: "inbound", body: "e o prazo de entrega?" }),
    ]);
  });
});
