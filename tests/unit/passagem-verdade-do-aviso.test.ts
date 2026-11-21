import { describe, expect, it, vi } from "vitest";

const enviar = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => enviar(...args),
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
const CONTATO = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";

function bancoComFalaDaIa() {
  const cadeia: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order"]) cadeia[m] = () => cadeia;
  cadeia.limit = () =>
    Promise.resolve({ data: [{ metadata: null, created_at: new Date().toISOString() }], error: null });
  return { from: () => cadeia } as never;
}

function avisa() {
  return avisarLeadDoCrm(bancoComFalaDaIa(), {
    organizationId: ORG,
    conversationId: CONVERSA,
    contactId: CONTATO,
    reason: "low_sentiment",
  });
}

describe("o desfecho do aviso sai do STATUS da mensagem, não da ausência de exceção", () => {
  it("`sent` é a única coisa que autoriza dizer que o cliente foi avisado", async () => {
    enviar.mockResolvedValueOnce({ status: "sent", error_code: null });
    expect(await avisa()).toEqual({ avisado: true });
  });

  it("`queued` NÃO é avisado — o canal está fora do ar e ele pode nunca receber", async () => {
    enviar.mockResolvedValueOnce({ status: "queued", error_code: null });
    expect(await avisa()).toEqual({
      avisado: false,
      porque: "na_fila_canal_fora",
      motivoCodigo: "na_fila_canal_fora",
    });
  });

  it("`failed` SEM lançar não pode virar `avisado: true` — era o defeito inteiro", async () => {
    // `sendMessageHandler` devolve normalmente e grava a falha na linha. Quem
    // lesse só a ausência de exceção concluiria entrega.
    enviar.mockResolvedValueOnce({ status: "failed", error_code: "waha_send_failed" });
    const desfecho = await avisa();
    expect(desfecho.avisado).toBe(false);
    expect(desfecho).toMatchObject({ motivoCodigo: "falhou_no_envio" });
  });

  it("o `error_code` vira o motivo FECHADO que a tela sabe traduzir", async () => {
    for (const [codigo, esperado] of [
      ["pre_go_live", "pre_go_live"],
      ["pre_go_live_indisponivel", "pre_go_live"],
      ["channel_archived", "canal_arquivado"],
      ["missing_phone_number", "sem_telefone"],
    ] as const) {
      enviar.mockResolvedValueOnce({ status: "failed", error_code: codigo });
      expect(await avisa(), `error_code ${codigo}`).toMatchObject({
        avisado: false,
        motivoCodigo: esperado,
      });
    }
  });

  it("código desconhecido não inventa motivo — cai no genérico, nunca em `avisado`", async () => {
    enviar.mockResolvedValueOnce({ status: "failed", error_code: "codigo_que_ninguem_viu" });
    const desfecho = await avisa();
    expect(desfecho.avisado).toBe(false);
    expect(desfecho).toMatchObject({ motivoCodigo: "falhou_no_envio" });
  });

  it("exceção de verdade continua sendo tratada — e sem motivo inventado", async () => {
    enviar.mockRejectedValueOnce(new TypeError("canal fora"));
    const desfecho = await avisa();
    expect(desfecho.avisado).toBe(false);
    expect(desfecho).not.toHaveProperty("motivoCodigo");
  });
});

describe("o motor de conversa traduz o MESMO desfecho", () => {
  async function desfechoDaCadeia(chain: unknown) {
    vi.resetModules();
    vi.doMock("@/lib/agent-engine/guardrails/before-send", () => ({
      runBeforeSend: vi.fn(async () => chain),
    }));
    vi.doMock("@/lib/escalacao/disponibilidade", () => ({
      expectativaDeAtendimento: vi.fn(async () => ({ quem: null, frase: "" })),
    }));
    const { avisarLeadDaEscalacao } = await import(
      "@/lib/agent-engine/agent/aviso-de-escalacao"
    );
    return avisarLeadDaEscalacao({} as never, {
      tenantId: ORG,
      leadId: CONTATO,
      conversationId: CONVERSA,
      channelSessionId: CONVERSA,
      jobId: "job-1",
    }, {
      motivo: "pediu_humano",
      channel: { send: vi.fn() } as never,
      optedOutThisTurn: false,
      now: new Date("2026-09-18T12:00:00Z"),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    });
  }

  it("`queued` do canal NÃO é entrega — era o irmão do mesmo defeito", async () => {
    const d = await desfechoDaCadeia({
      status: "ok",
      outcome: { kind: "queued", idempotencyKey: "k", messageId: null },
    });
    expect(d.avisado).toBe(false);
    expect(d).toMatchObject({ motivoCodigo: "na_fila_canal_fora" });
  });

  it("`sent` continua sendo entrega", async () => {
    const d = await desfechoDaCadeia({
      status: "ok",
      outcome: { kind: "sent", idempotencyKey: "k", messageId: "m" },
    });
    expect(d).toEqual({ avisado: true });
  });

  it("janela fechada vira o motivo fechado que a tela traduz", async () => {
    const d = await desfechoDaCadeia({ status: "vetoed", code: "messaging_window_closed" });
    expect(d).toMatchObject({ avisado: false, motivoCodigo: "fora_da_janela" });
  });

  it("veto sem par no vocabulário NÃO inventa motivo", async () => {
    // `lgpd_anonymized` não tem código próprio. Dizer a quem atende uma razão
    // que ninguém mediu é pior que dizer "motivo desconhecido".
    const d = await desfechoDaCadeia({ status: "vetoed", code: "lgpd_anonymized" });
    expect(d.avisado).toBe(false);
    expect(d).not.toHaveProperty("motivoCodigo");
  });
});
