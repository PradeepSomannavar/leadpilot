import { describe, expect, it } from "vitest";

import {
  AO_EXCLUIR_A_CHAVE_DO_JEV,
  avisoAoExcluirAChaveDoJev,
  AVISO_DO_JEV,
  avisoDoJevNaCentral,
  JEV_FALHOU_AO_LADO,
  JEV_FALHOU_E_A_IA_COBRIU,
  JEV_FALHOU_SEM_RESERVA,
  O_QUE_FAZER_DO_JEV,
} from "@/lib/ai/decisao/textos";
import { TAREFA_DO_CLIMA, TAREFA_DO_ROTEADOR } from "@/lib/ai/decisao/tarefas";
import { EXPLICACAO_DA_ORIGEM } from "@/lib/ai/pontos/resolver";
import { traduzir } from "@/lib/i18n/dicionario";

const TEXTS = [
  ...Object.values(O_QUE_FAZER_DO_JEV),
  ...Object.values(AVISO_DO_JEV),
  EXPLICACAO_DA_ORIGEM.jev,
  EXPLICACAO_DA_ORIGEM.jev_observacao,
  EXPLICACAO_DA_ORIGEM.jev_teste,
  EXPLICACAO_DA_ORIGEM.reserva_do_jev,
  EXPLICACAO_DA_ORIGEM.jev_cobriu,
  JEV_FALHOU_SEM_RESERVA,
  JEV_FALHOU_AO_LADO,
  JEV_FALHOU_E_A_IA_COBRIU,
  ...Object.values(AO_EXCLUIR_A_CHAVE_DO_JEV),
];

describe("Jev operator-facing text", () => {
  it("the scan sees the text (positive control)", () => {
    expect(TEXTS.length).toBeGreaterThanOrEqual(13);
  });


  it("no text uses engineering jargon", () => {
    const jargon = /\b(400|401|402|403|422|429|5\d\d|HTTP|status|timeout|token|prompt|API|score|provider|JSON)\b/i;
    expect(TEXTS.filter((t) => jargon.test(t))).toEqual([]);
  });

  it("Central notification explains the action, existing-AI coverage and automatic closure", () => {
    const withFallback = avisoDoJevNaCentral("credencial_invalida", true, (t) => t);
    expect(withFallback.title).toBe(AVISO_DO_JEV.titulo);
    expect(withFallback.body).toContain(O_QUE_FAZER_DO_JEV.jev_credencial_invalida);
    expect(withFallback.body).toContain(AVISO_DO_JEV.comReserva);
    expect(withFallback.body).toContain(AVISO_DO_JEV.rearme);

    const withoutFallback = avisoDoJevNaCentral("sem_credito", false, (t) => t);
    expect(withoutFallback.body).toContain(AVISO_DO_JEV.semReserva);
    expect(withoutFallback.body).not.toContain(AVISO_DO_JEV.comReserva);
  });



  it("a neighboring Jev failure does not claim service occurred", () => {
    expect(JEV_FALHOU_AO_LADO).not.toMatch(/atendimento/i);
  });

  describe("notification when deleting the Jev key", () => {
    const SENTIMENT = TAREFA_DO_CLIMA.rotulo;
    const ROUTER = TAREFA_DO_ROTEADOR.rotulo;
    it("with another suitable key remaining, Jev stays enabled", () => {
      expect(avisoAoExcluirAChaveDoJev({ temOutraChave: true, tarefas: [SENTIMENT], temIaPrincipal: false })).toEqual([
        AO_EXCLUIR_A_CHAVE_DO_JEV.outraChave,
      ]);
    });
    it("sentiment among tasks: explains who measures without Jev", () => {
      expect(avisoAoExcluirAChaveDoJev({ temOutraChave: false, tarefas: [SENTIMENT, ROUTER], temIaPrincipal: true })).toEqual([
        AO_EXCLUIR_A_CHAVE_DO_JEV.usada,
        AO_EXCLUIR_A_CHAVE_DO_JEV.climaComIa,
      ]);
      expect(avisoAoExcluirAChaveDoJev({ temOutraChave: false, tarefas: [SENTIMENT], temIaPrincipal: false })).toContain(
        AO_EXCLUIR_A_CHAVE_DO_JEV.climaSemIa,
      );
    });
    it("paused sentiment: does not mention sentiment", () => {
      const warning = avisoAoExcluirAChaveDoJev({ temOutraChave: false, tarefas: [ROUTER], temIaPrincipal: false });
      expect(warning).toEqual([AO_EXCLUIR_A_CHAVE_DO_JEV.usada]);
      expect(warning.join(" ")).not.toMatch(/clima/);
    });
    it("no running tasks: does not claim Jev uses the key", () => {
      const warning = avisoAoExcluirAChaveDoJev({ temOutraChave: false, tarefas: [], temIaPrincipal: true });
      expect(warning).toEqual([AO_EXCLUIR_A_CHAVE_DO_JEV.nenhumaTarefa]);
      expect(warning.join(" ")).not.toMatch(/O Jev usa esta chave/);
    });
  });

});
