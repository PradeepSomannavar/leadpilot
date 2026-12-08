import { describe, expect, it } from "vitest";

import { configWhenSavingFromScreen } from "./config-ao-salvar";
import { GATILHO_ETAPA_PARADA, GATILHO_SILENCIO } from "./gatilhos-de-tempo";
import { GATILHO_DE_DATA_DO_FUNIL } from "./gatilho-de-data-do-funil";


const SAVED_OF_STAGE = {
  dias: 45,
  pipeline_id: "11111111-1111-4111-8111-111111111111",
  stage_id: "22222222-2222-4222-8222-222222222222",
  proteger_pela_agenda: false,
};

describe("saving through the UI preserves filters the screen cannot edit", () => {
  it("⭐ stalled stage: `pipeline_id` and `stage_id` survive saving", () => {
    const output = configWhenSavingFromScreen({
      gatilhoDaRegra: GATILHO_ETAPA_PARADA,
      configDaRegra: SAVED_OF_STAGE,
      gatilhoDaTela: GATILHO_ETAPA_PARADA,
      configDaTela: { dias: 45, proteger_pela_agenda: false },
    });

    expect(output.pipeline_id, "o funil sumiu: a regra passa a valer para todos").toBe(
      SAVED_OF_STAGE.pipeline_id,
    );
    expect(output.stage_id, "a etapa sumiu: a regra passa a valer para todo card parado").toBe(
      SAVED_OF_STAGE.stage_id,
    );
    expect(output.dias).toBe(45);
  });

  it("silence: `pipeline_id` survives saving", () => {
    const output = configWhenSavingFromScreen({
      gatilhoDaRegra: GATILHO_SILENCIO,
      configDaRegra: { dias: 7, direcao: "do_cliente", pipeline_id: "funil-1", proteger_pela_agenda: true },
      gatilhoDaTela: GATILHO_SILENCIO,
      configDaTela: { dias: 7, direcao: "do_cliente", proteger_pela_agenda: true },
    });

    expect(output.pipeline_id).toBe("funil-1");
  });

  it("the screen controls what it edits (non-vacuity pair)", () => {
    const output = configWhenSavingFromScreen({
      gatilhoDaRegra: GATILHO_ETAPA_PARADA,
      configDaRegra: SAVED_OF_STAGE,
      gatilhoDaTela: GATILHO_ETAPA_PARADA,
      configDaTela: { dias: 30, proteger_pela_agenda: true },
    });

    expect(output.dias).toBe(30);
    expect(output.proteger_pela_agenda).toBe(true);
    expect(output.pipeline_id).toBe(SAVED_OF_STAGE.pipeline_id);
  });
});

describe("inheritance neither crosses triggers nor invents configuration", () => {
  it("changing triggers discards the old object: another trigger's key cannot inherit meaning", () => {


    const output = configWhenSavingFromScreen({
      gatilhoDaRegra: GATILHO_ETAPA_PARADA,
      configDaRegra: SAVED_OF_STAGE,
      gatilhoDaTela: GATILHO_DE_DATA_DO_FUNIL,
      configDaTela: { pipeline_id: "funil-2", campo: "data_assinatura", dias: 3 },
    });

    expect(output).toEqual({ pipeline_id: "funil-2", campo: "data_assinatura", dias: 3 });
  });

  it("a new rule stores only the screen's selections", () => {
    const output = configWhenSavingFromScreen({
      gatilhoDaRegra: null,
      configDaRegra: null,
      gatilhoDaTela: GATILHO_SILENCIO,
      configDaTela: { dias: 7, direcao: "da_equipe", proteger_pela_agenda: false },
    });

    expect(output).toEqual({ dias: 7, direcao: "da_equipe", proteger_pela_agenda: false });
  });

  it("malformed stored configuration (string, list, null) does not break saving", () => {


    for (const skewed of ["texto", [1, 2], 42, null, undefined]) {
      const output = configWhenSavingFromScreen({
        gatilhoDaRegra: GATILHO_ETAPA_PARADA,
        configDaRegra: skewed,
        gatilhoDaTela: GATILHO_ETAPA_PARADA,
        configDaTela: { dias: 10, proteger_pela_agenda: false },
      });
      expect(output, JSON.stringify(skewed)).toEqual({ dias: 10, proteger_pela_agenda: false });
    }
  });
});
