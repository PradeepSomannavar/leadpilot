import { describe, expect, it } from "vitest";

import { lerJornadaDoBanco, RECUSA_PARA_O_CLIENTE } from "@/lib/agenda/jornada";

describe("o que o banco devolve de verdade", () => {
  it("`{}` — o DEFAULT da coluna — vira jornada válida sem horário publicado", () => {
    const r = lerJornadaDoBanco({});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jornada.windows).toEqual([]);
    expect(r.publicouHorarios).toBe(false);
  });

  it("`windows` ausente não explode, e o fuso NÃO vem da máquina", () => {
    const r = lerJornadaDoBanco({ timezone: "America/Manaus" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jornada.timezone).toBe("America/Manaus");
    expect(r.jornada.windows).toEqual([]);
  });

  it("TIMEZONE AUSENTE cai no padrão declarado, e nunca no fuso do processo", () => {
    const r = lerJornadaDoBanco({ windows: [{ dow: 1, start: "09:00", end: "18:00" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jornada.timezone).toBe("America/Sao_Paulo");
    expect(r.jornada.timezone).not.toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone === "America/Sao_Paulo"
        ? "__nunca__"
        : Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });

  it("publicouHorarios distingue 'não publiquei' de 'não tenho vaga'", () => {
    const vazia = lerJornadaDoBanco({});
    expect(vazia.ok && vazia.publicouHorarios).toBe(false);
    const cheia = lerJornadaDoBanco({ windows: [{ dow: 1, start: "09:00", end: "18:00" }] });
    expect(cheia.ok && cheia.publicouHorarios).toBe(true);
  });
});

describe("o que o banco pode devolver e NÃO pode passar", () => {
  it("`windows: null` é recusado, e com motivo legível", () => {
    // É representável no jsonb, e um `parse` viraria 500 na rota.
    const r = lerJornadaDoBanco({ timezone: "UTC", windows: null });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivoParaOperador).toMatch(/array/i);
  });

  it("fuso com acento é recusado — o erro que já custou um bug a esta base", () => {
    const r = lerJornadaDoBanco({ timezone: "America/Asunción", windows: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivoParaOperador).toMatch(/invalid time zone \(e\.g\.:/i);
  });

  it("janela invertida é recusada", () => {
    const r = lerJornadaDoBanco({ timezone: "UTC", windows: [{ dow: 1, start: "18:00", end: "09:00" }] });
    expect(r.ok).toBe(false);
  });

  it("recusa NUNCA vira lista vazia silenciosa — o motivo sempre acompanha", () => {
    for (const ruim of [{ windows: null }, { timezone: "X/Y", windows: [] }, { timezone: "UTC", windows: [{ dow: 9, start: "09:00", end: "10:00" }] }]) {
      const r = lerJornadaDoBanco(ruim);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.motivoParaOperador.length).toBeGreaterThan(0);
    }
  });

  it("null e undefined — a linha que não existe — são recusados sem explodir", () => {
    expect(lerJornadaDoBanco(null).ok).toBe(false);
    expect(lerJornadaDoBanco(undefined).ok).toBe(false);
  });

  it("a linha ausente diz ONDE configurar, e não vaza o jargão do Zod", () => {
    for (const semLinha of [lerJornadaDoBanco(null), lerJornadaDoBanco(undefined)]) {
      expect(semLinha.ok).toBe(false);
      if (semLinha.ok) continue;
      expect(semLinha.motivoParaOperador).toMatch(/Team/i);
      expect(semLinha.motivoParaOperador).toContain("Team → Service");
      expect(semLinha.motivoParaOperador).not.toMatch(/expected|received|\bundefined\b/i);
    }
  });

  it("'ainda não configurou' e 'configurou errado' não podem virar a mesma frase", () => {
    const semLinha = lerJornadaDoBanco(undefined);
    const corrompida = lerJornadaDoBanco({ windows: null });
    expect(semLinha.ok).toBe(false);
    expect(corrompida.ok).toBe(false);
    if (semLinha.ok || corrompida.ok) return;
    expect(semLinha.motivoParaOperador).not.toBe(corrompida.motivoParaOperador);
    expect(semLinha.motivoParaOperador).not.toMatch(/is misconfigured:/i);
    expect(corrompida.motivoParaOperador).toMatch(/is misconfigured:/i);
  });
});

describe("o erro tem duas plateias, e elas não podem receber a mesma frase", () => {
  it("o operador recebe o campo; o cliente final, não", () => {
    const r = lerJornadaDoBanco({ timezone: "America/Asunción", windows: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    // Quem vai corrigir precisa saber ONDE.
    expect(r.motivoParaOperador).toMatch(/timezone/);
    // Quem está do outro lado do WhatsApp não pode receber nome de coluna.
    expect(r.motivoParaCliente).not.toMatch(/timezone|windows|zod|schema/i);
    expect(r.motivoParaCliente.length).toBeGreaterThan(0);
  });

  it("NENHUM motivo para cliente vaza nome de campo, em nenhuma recusa", () => {
    // Um comentário pedindo cuidado não é vigiado por ninguém; isto é.
    for (const ruim of [
      { windows: null },
      { timezone: "X/Y", windows: [] },
      { timezone: "UTC", windows: [{ dow: 9, start: "09:00", end: "10:00" }] },
      null,
      "nem objeto é",
    ]) {
      const r = lerJornadaDoBanco(ruim);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.motivoParaCliente).not.toMatch(
          /\btimezone\b|\bwindows\b|\bdow\b|\bstart_minute\b|\bexpected\b|\breceived\b|`/i,
        );
      }
    }
  });
});

describe("fusoSuposto — a distinção que o parse apaga", () => {
  it("quem NUNCA configurou e quem ESCOLHEU São Paulo são indistinguíveis DEPOIS do parse", () => {
    // Medido: os dois devolvem {timezone:"America/Sao_Paulo", windows:[]}.
    // Por isso a marca é capturada antes, e não derivada do resultado.
    const nunca = lerJornadaDoBanco({});
    const escolheu = lerJornadaDoBanco({ timezone: "America/Sao_Paulo" });
    expect(nunca.ok && escolheu.ok).toBe(true);
    if (!nunca.ok || !escolheu.ok) return;
    expect(nunca.jornada).toEqual(escolheu.jornada);
    // …e mesmo assim o motor sabe qual é qual:
    expect(nunca.fusoSuposto).toBe(true);
    expect(escolheu.fusoSuposto).toBe(false);
  });

  it("fuso em BRANCO é recusado, e não vira 'suposto' — medido, não suposto por mim", () => {
    const r = lerJornadaDoBanco({ timezone: "   ", windows: [] });
    expect(r.ok).toBe(false);
  });

  it("a chave AUSENTE é o caso real da suposição", () => {
    const r = lerJornadaDoBanco({ windows: [{ dow: 1, start: "09:00", end: "18:00" }] });
    expect(r.ok && r.fusoSuposto).toBe(true);
  });

  it("quem escolheu OUTRO fuso obviamente não é suposição", () => {
    const r = lerJornadaDoBanco({ timezone: "America/Manaus", windows: [] });
    expect(r.ok && r.fusoSuposto).toBe(false);
  });
});

describe("a recusa para o cliente diz o que FAZER, não só o que não dá", () => {
  it("proíbe as três saídas ruins que uma recusa apenas informativa deixaria à mão", () => {
    expect(RECUSA_PARA_O_CLIENTE).toMatch(/Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time\./i);
    expect(RECUSA_PARA_O_CLIENTE).toMatch(/Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time\./i);
    expect(RECUSA_PARA_O_CLIENTE).toContain("someone from the team will confirm the time");
  });

  it("é a MESMA frase que a leitura devolve — uma fonte, não uma cópia por consumidor", () => {
    const r = lerJornadaDoBanco({ windows: null });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivoParaCliente).toBe(RECUSA_PARA_O_CLIENTE);
  });

  it("e continua sem vazar nome de campo", () => {
    expect(RECUSA_PARA_O_CLIENTE).not.toMatch(/\btimezone\b|\bwindows\b|`/i);
  });
});
