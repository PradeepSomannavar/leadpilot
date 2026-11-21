import { describe, it, expect, vi } from "vitest";

import { knobsDoCanal, adiarAteAJanelaAbrir } from "@/lib/automation/janela-do-canal";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";

/** Duplo do client: devolve `linha` (ou `erro`) para o `.maybeSingle()` da consulta. */
function admin(resposta: { data: unknown; error: { message: string } | null }) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => resposta,
  };
  return { from: () => chain } as never;
}

const SEM_LINHA = admin({ data: null, error: null });
const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";

describe("a régua é o fuso do TENANT, não o relógio de quem roda", () => {
  const INSTANTE = new Date("2026-07-17T09:00:00Z");

  it("06h em São Paulo → fechada (adia)", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: null,
              window_end_hour: null, allow_sunday: null,
              timezone: "America/Sao_Paulo", warmup_daily_caps: null },
      error: null,
    });
    expect(await adiarAteAJanelaAbrir(knobs, ORG, CANAL, INSTANTE)).not.toBeNull();
  });

  it("18h em Tóquio → aberta (envia), no MESMO instante", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: null,
              window_end_hour: null, allow_sunday: null,
              timezone: "Asia/Tokyo", warmup_daily_caps: null },
      error: null,
    });
    expect(await adiarAteAJanelaAbrir(knobs, ORG, CANAL, INSTANTE)).toBeNull();
  });
});

describe("as duas horas que a régua antiga errava, em Brasília", () => {
  it("19h30 de Brasília envia — antes ficava represado até as 4h", async () => {
    expect(await adiarAteAJanelaAbrir(SEM_LINHA, ORG, CANAL, new Date("2026-07-17T22:30:00Z")))
      .toBeNull();
  });

  // 08:00Z = 05:00 em São Paulo. A régua antiga via "8h", achava que estava
  // dentro de 7h–22h e MANDAVA — mensagem no celular do cliente às 5h da manhã.
  it("05h de Brasília adia — antes mandava mensagem de madrugada", async () => {
    const quando = await adiarAteAJanelaAbrir(SEM_LINHA, ORG, CANAL, new Date("2026-07-17T08:00:00Z"));
    expect(quando).not.toBeNull();

    const abertura = Date.parse("2026-07-17T10:00:00.000Z");
    const t = Date.parse(quando as string);
    expect(t).toBeGreaterThanOrEqual(abertura);
    expect(t).toBeLessThanOrEqual(abertura + PACING_DEFAULTS.jitterMaxMs);
  });
});

describe("o que o operador configurou em Conexões é o que vale", () => {
  it("janela apertada para 9h–18h fecha as 8h de Brasília", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: 9,
              window_end_hour: 18, allow_sunday: null,
              timezone: "America/Sao_Paulo", warmup_daily_caps: null },
      error: null,
    });
    // 11:00Z = 08:00 em São Paulo: dentro do padrão 7h–22h, fora do 9h–18h dele.
    expect(await adiarAteAJanelaAbrir(knobs, ORG, CANAL, new Date("2026-07-17T11:00:00Z")))
      .not.toBeNull();
  });

  it("domingo desligado adia o que cairia no domingo", async () => {
    const knobs = admin({
      data: { throttle_ms: null, jitter_max_ms: null, window_start_hour: null,
              window_end_hour: null, allow_sunday: false,
              timezone: "America/Sao_Paulo", warmup_daily_caps: null },
      error: null,
    });
    // 2026-07-19 é domingo. 15:00Z = 12:00 em São Paulo, em plena janela.
    expect(await adiarAteAJanelaAbrir(knobs, ORG, CANAL, new Date("2026-07-19T15:00:00Z")))
      .not.toBeNull();
  });
});

describe("quem nunca abriu a tela de Conexões", () => {
  it("sem linha em channel_knobs recebe os defaults do pacing", async () => {
    expect(await knobsDoCanal(SEM_LINHA, ORG, CANAL)).toEqual(PACING_DEFAULTS);
  });

  it("erro de leitura falha ABERTO — segue com os defaults, e não cala", async () => {
    const aviso = vi.spyOn(await import("@/lib/logger").then((m) => m.logger), "warn")
      .mockImplementation(() => {});
    const quebrado = admin({ data: null, error: { message: "connection reset" } });

    expect(await knobsDoCanal(quebrado, ORG, CANAL)).toEqual(PACING_DEFAULTS);
    // Falhar aberto na AÇÃO (a mensagem sai) mas nunca em silêncio: se a
    // leitura dos knobs parar de funcionar, o log é a única coisa que denuncia.
    expect(aviso).toHaveBeenCalledOnce();
    aviso.mockRestore();
  });
});
