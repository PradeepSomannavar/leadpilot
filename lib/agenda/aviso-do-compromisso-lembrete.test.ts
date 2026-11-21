import { describe, expect, it } from "vitest";

import { degrausPendentes } from "@/app/api/v1/cron/agenda-reminder/route";

const d = (iso: string) => new Date(iso);

interface LinhaDeTeste {
  /** Início da reunião. */
  comeca: string;
  /** `created_at` — quando a reunião ORIGINALMENTE foi marcada. */
  criadoEm?: string | null;
  remarcadoEm?: string | null;
  principal: number;
  extras?: number[] | null;
}

function varredura(
  estado: { enviados: number[] | null; enviadoEm?: string | null },
  linha: LinhaDeTeste,
  agora: string,
): number[] {
  const pendentes = degrausPendentes({
    agora: d(agora),
    comeca: d(linha.comeca),
    principal: linha.principal,
    extras: linha.extras ?? null,
    jaEnviados: estado.enviados,
    criadoEm: linha.criadoEm ? d(linha.criadoEm) : null,
    remarcadoEm: linha.remarcadoEm ? d(linha.remarcadoEm) : null,
    enviadoEm: estado.enviadoEm ? d(estado.enviadoEm) : null,
  });
  estado.enviados = [...new Set([...(estado.enviados ?? []), ...pendentes])];
  if (pendentes.length > 0) estado.enviadoEm = agora;
  return pendentes;
}

describe("o lembrete de véspera (1440 min) e a marcação (#2223)", () => {
  it("marcada às 18:30 para as 16h do dia seguinte (21h30 de antecedência): NÃO sai na primeira varredura", () => {
    // O caso da issue. A hora do degrau é 16:00 de HOJE — duas horas e meia
    // antes de a linha existir.
    const estado = { enviados: null as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-03T18:30:00.000Z",
      principal: 60,
      extras: [1440],
    };
    expect(varredura(estado, linha, "2026-10-03T18:35:00.000Z")).toEqual([]);
    // Nem o degrau sozinho, nem os dois juntos: o de 60 continua dormente.
    expect(varredura({ enviados: null }, { ...linha, principal: 1440, extras: null }, "2026-10-03T18:35:00.000Z")).toEqual([]);
  });

  it("início às 21:30 marcado às 18:35: nem a varredura das 18:35 nem a das 18:40 mandam a véspera", () => {
    // As duas horários do relato da issue — e as duas davam o MESMO texto.
    const estado = { enviados: null as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-03T21:30:00.000Z",
      criadoEm: "2026-10-03T18:35:00.000Z",
      principal: 60,
      extras: [1440],
    };
    expect(varredura(estado, linha, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(varredura(estado, linha, "2026-10-03T18:40:00.000Z")).toEqual([]);
    expect(estado.enviados).toEqual([]);
  });

  it("duas varreduras dão UMA única saída — o degrau legítimo não repete", () => {
    const estado = { enviados: null as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-02T08:00:00.000Z",
      principal: 60,
      extras: [1440],
    };
    const saidas = [
      ...varredura(estado, linha, "2026-10-03T16:05:00.000Z"),
      ...varredura(estado, linha, "2026-10-03T16:10:00.000Z"),
    ];
    expect(saidas).toEqual([1440]);
  });

  it("o controle do offset 60 continua saindo — e também uma vez só", () => {
    // A véspera já saiu; falta a hora cheia. O conserto de 1440 não pode ter
    // apagado o 60.
    const estado = { enviados: [1440] as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-02T08:00:00.000Z",
      principal: 60,
      extras: [1440],
    };
    const saidas = [
      ...varredura(estado, linha, "2026-10-04T15:05:00.000Z"),
      ...varredura(estado, linha, "2026-10-04T15:10:00.000Z"),
    ];
    expect(saidas).toEqual([60]);
  });

  it("cron parado: degrau que venceu DEPOIS da marcação continua saindo atrasado", () => {
    // O outro lado da régua: atraso de cron legítimo não é o defeito da issue,
    // e apagá-lo em silêncio seria a regressão oposta.
    const estado = { enviados: null as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-02T08:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, linha, "2026-10-03T18:00:00.000Z")).toEqual([1440]);
  });

  it("linha que não sabe quando foi marcada mantém o comportamento antigo", () => {
    // `created_at` ausente = guarda fora do caminho: só o degrau que PROVA ter
    // vencido antes da marcação é descartado, nunca um que não dá pra datar.
    const estado = { enviados: null as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: null,
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, linha, "2026-10-03T18:00:00.000Z")).toEqual([1440]);
  });

  it("marcada no instante exato da hora do degrau também é descartada", () => {
    // `<=`, não `<`: lembrete que sai no segundo em que a reunião é marcada é
    // exatamente o que a issue reporta.
    const estado = { enviados: null as number[] | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-03T16:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, linha, "2026-10-03T16:00:30.000Z")).toEqual([]);
  });
});

describe("remarcação reposiciona a régua (#2230)", () => {
  it("criada 3 dias antes, remarcada às 18:30 para as 16h do dia seguinte: a varredura das 18:35 NÃO manda a véspera", () => {
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-09-30T18:30:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura({ enviados: null }, linha, "2026-10-03T18:35:00.000Z")).toEqual([]);
    // Os dois horários do relato da issue, que davam o MESMO texto.
    expect(varredura({ enviados: null }, linha, "2026-10-03T18:40:00.000Z")).toEqual([]);
  });

  it("controle: sem a coluna nova a MESMA linha dispara — é a régua antiga que a issue mediu", () => {
    // Sem o `remarcadoEm`, quem lê cai em `criadoEm` (30/09), que é anterior
    // à hora do degrau — e nada descarta. É o `[1440]` da issue.
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-09-30T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura({ enviados: null }, linha, "2026-10-03T18:35:00.000Z")).toEqual([1440]);
  });

  it("remarcada para uma hora ainda DISTANTE: o degrau continua armado e sai na hora certa", () => {
    // O outro lado da mesma régua: a remarcação não pode APAGAR o lembrete
    // legítimo (a regressão silenciosa seria pior que o defeito).
    const linha: LinhaDeTeste = {
      comeca: "2026-10-05T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura({ enviados: null }, linha, "2026-10-04T15:55:00.000Z")).toEqual([]);
    expect(varredura({ enviados: null }, linha, "2026-10-04T16:05:00.000Z")).toEqual([1440]);
  });

  it("remarcação para CURTO prazo mata a véspera que a marcação original deixaria sair", () => {
    const linha: LinhaDeTeste = {
      comeca: "2026-10-03T21:30:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:35:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura({ enviados: null }, linha, "2026-10-03T18:36:00.000Z")).toEqual([]);
    // Controle: com a régua antiga (só `criadoEm`) a mesma linha mandava.
    expect(varredura({ enviados: null }, { ...linha, remarcadoEm: null }, "2026-10-03T18:36:00.000Z")).toEqual([
      1440,
    ]);
  });

  it("o atraso legítimo de cron continua saindo depois de uma remarcação anterior à hora do degrau", () => {
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-09-28T09:00:00.000Z",
      remarcadoEm: "2026-10-02T11:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura({ enviados: null }, linha, "2026-10-03T18:20:00.000Z")).toEqual([1440]);
  });

  it("linha que nunca foi remarcada continua inteiramente sob `created_at`", () => {
    // Sem backfill, dado legado não muda de comportamento: o que a coluna nova
    // faz é acrescentar a régua, não trocar a que já estava valendo.
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-03T16:00:00.000Z",
      remarcadoEm: null,
      principal: 1440,
      extras: null,
    };
    expect(varredura({ enviados: null }, linha, "2026-10-03T16:00:30.000Z")).toEqual([]);
    expect(
      varredura({ enviados: null }, { ...linha, criadoEm: "2026-10-03T15:00:00.000Z" }, "2026-10-03T16:05:00.000Z"),
    ).toEqual([1440]);
  });
});

describe("remarcar para mais longe rearma o degrau da data nova (#2243)", () => {
  it("a véspera sai para a data antiga, a reunião é movida e a data nova GANHA lembrete", () => {
    // O caso da issue. Criada 01/10 para 04/10 16:00; a véspera (1440) sai
    // em 03/10 16:05, e o carimbo daquela rodada grava lista E instante.
    const estado = { enviados: null as number[] | null, enviadoEm: null as string | null };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, linha, "2026-10-03T16:05:00.000Z")).toEqual([1440]);
    expect(estado.enviados).toEqual([1440]);
    expect(estado.enviadoEm).toBe("2026-10-03T16:05:00.000Z");

    // Remarcada às 18:30 para 11/10 16:00 — mais longe. A véspera NOVA é
    // 10/10 16:00.
    const movida = {
      ...linha,
      comeca: "2026-10-11T16:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
    };
    // Primeira varredura depois da remarcação: o lembrete ANTIGO não
    // re-dispara — a ocasião que saiu foi a de 03/10, e ela não existe mais.
    expect(varredura(estado, movida, "2026-10-03T18:35:00.000Z")).toEqual([]);
    // Nada sai cedo demais: a nova véspera ainda é futura.
    expect(varredura(estado, movida, "2026-10-10T15:55:00.000Z")).toEqual([]);
    // Na véspera da data NOVA o degrau está rearma do e sai — uma vez só.
    expect(varredura(estado, movida, "2026-10-10T16:05:00.000Z")).toEqual([1440]);
    expect(varredura(estado, movida, "2026-10-10T16:10:00.000Z")).toEqual([]);
  });

  it("controle: sem o instante do carimbo a MESMA remarcação nunca ganha lembrete — o defeito", () => {
    // A lista sem data não sabe que [1440] é da data antiga: ela suprime a
    // véspera de 10/10 para sempre. É o que o fix tem de mudar.
    const estado = { enviados: [1440] as number[] | null, enviadoEm: null as string | null };
    const movida: LinhaDeTeste = {
      comeca: "2026-10-11T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, movida, "2026-10-10T16:05:00.000Z")).toEqual([]);
    expect(varredura(estado, movida, "2026-10-10T16:10:00.000Z")).toEqual([]);
  });

  it("sem remarcação o carimbo não rearma nada — a ocasião que saiu não sai de novo", () => {
    // O alvo desta linha é o mesmo de quando a véspera saiu (alvo <= carimbo),
    // então a limpeza nem mexe na lista: o supressor segue suprimindo.
    const estado = { enviados: [1440] as number[] | null, enviadoEm: "2026-10-03T16:05:00.000Z" };
    const linha: LinhaDeTeste = {
      comeca: "2026-10-04T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, linha, "2026-10-03T16:10:00.000Z")).toEqual([]);
    expect(varredura(estado, linha, "2026-10-04T15:55:00.000Z")).toEqual([]);
  });

  it("a véspera da data nova que JÁ saiu segue suprimida — o carimbo é depois do alvo", () => {
    // Rearmado o degrau, ele sai em 10/10 16:05 e carimba; a varredura
    // seguinte não pode reenviar. É o invariante do #2226 com a limpeza nova.
    const estado = { enviados: [1440] as number[] | null, enviadoEm: "2026-10-10T16:05:00.000Z" };
    const movida: LinhaDeTeste = {
      comeca: "2026-10-11T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 1440,
      extras: null,
    };
    expect(varredura(estado, movida, "2026-10-10T16:10:00.000Z")).toEqual([]);
  });

  it("multidegrau: só o degrau cujo alvo novo passou do carimbo rearma; o pendente segue a regra normal", () => {
    // A véspera saiu (1440 carimbado), a hora cheia (60) ainda não. A
    // remarcação rearma a ocasião nova do 1440 e não inventa o 60.
    const estado = { enviados: [1440] as number[] | null, enviadoEm: "2026-10-03T16:05:00.000Z" };
    const movida: LinhaDeTeste = {
      comeca: "2026-10-11T16:00:00.000Z",
      criadoEm: "2026-10-01T10:00:00.000Z",
      remarcadoEm: "2026-10-03T18:30:00.000Z",
      principal: 60,
      extras: [1440],
    };
    expect(varredura(estado, movida, "2026-10-03T18:35:00.000Z")).toEqual([]);
    expect(varredura(estado, movida, "2026-10-10T16:05:00.000Z")).toEqual([1440]);
    // E o 60 continua esperando a hora nova, saindo uma vez só.
    expect(varredura(estado, movida, "2026-10-11T15:05:00.000Z")).toEqual([60]);
    expect(varredura(estado, movida, "2026-10-11T15:10:00.000Z")).toEqual([]);
  });
});


describe("os outros lados do rearma (#2243, triagem do #2249)", () => {
  // A véspera de 04/10 16:00 sai em 03/10 16:05 — o ponto de partida comum.
  const base: LinhaDeTeste = {
    comeca: "2026-10-04T16:00:00.000Z",
    criadoEm: "2026-10-01T10:00:00.000Z",
    principal: 1440,
    extras: null,
  };
  const vespera = () => {
    const estado = { enviados: null as number[] | null, enviadoEm: null as string | null };
    expect(varredura(estado, base, "2026-10-03T16:05:00.000Z")).toEqual([1440]);
    return estado;
  };

  it("linha legada (remarcada antes da 0536, starts_at_marked_at NULL) não rearma — igual à main", () => {
    const estado = vespera();
    const legada = { ...base, comeca: "2026-10-06T08:00:00.000Z" };
    expect(varredura(estado, legada, "2026-10-05T09:05:00.000Z")).toEqual([]);
  });

  it("lista do backfill da 0254 com o principal reduzido depois não rearma — igual à main", () => {
    const estado = { enviados: [60] as number[] | null, enviadoEm: "2026-10-03T16:05:00.000Z" };
    const linha = { ...base, principal: 60 };
    expect(varredura(estado, linha, "2026-10-04T15:05:00.000Z")).toEqual([]);
  });

  it("empurrar 30 min depois da véspera NÃO gera uma segunda véspera", () => {
    // Remarcada às 16:20 para 04/10 16:30: a véspera nova (03/10 16:30) cai 25
    // min depois da que acabou de sair — dois textos em sequência.
    const estado = vespera();
    const meiaHora = { ...base, comeca: "2026-10-04T16:30:00.000Z", remarcadoEm: "2026-10-03T16:20:00.000Z" };
    expect(varredura(estado, meiaHora, "2026-10-03T16:35:00.000Z")).toEqual([]);
    expect(varredura(estado, meiaHora, "2026-10-04T16:00:00.000Z")).toEqual([]);
  });

  it("mesmo horário no dia seguinte gera a véspera da data nova — o envio sai minutos DEPOIS do alvo", () => {
    const estado = vespera();
    const amanha = { ...base, comeca: "2026-10-05T16:00:00.000Z", remarcadoEm: "2026-10-03T18:00:00.000Z" };
    expect(varredura(estado, amanha, "2026-10-04T16:05:00.000Z")).toEqual([1440]);
    expect(varredura(estado, amanha, "2026-10-04T16:10:00.000Z")).toEqual([]);
  });

  it("empurrar 3 dias gera a véspera da data nova, uma vez só", () => {
    const estado = vespera();
    const tresDias = { ...base, comeca: "2026-10-07T16:00:00.000Z", remarcadoEm: "2026-10-03T16:20:00.000Z" };
    expect(varredura(estado, tresDias, "2026-10-03T16:35:00.000Z")).toEqual([]);
    expect(varredura(estado, tresDias, "2026-10-06T16:05:00.000Z")).toEqual([1440]);
    expect(varredura(estado, tresDias, "2026-10-06T16:10:00.000Z")).toEqual([]);
  });

  it("rearmado mas já vencido na remarcação continua descartado (#2239, linhas com starts_at_marked_at)", () => {
    const estado = vespera();
    const longe = { ...base, comeca: "2026-10-05T17:00:00.000Z", remarcadoEm: "2026-10-04T18:00:00.000Z" };
    expect(varredura(estado, longe, "2026-10-04T18:05:00.000Z")).toEqual([]);
  });

  it("remarcar duas vezes: cada data nova ganha a sua véspera, uma vez só", () => {
    const estado = vespera();
    const segunda = { ...base, comeca: "2026-10-11T16:00:00.000Z", remarcadoEm: "2026-10-03T18:30:00.000Z" };
    expect(varredura(estado, segunda, "2026-10-10T16:05:00.000Z")).toEqual([1440]);
    expect(varredura(estado, segunda, "2026-10-10T16:10:00.000Z")).toEqual([]);
    const terceira = { ...base, comeca: "2026-10-18T16:00:00.000Z", remarcadoEm: "2026-10-10T20:00:00.000Z" };
    expect(varredura(estado, terceira, "2026-10-10T20:05:00.000Z")).toEqual([]);
    expect(varredura(estado, terceira, "2026-10-17T16:05:00.000Z")).toEqual([1440]);
    expect(varredura(estado, terceira, "2026-10-17T16:10:00.000Z")).toEqual([]);
  });
});
