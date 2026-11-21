import { describe, it, expect } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { janelaDeEnvioAberta } from "@/lib/agent-engine/pacing/engine";
import { pacingKnobsUpdateSchema, windowIsValid } from "@/lib/ai/pacing-knobs";

/** As 24 horas cheias de um dia útil (segunda), no fuso do tenant do rig. */
function asVinteEQuatroHoras(): Date[] {
  // 2026-08-31 é uma segunda-feira: dia de semana evita que `allowSunday`
  // vire uma segunda variável no meio da medição.
  return Array.from({ length: 24 }, (_, h) => new Date(Date.UTC(2026, 7, 31, h, 30, 0)));
}

describe("a janela que o e2e fixa abre o dia inteiro", () => {
  it("o payload que a spec envia é aceito pelo schema da rota de pacing", () => {
    const payload = {
      channel_session_id: "11111111-1111-4111-8111-111111111111",
      window_start_hour: 0,
      window_end_hour: 24,
      allow_sunday: true,
    };

    expect(() => pacingKnobsUpdateSchema.parse(payload)).not.toThrow();
    // A rota valida a janela RESULTANTE além do schema — 0 < 24.
    expect(windowIsValid(0, 24)).toBe(true);
  });

  it("com 0h–24h, nenhuma hora do dia fica fora da janela", () => {
    const knobs = {
      ...PACING_DEFAULTS,
      windowStartHour: 0,
      windowEndHour: 24,
      allowSunday: true,
    };

    const fechadas = asVinteEQuatroHoras().filter((t) => !janelaDeEnvioAberta(t, knobs));

    expect(
      fechadas.map((t) => t.toISOString()),
      "com a janela fixada em 0–24 nenhuma hora pode estar fechada — é isto que tira o relógio do teste",
    ).toEqual([]);
  });

  it("CONTROLE: com os defaults (7h–22h) a janela fecha em parte do dia", () => {
    const fechadas = asVinteEQuatroHoras().filter(
      (t) => !janelaDeEnvioAberta(t, { ...PACING_DEFAULTS, allowSunday: true }),
    );

    expect(
      fechadas.length,
      "os defaults têm que fechar em alguma hora do dia, senão a sonda está cega",
    ).toBeGreaterThan(0);
  });
});
