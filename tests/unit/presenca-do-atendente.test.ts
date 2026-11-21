import { describe, expect, it } from "vitest";

import {
  deveEmitirSinal,
  estaPresente,
  INTERVALO_DO_SINAL_SEGUNDOS,
  PRESENCA_EXPIRA_SEGUNDOS,
} from "@/lib/atendimento/presenca";
import { estaDePlantao } from "@/lib/routing/eligibility";
import { podeAssumirAgora } from "@/lib/escalacao/atendentes";

const AGORA = new Date("2026-09-17T12:00:00.000Z");

/** Um carimbo de presença com `segundos` de idade, em relação a `agora`. */
function sinalHa(segundos: number, agora: Date = AGORA): string {
  return new Date(agora.getTime() - segundos * 1000).toISOString();
}

describe("o sinal de presença (lib/atendimento/presenca)", () => {
  it("sinal dentro do prazo conta como presente; passado o prazo, não", () => {
    expect(estaPresente(sinalHa(0), AGORA)).toBe(true);
    expect(estaPresente(sinalHa(INTERVALO_DO_SINAL_SEGUNDOS), AGORA)).toBe(true);
    // Exatamente no prazo ainda vale (limite fechado); um segundo depois não.
    expect(estaPresente(sinalHa(PRESENCA_EXPIRA_SEGUNDOS), AGORA)).toBe(true);
    expect(estaPresente(sinalHa(PRESENCA_EXPIRA_SEGUNDOS + 1), AGORA)).toBe(false);
  });

  it("sem carimbo, ou carimbo ilegível, nunca é presente", () => {
    // `null` é o estado de quem nunca abriu uma tela logado — não é "sumiu",
    // e o roster mostra os dois com o mesmo selo porque os dois são ausência.
    expect(estaPresente(null, AGORA)).toBe(false);
    expect(estaPresente(undefined, AGORA)).toBe(false);
    expect(estaPresente("", AGORA)).toBe(false);
    expect(estaPresente("não é uma data", AGORA)).toBe(false);
  });

  it("o prazo cobre uma batida perdida: duas falhas seguidas ainda contam como presente", () => {
    // É o que evita o selo piscar para quem está na frente da tela: o emissor
    // bate a cada INTERVALO, e o prazo vale 3× isso.
    expect(estaPresente(sinalHa(INTERVALO_DO_SINAL_SEGUNDOS * 2), AGORA)).toBe(true);
    expect(estaPresente(sinalHa(INTERVALO_DO_SINAL_SEGUNDOS * 3 + 1), AGORA)).toBe(false);
  });

  it("o sinal NÃO decide plantão nem elegibilidade: presente ou vencido, a resposta é a mesma", () => {
    const jornada = { timezone: "America/Sao_Paulo", windows: [] };

    expect(estaDePlantao({ isAvailable: true, schedule: jornada }, AGORA)).toBe(true);

    const base = {
      userId: "11111111-1111-4111-8111-111111111111",
      papel: "agent" as const,
      disponivel: true,
      capacidade: 5,
      agenda: jornada,
      atualizadoEm: null,
      cargaAtual: 0,
    };
    const comSinalNovo = { ...base, ultimoSinalEm: sinalHa(5), presente: true };
    const comSinalVencido = { ...base, ultimoSinalEm: sinalHa(60 * 60), presente: false };

    expect(podeAssumirAgora(comSinalNovo, AGORA)).toBe(true);
    expect(podeAssumirAgora(comSinalVencido, AGORA)).toBe(true);
  });

  it("o espaçamento é o teto de custo: 60 s por aba, nunca 'a cada poucos segundos'", () => {
    expect(INTERVALO_DO_SINAL_SEGUNDOS).toBeGreaterThanOrEqual(30);
  });

  it("MEDIÇÃO: um turno de 8 h com a aba aberta gera 480 escritas — e nenhuma com a aba fechada", () => {
    const SEGUNDOS_POR_TURNO = 8 * 60 * 60;

    /** Simula o turno com um tique por segundo, como o timer do emissor. */
    function turno(ticksPorSegundo = 1): number {
      let ultimoEnvioEm: Date | null = null;
      let escritas = 0;
      for (let s = 0; s < SEGUNDOS_POR_TURNO; s++) {
        const now = new Date(AGORA.getTime() + s * 1000);
        for (let t = 0; t < ticksPorSegundo; t++) {
          if (deveEmitirSinal({ ultimoEnvioEm, now })) {
            ultimoEnvioEm = now;
            escritas += 1;
          }
        }
      }
      return escritas;
    }

    // Aba aberta: um sinal a cada INTERVALO_DO_SINAL_SEGUNDOS (60 s) ⇒ 480/turno.
    expect(turno()).toBe(SEGUNDOS_POR_TURNO / INTERVALO_DO_SINAL_SEGUNDOS);
    expect(turno()).toBe(480);

    expect(turno(60)).toBe(480);

    expect(turno(0)).toBe(0);

    // Piso e teto de uma única batida: a primeira sai sempre (abrir a tela
    // marca presença na hora), e a segunda só depois do intervalo.
    expect(deveEmitirSinal({ ultimoEnvioEm: null, now: AGORA })).toBe(true);
    expect(
      deveEmitirSinal({
        ultimoEnvioEm: new Date(AGORA.getTime() - (INTERVALO_DO_SINAL_SEGUNDOS - 1) * 1000),
        now: AGORA,
      }),
    ).toBe(false);
    expect(
      deveEmitirSinal({
        ultimoEnvioEm: new Date(AGORA.getTime() - INTERVALO_DO_SINAL_SEGUNDOS * 1000),
        now: AGORA,
      }),
    ).toBe(true);
  });
});
