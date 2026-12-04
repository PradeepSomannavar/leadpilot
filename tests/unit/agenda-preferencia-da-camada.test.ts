import { describe, expect, it } from "vitest";

import {
  CHAVE_DA_CAMADA,
  lerEscolhaDaCamada,
  escolhaPadraoDaCamada,
} from "@/lib/agenda/preferencia-da-camada";
import { escolhaDaCamadaSchema } from "@/lib/schemas/agenda";
import type { FunilComDatas } from "@/lib/agenda/datas-dos-negocios";

const PIPELINES: FunilComDatas[] = [
  {
    id: "p-viagens",
    nome: "Viagens",
    campos: [
      { key: "data_inicio", label: "Embarque" },
      { key: "data_fim", label: "Follow-up" },
    ],
  },
  {
    id: "p-frota",
    nome: "Frota",
    campos: [{ key: "revisao", label: "Review" }],
  },
];


function metadataWith(raw: unknown): Record<string, unknown> {
  return { full_name: "Ana", locale: "pt-BR", [CHAVE_DA_CAMADA]: raw };
}

describe("readLayerChoice — tolerant reading of the saved choice", () => {
  it("with nothing saved: the default is off, without funnel and without field", () => {
    expect(lerEscolhaDaCamada(undefined, PIPELINES)).toEqual({
      ligada: false,
      funilId: null,
      campo: null,
      campoFim: null,
    });
    expect(lerEscolhaDaCamada(metadataWith(undefined), PIPELINES)).toEqual(escolhaPadraoDaCamada());

    expect(lerEscolhaDaCamada(null, PIPELINES)).toEqual(escolhaPadraoDaCamada());
  });

  it("valid choice returns as it was recorded — connected, funnel, field and end-field", () => {
    const choice = {
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: "data_fim",
    };
    expect(lerEscolhaDaCamada(metadataWith(choice), PIPELINES)).toEqual(choice);
  });

  it("crooked metadata DOES NOT launch: string, array, number and key in unexpected format fall into pattern", () => {
    for (const lixo of ["ligada", 42, ["p-viagens"], true, { ...escolhaPadraoDaCamada() }]) {
      expect(() => lerEscolhaDaCamada(lixo, PIPELINES)).not.toThrow();
      expect(lerEscolhaDaCamada(lixo, PIPELINES)).toEqual(escolhaPadraoDaCamada());
    }
    for (const lixo of ["{}", 7, [], null]) {
      expect(lerEscolhaDaCamada(metadataWith(lixo), PIPELINES)).toEqual(escolhaPadraoDaCamada());
    }
  });

  it("ARCHIVED funnel (outside the list that the server resolved): funnel, field and end-field return to default", () => {
    const choice = {
      ligada: true,
      funilId: "p-arquivado",
      campo: "data_inicio",
      campoFim: "data_fim",
    };
    expect(lerEscolhaDaCamada(metadataWith(choice), PIPELINES)).toEqual({

      ligada: true,
      funilId: null,
      campo: null,
      campoFim: null,
    });
  });

  it("field that disappeared from the funnel falls alone: the funnel stays, the field returns to default", () => {
    const choice = {
      ligada: true,
      funilId: "p-viagens",
      campo: "campo_apagado",
      campoFim: "data_fim",
    };
    expect(lerEscolhaDaCamada(metadataWith(choice), PIPELINES)).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: null,

      campoFim: null,
    });
  });

  it("field of the OTHER funnel is not valid: marrying with someone else's key would open the broken layer", () => {
    const choice = {
      ligada: true,
      funilId: "p-viagens",
      campo: "revisao",
      campoFim: null,
    };
    expect(lerEscolhaDaCamada(metadataWith(choice), PIPELINES).campo).toBeNull();
  });

  it("second field equal to the first, or that disappeared, falls alone — the main field remains", () => {
    const igual = lerEscolhaDaCamada(
      metadataWith({
        ligada: true,
        funilId: "p-viagens",
        campo: "data_inicio",
        campoFim: "data_inicio",
      }),
      PIPELINES,
    );
    expect(igual).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: null,
    });

    const vanished = lerEscolhaDaCamada(
      metadataWith({ ligada: true, funilId: "p-viagens", campo: "data_inicio", campoFim: "sumiu" }),
      PIPELINES,
    );
    expect(vanished.campoFim).toBeNull();
    expect(vanished.campo).toBe("data_inicio");
  });

  it("Invalid id is not a funnel: no matching by prefix or index", () => {
    for (const pipelineId of ["p-viage", "0", "1", " ", "p-VIAGENS"]) {
      const choice = { ligada: true, funilId: pipelineId, campo: null, campoFim: null };
      expect(lerEscolhaDaCamada(metadataWith(choice), PIPELINES).funilId).toBeNull();
    }
  });

  it("without any funnel, the saved choice does not create one: everything is standard except `ligada`", () => {
    expect(
      lerEscolhaDaCamada(
        metadataWith({ ligada: true, funilId: "p-viagens", campo: "data_inicio" }),
        [],
      ),
    ).toEqual({ ligada: true, funilId: null, campo: null, campoFim: null });
  });

  it("end-field without main field does not exist: falls, without touching `ligada`", () => {
    expect(
      lerEscolhaDaCamada(
        metadataWith({ ligada: false, funilId: "p-viagens", campo: null, campoFim: "data_fim" }),
        PIPELINES,
      ),
    ).toEqual({ ligada: false, funilId: "p-viagens", campo: null, campoFim: null });
  });

  it("`ligada` which is not boolean becomes the product default (off)", () => {
    for (const enabled of ["true", 1, null, {}, "sim"]) {
      expect(
        lerEscolhaDaCamada(
          metadataWith({ ligada: enabled, funilId: "p-viagens", campo: "data_inicio" }),
          PIPELINES,
        ).ligada,
      ).toBe(false);
    }
  });
});

describe("choseFromLayerSchema — what the action accepts", () => {
  it("accepts full choice and empty choice (off, no funnel)", () => {
    const complete = {
      ligada: true,
      funilId: "3f1c2a9e-7b1d-4a55-9c2f-6e8b0d1a2c34",
      campo: "data_inicio",
      campoFim: null,
    };
    expect(escolhaDaCamadaSchema.safeParse(complete).success).toBe(true);
    expect(escolhaDaCamadaSchema.safeParse(escolhaPadraoDaCamada()).success).toBe(true);
  });

  it("wrong type refusal, funnelId that is not an id and field key outside the funnel ruler", () => {
    expect(escolhaDaCamadaSchema.safeParse({ ligada: "true" }).success).toBe(false);


    expect(
      escolhaDaCamadaSchema.safeParse({ ligada: true, funilId: "", campo: null, campoFim: null })
        .success,
    ).toBe(false);
    expect(
      escolhaDaCamadaSchema.safeParse({
        ligada: true,
        funilId: "3f1c2a9e-7b1d-4a55-9c2f-6e8b0d1a2c34",
        campo: "data inicio",
        campoFim: null,
      }).success,
    ).toBe(false);
    expect(escolhaDaCamadaSchema.safeParse(null).success).toBe(false);
  });
});
