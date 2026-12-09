import { describe, expect, it } from "vitest";

import {
  ON_DELETING_JEV_KEY,
  jevKeyDeletionNotice,
  JEV_NOTICE,
  jevInboxNotice,
  JEV_FAILED_IN_PARALLEL,
  JEV_FAILED_AI_TOOK_OVER,
  JEV_FAILED_WITHOUT_FALLBACK,
  JEV_NEXT_STEPS,
} from "@/lib/ai/decision/textos";
import { MOOD_TASK, ROUTER_TASK } from "@/lib/ai/decision/tarefas";
import { SOURCE_EXPLANATION } from "@/lib/ai/points/resolver";
import { translate } from "@/lib/i18n/dicionario";

const TEXTS = [
  ...Object.values(JEV_NEXT_STEPS),
  ...Object.values(JEV_NOTICE),
  SOURCE_EXPLANATION.jev,
  SOURCE_EXPLANATION.jev_observacao,
  SOURCE_EXPLANATION.jev_teste,
  SOURCE_EXPLANATION.reserva_do_jev,
  SOURCE_EXPLANATION.jev_cobriu,
  JEV_FAILED_WITHOUT_FALLBACK,
  JEV_FAILED_IN_PARALLEL,
  JEV_FAILED_AI_TOOK_OVER,
  ...Object.values(ON_DELETING_JEV_KEY),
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
    const withFallback = jevInboxNotice("credencial_invalida", true, (t) => t);
    expect(withFallback.title).toBe(JEV_NOTICE.titulo);
    expect(withFallback.body).toContain(JEV_NEXT_STEPS.jev_credencial_invalida);
    expect(withFallback.body).toContain(JEV_NOTICE.comReserva);
    expect(withFallback.body).toContain(JEV_NOTICE.rearme);

    const withoutFallback = jevInboxNotice("sem_credito", false, (t) => t);
    expect(withoutFallback.body).toContain(JEV_NOTICE.semReserva);
    expect(withoutFallback.body).not.toContain(JEV_NOTICE.comReserva);
  });



  it("a neighboring Jev failure does not claim service occurred", () => {
    expect(JEV_FAILED_IN_PARALLEL).not.toMatch(/atendimento/i);
  });

  describe("notification when deleting the Jev key", () => {
    const SENTIMENT = MOOD_TASK.rotulo;
    const ROUTER = ROUTER_TASK.rotulo;
    it("with another suitable key remaining, Jev stays enabled", () => {
      expect(jevKeyDeletionNotice({ temOutraChave: true, tarefas: [SENTIMENT], temIaPrincipal: false })).toEqual([
        ON_DELETING_JEV_KEY.outraChave,
      ]);
    });
    it("sentiment among tasks: explains who measures without Jev", () => {
      expect(jevKeyDeletionNotice({ temOutraChave: false, tarefas: [SENTIMENT, ROUTER], temIaPrincipal: true })).toEqual([
        ON_DELETING_JEV_KEY.usada,
        ON_DELETING_JEV_KEY.climaComIa,
      ]);
      expect(jevKeyDeletionNotice({ temOutraChave: false, tarefas: [SENTIMENT], temIaPrincipal: false })).toContain(
        ON_DELETING_JEV_KEY.climaSemIa,
      );
    });
    it("paused sentiment: does not mention sentiment", () => {
      const warning = jevKeyDeletionNotice({ temOutraChave: false, tarefas: [ROUTER], temIaPrincipal: false });
      expect(warning).toEqual([ON_DELETING_JEV_KEY.usada]);
      expect(warning.join(" ")).not.toMatch(/clima/);
    });
    it("no running tasks: does not claim Jev uses the key", () => {
      const warning = jevKeyDeletionNotice({ temOutraChave: false, tarefas: [], temIaPrincipal: true });
      expect(warning).toEqual([ON_DELETING_JEV_KEY.nenhumaTarefa]);
      expect(warning.join(" ")).not.toMatch(/O Jev usa esta chave/);
    });
  });

});
