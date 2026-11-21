
import { describe, expect, it } from "vitest";

import { computeRiskLevel, computeSlaBucket } from "@/lib/lgpd/balde-de-sla";
import { contagemDoPrazo, distanciaDoPrazo } from "@/lib/lgpd/contagem-do-prazo";
import {
  computeDueAt,
  diaDoPrazo,
  diasAtePrazo,
  diasDeAtraso,
  fimDoPrazo,
  horasAteOFimDoPrazo,
  prazoEmBr,
} from "@/lib/lgpd/sla";

/** Os dois extremos do mapa, e o eixo em que o motor conta. */
const FUSOS = ["America/Sao_Paulo", "UTC", "Africa/Luanda"] as const;

const TZ_ORIGINAL = process.env.TZ;

function emFuso<T>(fuso: string, leitura: () => T): T {
  process.env.TZ = fuso;
  try {
    return leitura();
  } finally {
    if (TZ_ORIGINAL === undefined) delete process.env.TZ;
    else process.env.TZ = TZ_ORIGINAL;
  }
}

/** O dia de um instante no eixo de QUEM LÊ (`timeZone` explícito), não do processo. */
function diaNoFuso(instante: Date, fuso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instante);
}

const RECEBIDO = "2026-09-14T12:00:00.000Z"; // segunda 2026-09-14, meio-dia UTC

/** As três bordas do prazo, em instantes UTC para não depender de fuso nenhum. */
const BORDAS = {
  /** 21:30 de 04/10 em São Paulo — a véspera, o "Vencido" prematuro da issue. */
  vespera: new Date("2026-10-05T00:30:00.000Z"),
  /** 09:00 de 05/10 em São Paulo — o dia do prazo, meio da manhã. */
  diaDoPrazoAgora: new Date("2026-10-05T12:00:00.000Z"),
  /** 09:00 de 06/10 em São Paulo — o primeiro dia em que há atraso. */
  diaSeguinte: new Date("2026-10-06T12:00:00.000Z"),
};

type Leitura = {
  dueCalculado: string;
  dia: string;
  rotulo: string;
  atraso: number;
  falta: number;
  fim: string | null;
  horas: number | null;
  balde: string;
  selo: string;
  colunaAdmin: string;
  colunaOrg: { label: string; urgent: boolean };
};

function leituraEm(agora: Date): Leitura {
  const prazo = computeDueAt(new Date(RECEBIDO), 15);
  const iso = prazo.toISOString();
  return {
    dueCalculado: iso,
    dia: diaDoPrazo(prazo) ?? "",
    rotulo: prazoEmBr(prazo) ?? "",
    atraso: diasDeAtraso(prazo, agora),
    falta: diasAtePrazo(prazo, agora),
    fim: fimDoPrazo(prazo)?.toISOString() ?? null,
    horas: horasAteOFimDoPrazo(prazo, agora),
    balde: computeSlaBucket(iso, RECEBIDO, agora),
    selo: computeRiskLevel(iso, RECEBIDO, agora),
    colunaAdmin: contagemDoPrazo(iso, "processing", (texto) => texto, agora),
    colunaOrg: distanciaDoPrazo(iso, (texto) => texto, agora),
  };
}

function asTresBordas(): {
  vespera: Leitura;
  diaDoPrazoAgora: Leitura;
  diaSeguinte: Leitura;
} {
  return {
    vespera: leituraEm(BORDAS.vespera),
    diaDoPrazoAgora: leituraEm(BORDAS.diaDoPrazoAgora),
    diaSeguinte: leituraEm(BORDAS.diaSeguinte),
  };
}

describe("a leitura do prazo não muda com o fuso do processo", () => {
  it("o canário: o processo realmente está no fuso pedido, senão nada aqui prova nada", () => {
    const meiaNoiteUtc = new Date("2026-10-05T00:00:00.000Z");
    expect(emFuso("America/Sao_Paulo", () => meiaNoiteUtc.getHours())).toBe(21);
    expect(emFuso("UTC", () => meiaNoiteUtc.getHours())).toBe(0);
    expect(emFuso("Africa/Luanda", () => meiaNoiteUtc.getHours())).toBe(1);
  });

  it("as três bordas dão o MESMO valor a oeste, no UTC e a leste de UTC", () => {
    const porFuso = FUSOS.map((fuso) => emFuso(fuso, asTresBordas));
    expect(new Set(porFuso.map((lidas) => JSON.stringify(lidas))).size).toBe(1);
  });

  it("e os valores são os concretos esperados (igual entre si não basta: errar igual nos três passaria)", () => {
    const { vespera, diaDoPrazoAgora, diaSeguinte } = emFuso(
      "America/Sao_Paulo",
      asTresBordas,
    );

    // O escritor grava o mesmo dia em qualquer fuso.
    expect(vespera.dueCalculado).toBe("2026-10-05T00:00:00.000Z");
    expect(vespera.dia).toBe("2026-10-05");
    expect(vespera.rotulo).toBe("05/10/2026");
    expect(vespera.fim).toBe("2026-10-06T00:00:00.000Z");

    // Véspera às 21:30 de São Paulo: o prazo é amanhã, e nada diz "vencido".
    expect(vespera.atraso).toBe(0);
    expect(vespera.falta).toBe(0);
    expect(vespera.horas).toBe(23.5);
    expect(vespera.balde).toBe("critical");
    expect(vespera.selo).toBe("at_risk");
    expect(vespera.colunaAdmin).toBe("23h remaining");
    expect(vespera.colunaOrg).toEqual({ label: "in 23h", urgent: true });

    // No dia do prazo, meio da manhã: continua sem atraso, e a contagem é do dia.
    expect(diaDoPrazoAgora.atraso).toBe(0);
    expect(diaDoPrazoAgora.falta).toBe(0);
    expect(diaDoPrazoAgora.horas).toBe(12);
    expect(diaDoPrazoAgora.balde).toBe("critical");
    expect(diaDoPrazoAgora.selo).toBe("at_risk");
    expect(diaDoPrazoAgora.colunaAdmin).toBe("12h remaining");
    expect(diaDoPrazoAgora.colunaOrg).toEqual({ label: "in 12h", urgent: true });

    // No dia seguinte: aí sim vencido, com um dia inteiro de atraso.
    expect(diaSeguinte.atraso).toBe(1);
    expect(diaSeguinte.falta).toBe(-1);
    expect(diaSeguinte.horas).toBe(-12);
    expect(diaSeguinte.balde).toBe("overdue");
    expect(diaSeguinte.selo).toBe("expired");
    expect(diaSeguinte.colunaAdmin).toBe("12h overdue");
    expect(diaSeguinte.colunaOrg).toEqual({ label: "overdue today", urgent: true });
  });
});

describe("o instante é ambíguo por fuso, o dia da coluna não", () => {
  it("a oeste de UTC o instante cai no dia anterior; a leste, no mesmo dia — e o helper devolve o mesmo dia nos dois", () => {
    const prazo = computeDueAt(new Date(RECEBIDO), 15);
    // O defeito medido na issue: o mesmo instante redesenhado no eixo do leitor
    // brasileiro é o dia ANTERIOR ao que o motor contou.
    expect(diaNoFuso(prazo, "America/Sao_Paulo")).toBe("2026-10-04");
    // A leste (Angola, Lisboa) a meia-noite UTC ainda cai no mesmo dia — o sinal
    // "acerta por acaso", e é por isso que o defeito não aparecia lá.
    expect(diaNoFuso(prazo, "Africa/Luanda")).toBe("2026-10-05");
    // Em QUALQUER dos dois, o helper devolve o dia que a coluna guarda.
    for (const fuso of FUSOS) {
      expect(emFuso(fuso, () => diaDoPrazo(prazo))).toBe("2026-10-05");
      expect(emFuso(fuso, () => prazoEmBr(prazo))).toBe("05/10/2026");
    }
  });
});
