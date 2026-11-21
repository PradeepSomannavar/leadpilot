import { describe, expect, it } from "vitest";

import {
  CHAVE_DA_CAMADA,
  lerEscolhaDaCamada,
  escolhaPadraoDaCamada,
} from "@/lib/agenda/preferencia-da-camada";
import { escolhaDaCamadaSchema } from "@/lib/schemas/agenda";
import type { FunilComDatas } from "@/lib/agenda/datas-dos-negocios";

const FUNIS: FunilComDatas[] = [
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

/** O metadata como o Supabase devolve: o objeto inteiro, não a chave. */
function metadataCom(cru: unknown): Record<string, unknown> {
  return { full_name: "Ana", locale: "pt-BR", [CHAVE_DA_CAMADA]: cru };
}

describe("lerEscolhaDaCamada — leitura tolerante da escolha guardada", () => {
  it("sem nada guardado: o padrão é desligada, sem funil e sem campo", () => {
    expect(lerEscolhaDaCamada(undefined, FUNIS)).toEqual({
      ligada: false,
      funilId: null,
      campo: null,
      campoFim: null,
    });
    expect(lerEscolhaDaCamada(metadataCom(undefined), FUNIS)).toEqual(escolhaPadraoDaCamada());
    // O metadata pode chegar nulo (sessão sem `user_metadata`).
    expect(lerEscolhaDaCamada(null, FUNIS)).toEqual(escolhaPadraoDaCamada());
  });

  it("escolha válida volta como foi gravada — ligada, funil, campo e campo-fim", () => {
    const escolha = {
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: "data_fim",
    };
    expect(lerEscolhaDaCamada(metadataCom(escolha), FUNIS)).toEqual(escolha);
  });

  it("metadata torto NÃO lança: string, array, número e a chave em formato inesperado caem no padrão", () => {
    for (const lixo of ["ligada", 42, ["p-viagens"], true, { ...escolhaPadraoDaCamada() }]) {
      expect(() => lerEscolhaDaCamada(lixo, FUNIS)).not.toThrow();
      expect(lerEscolhaDaCamada(lixo, FUNIS)).toEqual(escolhaPadraoDaCamada());
    }
    for (const lixo of ["{}", 7, [], null]) {
      expect(lerEscolhaDaCamada(metadataCom(lixo), FUNIS)).toEqual(escolhaPadraoDaCamada());
    }
  });

  it("funil ARQUIVADO (fora da lista que o servidor resolveu): funil, campo e campo-fim voltam ao padrão", () => {
    const escolha = {
      ligada: true,
      funilId: "p-arquivado",
      campo: "data_inicio",
      campoFim: "data_fim",
    };
    expect(lerEscolhaDaCamada(metadataCom(escolha), FUNIS)).toEqual({
      // A intenção de ter a camada ligada é da pessoa; o resto não existe mais.
      ligada: true,
      funilId: null,
      campo: null,
      campoFim: null,
    });
  });

  it("campo que sumiu do funil cai sozinho: o funil fica, o campo volta ao padrão", () => {
    const escolha = {
      ligada: true,
      funilId: "p-viagens",
      campo: "campo_apagado",
      campoFim: "data_fim",
    };
    expect(lerEscolhaDaCamada(metadataCom(escolha), FUNIS)).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: null,
      // Sem o campo principal não há "segundo campo" a que pertencer.
      campoFim: null,
    });
  });

  it("campo do OUTRO funil não vale: casar por chave alheia abriria a camada quebrada", () => {
    const escolha = {
      ligada: true,
      funilId: "p-viagens",
      campo: "revisao",
      campoFim: null,
    };
    expect(lerEscolhaDaCamada(metadataCom(escolha), FUNIS).campo).toBeNull();
  });

  it("segundo campo igual ao primeiro, ou que sumiu, cai sozinho — o campo principal fica", () => {
    const igual = lerEscolhaDaCamada(
      metadataCom({
        ligada: true,
        funilId: "p-viagens",
        campo: "data_inicio",
        campoFim: "data_inicio",
      }),
      FUNIS,
    );
    expect(igual).toEqual({
      ligada: true,
      funilId: "p-viagens",
      campo: "data_inicio",
      campoFim: null,
    });

    const sumiu = lerEscolhaDaCamada(
      metadataCom({ ligada: true, funilId: "p-viagens", campo: "data_inicio", campoFim: "sumiu" }),
      FUNIS,
    );
    expect(sumiu.campoFim).toBeNull();
    expect(sumiu.campo).toBe("data_inicio");
  });

  it("id inválido não é funil: nada de casar por prefixo nem por índice", () => {
    for (const funilId of ["p-viage", "0", "1", " ", "p-VIAGENS"]) {
      const escolha = { ligada: true, funilId, campo: null, campoFim: null };
      expect(lerEscolhaDaCamada(metadataCom(escolha), FUNIS).funilId).toBeNull();
    }
  });

  it("sem funil nenhum a escolha guardada não inventa um: tudo no padrão, menos `ligada`", () => {
    expect(
      lerEscolhaDaCamada(
        metadataCom({ ligada: true, funilId: "p-viagens", campo: "data_inicio" }),
        [],
      ),
    ).toEqual({ ligada: true, funilId: null, campo: null, campoFim: null });
  });

  it("campo-fim sem campo principal não existe: cai, sem tocar em `ligada`", () => {
    expect(
      lerEscolhaDaCamada(
        metadataCom({ ligada: false, funilId: "p-viagens", campo: null, campoFim: "data_fim" }),
        FUNIS,
      ),
    ).toEqual({ ligada: false, funilId: "p-viagens", campo: null, campoFim: null });
  });

  it("`ligada` que não é booleano vira o padrão do produto (desligada)", () => {
    for (const ligada of ["true", 1, null, {}, "sim"]) {
      expect(
        lerEscolhaDaCamada(
          metadataCom({ ligada, funilId: "p-viagens", campo: "data_inicio" }),
          FUNIS,
        ).ligada,
      ).toBe(false);
    }
  });
});

describe("escolhaDaCamadaSchema — o que a action aceita", () => {
  it("aceita a escolha completa e a escolha vazia (desligada, sem funil)", () => {
    const completa = {
      ligada: true,
      funilId: "3f1c2a9e-7b1d-4a55-9c2f-6e8b0d1a2c34",
      campo: "data_inicio",
      campoFim: null,
    };
    expect(escolhaDaCamadaSchema.safeParse(completa).success).toBe(true);
    expect(escolhaDaCamadaSchema.safeParse(escolhaPadraoDaCamada()).success).toBe(true);
  });

  it("recusa tipo errado, funilId que não é id e chave de campo fora da régua do funil", () => {
    expect(escolhaDaCamadaSchema.safeParse({ ligada: "true" }).success).toBe(false);
    // A MESMA régua da rota que lê as datas: id é uuid, e chave de campo segue
    // `chaveDeCampoDoFunilSchema`. O que a consulta recusaria não é gravado.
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
