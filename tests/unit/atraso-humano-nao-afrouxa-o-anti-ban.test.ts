import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { sendInBubbles } from "@/lib/agent-engine/agent/split-message";

describe("o atraso humano NÃO substitui o throttle anti-ban entre bolhas", () => {
  it("com o atraso ligado, toda pausa entre bolhas continua sendo paga", async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    // `antesDaPrimeira` presente = o recurso LIGADO, que é o estado de produção.
    const antesDaPrimeira = vi.fn(async () => undefined);
    const texto = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";

    await sendInBubbles(texto, {
      enabled: true,
      maxChars: 20,
      send,
      sleep,
      jitter: () => 1500,
      antesDaPrimeira,
    });

    const bolhas = send.mock.calls.length;
    expect(bolhas).toBeGreaterThanOrEqual(3);

    expect(sleep.mock.calls).toEqual(Array.from({ length: bolhas - 1 }, () => [1500]));

    // E o atraso humano não roubou uma das pausas: ele é do TURNO, uma vez só.
    expect(antesDaPrimeira).toHaveBeenCalledTimes(1);
  });

  it("o atraso humano não usa o `sleep` do jitter — as duas esperas têm donos diferentes", async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));

    await sendInBubbles("uma bolha só", {
      enabled: false,
      maxChars: 600,
      send,
      sleep,
      jitter: () => 1500,
      antesDaPrimeira: async () => undefined,
    });

    expect(send).toHaveBeenCalledTimes(1);
    // Uma bolha ⇒ zero pausa de jitter, mesmo com o atraso humano ligado.
    expect(sleep).not.toHaveBeenCalled();
  });

  it("sem o atraso ligado, o jitter é exatamente o de antes — nenhum chamador regride", async () => {
    const sleep = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ kind: "sent", messageId: "m" }));
    const texto = "Bolha um aqui.\n\nBolha dois aqui.\n\nBolha três aqui.";

    await sendInBubbles(texto, { enabled: true, maxChars: 20, send, sleep, jitter: () => 1500 });

    const bolhas = send.mock.calls.length;
    expect(sleep.mock.calls).toEqual(Array.from({ length: bolhas - 1 }, () => [1500]));
  });
});

const FONTE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("fiação — o \"digitando…\" cobre o turno inteiro até a 1ª bolha", () => {
  it("acende no INÍCIO do trabalho (antes dos auxiliares e do modelo), só em turno que fala com o lead", () => {
    const modelo = FONTE_INBOUND.indexOf("    const turn = await runModelCall(");
    const auxiliares = FONTE_INBOUND.indexOf("await Promise.all([", FONTE_INBOUND.indexOf("    let jailbreakLevel: JailbreakLevel = 'none';"));
    const inicio = FONTE_INBOUND.indexOf("  let mcpCleanup: (() => Promise<void>) | null = null;\n  try {");
    expect(modelo).toBeGreaterThan(-1);
    expect(auxiliares).toBeGreaterThan(-1);
    expect(inicio).toBeGreaterThan(-1);
    const acende = FONTE_INBOUND.indexOf("pararDigitando = manterDigitando(", inicio);
    expect(acende).toBeGreaterThan(inicio);
    expect(acende).toBeLessThan(auxiliares);
    expect(acende).toBeLessThan(modelo);
    expect(FONTE_INBOUND.slice(inicio, acende)).toMatch(
      /if \(channel\?\.signalTyping && turnoVaiFalarComOLead\(liveJob\(\)\)\) \{\s*$/,
    );
  });

  it("para de renovar antes de toda bolha sair e no `finally` do turno", () => {
    // Renovar depois da mensagem leria como uma segunda resposta a caminho.
    const envios = FONTE_INBOUND.match(/send: \(finalBody: string\) => \{\n\s*pararDigitando\(\);/g) ?? [];
    const todos = FONTE_INBOUND.match(/send: \(finalBody: string\) => \{/g) ?? [];
    expect(todos.length).toBeGreaterThan(0);
    expect(envios.length).toBe(todos.length);
    expect(FONTE_INBOUND).toMatch(/\} finally \{\n\s*\/\/[^\n]*\n\s*pararDigitando\(\);\n\s*await mcpCleanup\?\.\(\);/);
  });

  it("a passagem para a equipe para de renovar ANTES do aviso de escalação sair", () => {
    const tool = FONTE_INBOUND.indexOf("    request_human_handoff: tool({");
    expect(tool).toBeGreaterThan(-1);
    const aviso = FONTE_INBOUND.indexOf("avisarLeadDaEscalacao(", tool);
    expect(aviso).toBeGreaterThan(tool);
    expect(FONTE_INBOUND.slice(tool, aviso)).toMatch(/^\s*pararDigitando\(\);$/m);
  });
});

describe("fiação — a espera humana é paga UMA vez por turno", () => {
  it("`esperaForaDoLock` abre com a guarda do flag e a arma antes de esperar", () => {
    const i = FONTE_INBOUND.indexOf("esperaForaDoLock: async (): Promise<void> => {");
    expect(i).toBeGreaterThan(-1);
    const janela = FONTE_INBOUND.slice(i, i + 400);
    // Ordem importa: guardar DEPOIS de esperar não impediria a segunda espera.
    expect(janela).toMatch(/if \(jaEsperouComoHumano\) return;\s*\n\s*jaEsperouComoHumano = true;/);
  });

  it("o flag é do TURNO — declarado no closure do turno, nunca em módulo", () => {
    // Em escopo de módulo ele vazaria entre turnos e entre tenants: o 2º cliente
    // do processo deixaria de receber a pausa.
    expect(FONTE_INBOUND).toMatch(/^ {2}let jaEsperouComoHumano = false;$/m);
  });

  it("o call site mantém o jitter anti-ban entre bolhas, sem a pausa humana dentro do lock", () => {
    const doSendMessage = FONTE_INBOUND.indexOf("send_message: tool({");
    expect(doSendMessage).toBeGreaterThan(-1);
    const i = FONTE_INBOUND.indexOf("send: (finalBody: string) =>", doSendMessage);
    expect(i).toBeGreaterThan(-1);
    const janela = FONTE_INBOUND.slice(i, i + 3600);
    expect(janela).not.toContain(": tool({");
    expect(janela).toMatch(/const jitter = \(\) =>/);
    expect(janela).toMatch(/pacingDoTurno\?\.knobs\.throttleMs \?\? 1200/);
    expect(janela).toMatch(/Math\.floor\(Math\.random\(\) \* \(pacingDoTurno\?\.knobs\.jitterMaxMs \?\? 800\)\)/);
    expect(janela).toContain("sendInBubbles(texto, {");
    expect(janela).not.toContain("antesDaPrimeira:");
    expect(janela).not.toContain("esperarComoHumano(");
  });
});
