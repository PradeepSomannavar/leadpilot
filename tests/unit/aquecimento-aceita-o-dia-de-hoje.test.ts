import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  diaDeHojeLocal,
  diaDeclaradoJaComecou,
  pacingKnobsUpdateSchema,
} from "@/lib/ai/pacing-knobs";

const SESSAO = "44444444-4444-4444-8444-444444444444";
/** UTC−3: o fuso de quem opera este produto, e o `PACING_DEFAULTS.timezone`. */
const FUSO_DO_OPERADOR = "America/Sao_Paulo";

const TZ_ORIGINAL = process.env.TZ;

beforeEach(() => {
  // O `max` do campo é lido no fuso do NAVEGADOR. Sem forçar o fuso, um runner
  // em UTC não distinguiria o conserto do defeito — os dois dias coincidem.
  process.env.TZ = FUSO_DO_OPERADOR;
});

afterEach(() => {
  vi.useRealTimers();
  if (TZ_ORIGINAL === undefined) delete process.env.TZ;
  else process.env.TZ = TZ_ORIGINAL;
});

/** Congela o relógio num instante UTC. */
function relogioEm(iso: string): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

/** O dia que o `<input type="date">` mostra a quem está neste fuso. */
function diaNaTela(agora: Date, fuso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

/** A expressão EXATA de `AntiBanSheet.handleSave`: o dia encaixado às 12h UTC. */
function salvar(dia: string) {
  return pacingKnobsUpdateSchema.safeParse({
    channel_session_id: SESSAO,
    number_activated_at: new Date(`${dia}T12:00:00.000Z`).toISOString(),
  });
}

describe("a fronteira que recusava o dia de hoje", () => {
  it("00:30 UTC — o dia de hoje é aceito (era a primeira hora da recusa)", () => {
    relogioEm("2026-09-04T00:30:00.000Z");
    // Às 00:30 UTC o dia UTC já virou; o dia de quem está em UTC−3 ainda é o 3.
    expect(diaNaTela(new Date(), FUSO_DO_OPERADOR)).toBe("2026-09-03");
    expect(salvar("2026-09-03").success).toBe(true);
    // E o dia UTC — que é o que o `max` antigo oferecia nesta hora — também: era
    // ele que caía com "a data não pode estar no futuro" até as 12:00 UTC.
    expect(salvar("2026-09-04").success).toBe(true);
  });

  it("23:30 UTC — o dia de hoje continua aceito (a ponta oposta do dia)", () => {
    relogioEm("2026-09-03T23:30:00.000Z");
    expect(diaNaTela(new Date(), FUSO_DO_OPERADOR)).toBe("2026-09-03");
    expect(salvar("2026-09-03").success).toBe(true);
  });

  it("03:30 UTC — 00:30 no relógio de quem opera, a hora em que a recusa começava", () => {
    relogioEm("2026-09-03T03:30:00.000Z");
    expect(diaNaTela(new Date(), FUSO_DO_OPERADOR)).toBe("2026-09-03");
    expect(salvar("2026-09-03").success).toBe(true);
  });

  it("nenhuma das 48 meias-horas do dia recusa o dia que a tela mostra", () => {
    const recusadas: string[] = [];
    for (let h = 0; h < 24; h++) {
      for (const m of [0, 30]) {
        const hh = String(h).padStart(2, "0");
        const mm = String(m).padStart(2, "0");
        relogioEm(`2026-09-03T${hh}:${mm}:00.000Z`);
        const dia = diaNaTela(new Date(), FUSO_DO_OPERADOR);
        if (!salvar(dia).success) recusadas.push(`${hh}:${mm} UTC (dia ${dia})`);
        vi.useRealTimers();
      }
    }
    expect(recusadas).toEqual([]);
  });
});

describe("o par — sem ele, 'aceite tudo' satisfaria o arquivo acima", () => {
  it("o dia seguinte, quando não começou em canto nenhum, segue recusado", () => {
    relogioEm("2026-09-04T00:30:00.000Z");
    // 00:30 UTC + 14h (UTC+14, o fuso mais adiantado) ainda é dia 4 em todo
    // lugar: ninguém no planeta está no dia 5.
    expect(salvar("2026-09-05").success).toBe(false);
  });

  it("um dia depois de amanhã segue recusado em qualquer hora do dia", () => {
    for (const hora of ["00:30", "12:30", "23:30"]) {
      relogioEm(`2026-09-03T${hora}:00.000Z`);
      expect(salvar("2026-09-05").success).toBe(false);
      vi.useRealTimers();
    }
  });

  it("o absurdo continua recusado — é para isso que a guarda existe", () => {
    relogioEm("2026-09-03T23:30:00.000Z");
    expect(salvar("2030-01-01").success).toBe(false);
  });

  it("o passado segue aceito — declarar número antigo é o propósito do campo", () => {
    relogioEm("2026-09-03T00:30:00.000Z");
    expect(salvar("2026-09-02").success).toBe(true); // ontem
    expect(salvar("2025-09-03").success).toBe(true); // um ano atrás
  });

  it("a regra, com o relógio injetado: a fronteira é o dia UTC de agora + 14h", () => {
    const agora = new Date("2026-09-04T00:30:00.000Z");
    expect(diaDeclaradoJaComecou("2026-09-04T12:00:00.000Z", agora)).toBe(true);
    expect(diaDeclaradoJaComecou("2026-09-05T12:00:00.000Z", agora)).toBe(false);
  });
});

describe("o limite do campo não pode oferecer o que o servidor recusa", () => {
  it("o `max` é o dia LOCAL — às 22h em São Paulo ele parava de oferecer amanhã", () => {
    relogioEm("2026-09-04T01:00:00.000Z"); // 22:00 BRT do dia 3
    expect(diaDeHojeLocal()).toBe("2026-09-03");
    // O dia UTC nesta hora é o 4: era ele que o `max` oferecia, e ele é AMANHÃ
    // para quem está olhando a tela.
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-09-04");
  });

  it("a tela não volta a calcular o `max` em UTC", () => {
    const sheet = readFileSync(
      join(process.cwd(), "components/connections/AntiBanSheet.tsx"),
      "utf8",
    );
    const maxDoCampo = /max=\{([^}]*)\}/.exec(sheet)?.[1] ?? "";
    expect(maxDoCampo, "AntiBanSheet perdeu o `max` do campo de data").not.toBe("");
    expect(
      maxDoCampo.includes("diaDeHojeLocal"),
      `o \`max\` do campo voltou a ser calculado fora do fuso local: ${maxDoCampo}`,
    ).toBe(true);
  });

  it("o dia que o `max` oferece é aceito pelo schema em toda hora do dia", () => {
    const recusadas: string[] = [];
    for (let h = 0; h < 24; h++) {
      const hh = String(h).padStart(2, "0");
      relogioEm(`2026-09-03T${hh}:15:00.000Z`);
      const oferecido = diaDeHojeLocal();
      if (!salvar(oferecido).success) recusadas.push(`${hh}:15 UTC (max ${oferecido})`);
      vi.useRealTimers();
    }
    expect(recusadas).toEqual([]);
  });
});
