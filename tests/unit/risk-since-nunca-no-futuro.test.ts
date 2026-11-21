import { describe, expect, it } from "vitest";

import { classifyRisk } from "@/lib/leads/risk-radar";
import { sinceDoBucket } from "@/lib/leads/risk-since";

const JANELA = { coldHours: 72, criticalHours: 168 };
const AGORA = new Date("2026-09-12T22:00:00Z");
const TOCADO_HA_UMA_HORA = new Date("2026-09-12T21:00:00Z");

describe("since nunca nasce no futuro", () => {
  it("⛔ adiamento na agenda, negócio ATIVO", () => {
    const r = classifyRisk({
      lastActivityAt: TOCADO_HA_UMA_HORA,
      now: AGORA,
      inFlight: false,
      window: JANELA,
      agenda: { adiar: true },
    } as never);
    expect(r.bucket).toBe("em_voo");
    expect(
      sinceDoBucket(r.bucket, TOCADO_HA_UMA_HORA, JANELA, AGORA).getTime(),
    ).toBeLessThanOrEqual(AGORA.getTime());
  });

  it("⛔ presença vencida, negócio ATIVO", () => {
    const r = classifyRisk({
      lastActivityAt: TOCADO_HA_UMA_HORA,
      now: AGORA,
      inFlight: false,
      window: JANELA,
      agenda: { motivo: "presenca_vencida" },
    } as never);
    expect(r.bucket).toBe("critico");
    expect(
      sinceDoBucket(r.bucket, TOCADO_HA_UMA_HORA, JANELA, AGORA).getTime(),
    ).toBeLessThanOrEqual(AGORA.getTime());
  });

  it("⛔ CONTROLE: negócio realmente frio mantém o instante do CRUZAMENTO", () => {
    const frio = new Date("2026-09-01T22:00:00Z");
    const since = sinceDoBucket("critico", frio, JANELA, AGORA);
    expect(since.toISOString()).toBe("2026-09-08T22:00:00.000Z");
    expect(since.getTime()).toBeLessThan(AGORA.getTime());
  });

  it("CONTROLE: `em_dia` continua sendo a última interação", () => {
    expect(sinceDoBucket("em_dia", TOCADO_HA_UMA_HORA, JANELA, AGORA)).toEqual(
      TOCADO_HA_UMA_HORA,
    );
  });
});
