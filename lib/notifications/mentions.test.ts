import { describe, expect, it } from "vitest";

import {
  embutirMencoes,
  idsDeMencaoEstrutural,
  mencaoAtingeUsuario,
  montarMencao,
  partesDoCorpo,
  podarMencoes,
  podarMencoesDaEdicao,
  textoLegivelDeMencao,
  tokensDeMencao,
} from "./mentions";

describe("menções in nota", () => {
  const user = { id: "u-1", email: "ana.silva@clinica.com", full_name: "Ana Silva" };

  it("extrai tokens", () => {
    expect(tokensDeMencao("oi @Ana e @ana.silva")).toEqual(["ana", "ana.silva"]);
  });

  it("casa and-mail, local-part and first name", () => {
    expect(mencaoAtingeUsuario("fala @ana.silva@clinica.com", user)).toBe(true);
    expect(mencaoAtingeUsuario("fala @ana.silva", user)).toBe(true);
    expect(mencaoAtingeUsuario("fala @Ana", user)).toBe(true);
    expect(mencaoAtingeUsuario("sem menção", user)).toBe(false);
  });
});

describe("mençãthe estrutural", () => {
  const ana = { id: "2f9c1d80-0000-4000-8000-000000000001", email: "ana@clinica.com", full_name: "Ana Lima" };
  const otherAna = {
    id: "2f9c1d80-0000-4000-8000-000000000002",
    email: "souza@clinica.com",
    full_name: "Ana Souza",
  };

  it("monta the token with name and id", () => {
    expect(montarMencao({ id: ana.id, nome: "Ana Lima" })).toBe(`@[Ana Lima](mencao:${ana.id})`);
  });

  it("lê the ids of the corpo, without repetir and in minúsculas", () => {
    const token = montarMencao({ id: ana.id.toUpperCase(), nome: "Ana Lima" });
    expect(idsDeMencaoEstrutural(`oi ${token} e ${token}`)).toEqual([ana.id]);
    expect(idsDeMencaoEstrutural("nota sem menção")).toEqual([]);
  });

  it("atinge the id of the token and SÓ ele — the colega of same first name nãthe leva", () => {
    const body = `Fala com ${montarMencao({ id: ana.id, nome: "Ana Lima" })} sobre o orçamento`;
    expect(mencaoAtingeUsuario(body, ana)).toBe(true);
    expect(mencaoAtingeUsuario(body, otherAna)).toBe(false);
  });

  it("nãthe atinge quem só tem the name parecido with the of the token", () => {
    // O token nomeia "Ana Lima"; quem tem id diferente não é alcançado, mesmo

    const body = montarMencao({ id: ana.id, nome: "Ana Souza" });
    expect(mencaoAtingeUsuario(body, otherAna)).toBe(false);
  });

  it("the corpo legível mostra the name, NEVER the token", () => {
    const body = `oi ${montarMencao({ id: ana.id, nome: "Ana Lima" })} e @marcos`;
    expect(textoLegivelDeMencao(body)).toBe("oi @Ana Lima e @marcos");
    expect(textoLegivelDeMencao("nota sem menção")).toBe("nota sem menção");
    expect(textoLegivelDeMencao(body)).not.toContain("mencao:");
  });

  it("parte the corpo without perder the byte and with the mençãthe separada", () => {
    const token = montarMencao({ id: ana.id, nome: "Ana Lima" });
    const body = `fala com ${token} depois`;
    const parts = partesDoCorpo(body);

    expect(parts.map((p) => p.texto).join("")).toBe(body.replace(token, ""));
    expect(parts.find((p) => p.mencao)?.mencao).toEqual({ id: ana.id, nome: "Ana Lima" });
    expect(partesDoCorpo("nota sem menção")).toEqual([{ texto: "nota sem menção", mencao: null }]);
  });
});

describe("embutirMencoes", () => {
  const ana = { id: "id-da-ana", nome: "Ana Lima" };
  const carlos = { id: "id-do-carlos", nome: "Carlos Dias" };

  it("troca the name escolhido by the token with the id", () => {
    expect(embutirMencoes("fala com @Ana Lima sobre o orçamento", [ana])).toBe(
      "fala com @[Ana Lima](mencao:id-da-ana) sobre o orçamento",
    );
  });

  it("escolhe duas pessoas → dois tokens, the of each", () => {
    const output = embutirMencoes("@Ana Lima e @Carlos Dias", [ana, carlos]);
    expect(output).toContain(`@[Ana Lima](mencao:${ana.id})`);
    expect(output).toContain(`@[Carlos Dias](mencao:${carlos.id})`);
  });

  it("name contido in outro: escolher Ana before of Ana Lima nãthe põand the token of the Ana in cima of the Ana Lima", () => {


    const onlyAna = { id: "id-da-outra-ana", nome: "Ana" };
    const output = embutirMencoes("@Ana Lima falou com @Ana", [onlyAna, ana]);
    expect(output).toBe(`@[Ana Lima](mencao:${ana.id}) falou com @[Ana](mencao:${onlyAna.id})`);
    expect(tokensDeMencao(output)).toEqual([]);
  });

  it("the MESMA pessoa escolhida duas vezes vira duas menções", () => {
    const output = embutirMencoes("@Ana Lima fala com @Ana Lima", [ana, ana]);
    expect(output.match(/mencao:id-da-ana/g)).toHaveLength(2);
  });

  it("name continuado à mãthe: writes quem foi ESCOLHIDO and deixa the resto how texto", () => {
    const output = embutirMencoes("oi @Ana Lima Silva", [ana]);
    expect(output).toBe("oi @[Ana Lima](mencao:id-da-ana) Silva");
    expect(textoLegivelDeMencao(output)).toBe("oi @Ana Lima Silva");
  });

  it("nãthe encosta in name that só começthe igual: @Ana Lima123 stays intocado", () => {
    expect(embutirMencoes("oi @Ana Lima123", [ana])).toBe("oi @Ana Lima123");
  });

  it("nãthe muda nada num segundo passe (idempotente)", () => {
    const oneTime = embutirMencoes("fala @Ana Lima", [ana]);
    expect(embutirMencoes(oneTime, [ana])).toBe(oneTime);
  });

  it("quem apagou the name nãthe ganha token none", () => {
    expect(embutirMencoes("fala com Ana de novo", [ana])).toBe("fala com Ana de novo");
    expect(embutirMencoes("", [ana])).toBe("");
    expect(embutirMencoes("fala @Ana Lima", [])).toBe("fala @Ana Lima");
  });

  it("name with caractere of regex nãthe vira error: Ana (HQ) casa literal", () => {
    const hero = { id: "id-heroi", nome: "Ana (HQ)" };
    expect(embutirMencoes("oi @Ana (HQ)", [hero])).toBe("oi @[Ana (HQ)](mencao:id-heroi)");
  });
});

describe("podarMencoes", () => {
  const ana1 = { id: "id-ana-1", nome: "Ana Lima" };
  const ana2 = { id: "id-ana-2", nome: "Ana Lima" };
  const carlos = { id: "id-carlos", nome: "Carlos Dias" };

  it("name continues in the texto: the escolha stays", () => {
    expect(podarMencoes("fala com @Ana Lima sobre o orçamento", [ana1])).toEqual([ana1]);
  });

  it("the name menor apagado nãthe sobrevive dentro of the escolha of name maior", () => {
    const onlyAna = { id: "id-so-ana", nome: "Ana" };
    expect(podarMencoes("fala com @Ana Lima", [onlyAna, ana1])).toEqual([ana1]);
    expect(podarMencoes("fala com @Ana Lima", [ana1, onlyAna])).toEqual([ana1]);
  });

  it("nomes contidos with ocorrências próprias conservam the ordem and the referências", () => {
    const onlyAna = { id: "id-so-ana", nome: "Ana" };
    const list = [onlyAna, ana1];
    expect(podarMencoes("@Ana Lima falou com @Ana", list)).toBe(list);
    expect(podarMencoes("@Ana falou com @Ana Lima", list)).toBe(list);
  });

  it("the precedência of the name maior também counts with caixa diferente and metacaracteres", () => {
    const smallest = { id: "menor", nome: "Ana (HQ)" };
    const largest = { id: "maior", nome: "Ana (HQ) Lima" };
    expect(podarMencoes("@ANA (HQ) LIMA", [smallest, largest])).toEqual([largest]);
  });

  it("apagou the name: the escolha leaves", () => {
    expect(podarMencoes("fala com ", [ana1])).toEqual([]);
    expect(podarMencoes("", [ana1])).toEqual([]);
  });

  it("the régua é the MESMA of the embutir: `@Ana Lima123` nãthe segura the escolha", () => {


    expect(podarMencoes("oi @Ana Lima123", [ana1])).toEqual([]);
    expect(embutirMencoes("oi @Ana Lima123", [ana1])).toBe("oi @Ana Lima123");
  });

  it("escolha without name nãthe segura nada", () => {
    expect(podarMencoes("@xyz", [{ id: "u-1", nome: "   " }])).toEqual([]);
  });

  it("ediçãwhat deixa the texto without none mençãthe derruba all", () => {
    expect(podarMencoes("fala com ", [ana1, carlos])).toEqual([]);
  });

  it("só the escolha cujo name sumiu leaves — the outra stays", () => {
    expect(podarMencoes("fala com @Carlos Dias", [ana1, carlos])).toEqual([carlos]);
  });

  it("duas ocorrências legítimas: the duas escolhas ficam (the pareamento é of the embutir)", () => {
    expect(podarMencoes("@Ana Lima e @Ana Lima", [ana1, ana2])).toEqual([ana1, ana2]);
  });

  it("mesma referência when nada saiu — the setState by tecla nãthe re-renderiza à toa", () => {
    const list = [ana1];
    expect(podarMencoes("fala com @Ana Lima", list)).toBe(list);
  });
});

describe("podarMencoesDaEdicao", () => {
  const ana1 = { id: "id-ana-1", nome: "Ana Lima" };
  const ana2 = { id: "id-ana-2", nome: "Ana Lima" };
  const carlos = { id: "id-carlos", nome: "Carlos Dias" };

  it("apagar the PRIMEIRA of duas ocorrências homônimas: sobra the escolha of the DIREITA, in the posiçãthe nova", () => {
    const before = "fala com @Ana Lima e @Ana Lima sobre";
    const after = "fala com e @Ana Lima sobre";

    const list = [
      { ...ana1, inicio: 9 },
      { ...ana2, inicio: 21 },
    ];

    expect(podarMencoesDaEdicao(before, after, list)).toEqual([{ ...ana2, inicio: 11 }]);
  });

  it("and the writesçãthe usa essa escolha: the token that leaves é the of the pessoa that ficou", () => {
    const before = "fala com @Ana Lima e @Ana Lima";
    const after = "fala com e @Ana Lima";
    const list = [
      { ...ana1, inicio: 9 },
      { ...ana2, inicio: 21 },
    ];
    const remaining = podarMencoesDaEdicao(before, after, list);

    expect(embutirMencoes(after, remaining)).toBe("fala com e @[Ana Lima](mencao:id-ana-2)");
  });

  it("apagar the mençãthe inteira tira the pessoa of the lista", () => {
    const before = "fala com @Ana Lima e @Carlos Dias";
    const after = "fala com e @Carlos Dias";
    const list = [
      { ...ana1, inicio: 9 },
      { ...carlos, inicio: 21 },
    ];

    expect(podarMencoesDaEdicao(before, after, list)).toEqual([{ ...carlos, inicio: 11 }]);
  });

  it("digitar before of the mençãthe desloca the posiçãthe — the escolha nãthe if perde", () => {
    const list = [{ ...ana1, inicio: 9 }];
    expect(podarMencoesDaEdicao("fala com @Ana Lima", "oi, fala com @Ana Lima", list)).toEqual([
      { ...ana1, inicio: 13 },
    ]);
  });

  it("digitar after of the mençãthe nãthe mexe in nada (mesma referência)", () => {
    const list = [{ ...ana1, inicio: 9 }];
    expect(podarMencoesDaEdicao("fala com @Ana Lima", "fala com @Ana Lima sobre", list)).toBe(list);
  });

  it("escolha without posiçãthe continues decidida by the presençthe of the rótulo", () => {
    expect(podarMencoesDaEdicao("fala com @Ana Lima", "fala com ", [ana1])).toEqual([]);
    expect(podarMencoesDaEdicao("fala com @Ana Lima", "fala com @Ana Lima!", [ana1])).toEqual([ana1]);
  });

  it("the posiçãthe respeita the mesma fronteira of the rótulo: `@Ana Lima123` nãthe segura nem writes the escolha", () => {

    const list = [{ ...ana1, inicio: 0 }];
    expect(podarMencoesDaEdicao("@Ana Lima ", "@Ana Lima123", list)).toEqual([]);
    expect(embutirMencoes("@Ana Lima123", list)).toBe("@Ana Lima123");
  });

  it("the posiçãthe decide the pareamento: duas homônimas, the ordem of escolha é the of the texto", () => {


    const list = [
      { ...ana2, inicio: 21 },
      { ...ana1, inicio: 9 },
    ];
    expect(embutirMencoes("@Ana Lima e @Ana Lima", list)).toBe(
      "@[Ana Lima](mencao:id-ana-1) e @[Ana Lima](mencao:id-ana-2)",
    );
  });
});
