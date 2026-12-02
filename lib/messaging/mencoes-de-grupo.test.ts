import { describe, expect, it } from "vitest";

import { lerMencoesDeGrupo, textoComMencoesResolvidas } from "./mencoes-de-grupo";

const MARIA = { lid: "75235009282237", phone: null, name: "Maria Exemplo" };
const UNKNOWN = { lid: "99887766554433", phone: null, name: null };

describe("textoComMencoesResolvidas — what the tela mostra", () => {
  it("mençãthe the quem está in the CRM mostra the name", () => {
    expect(textoComMencoesResolvidas("oi @75235009282237, tudo bem?", [MARIA])).toBe(
      "oi @Maria Exemplo, tudo bem?",
    );
  });

  it("mençãthe the unknown continues with the número — comportamento of hoje", () => {
    expect(textoComMencoesResolvidas("oi @99887766554433", [UNKNOWN])).toBe("oi @99887766554433");
  });

  it("the texto cru NÃthe é destruíof the: the funçãthe returns outro texto and the corpo stays with the @lid", () => {
    const raw = "bom dia @75235009282237";
    const displayed = textoComMencoesResolvidas(raw, [MARIA]);
    expect(displayed).toBe("bom dia @Maria Exemplo");

    expect(raw).toBe("bom dia @75235009282237");
  });

  it("mençãthe repetida resolve each ocorrência by the próprio LID, same with the lista fora of ordem", () => {
    const other = { lid: "22222222222222", phone: null, name: "Pedro" };

    const text = "@11111111111111 e @22222222222222 e @11111111111111";
    expect(textoComMencoesResolvidas(text, [other, { lid: "11111111111111", phone: null, name: "João" }])).toBe(
      "@João e @Pedro e @João",
    );
  });

  it("dois contatos chamados 'Joãthe' nãthe trocam: each lid leva the its rótulo", () => {


    const joaoA = { lid: "11111111111111", phone: null, name: "João" };
    const joaoB = { lid: "22222222222222", phone: null, name: "João Pedro" };
    expect(textoComMencoesResolvidas("@22222222222222 e @11111111111111", [joaoA, joaoB])).toBe(
      "@João Pedro e @João",
    );
  });

  it("name that veio with @ and dígitos nãthe é reprocessado (the passada só)", () => {
    const unexpected = { lid: "11111111111111", phone: null, name: "Maria @22222222222222" };
    expect(textoComMencoesResolvidas("@11111111111111", [unexpected])).toBe("@Maria @22222222222222");
  });

  it("CONTROLE: message without mençãthe leaves byte the byte igual", () => {
    const text = "reunião às 14h, @todos — sem menção de contato, 75235009282237 sem arroba";
    expect(textoComMencoesResolvidas(text, [])).toBe(text);

    expect(textoComMencoesResolvidas(text, [UNKNOWN])).toBe(text);
  });

  it("corpo nulo continues nulo", () => {
    expect(textoComMencoesResolvidas(null, [MARIA])).toBeNull();
  });

  it("arroba fora of the faixa of LID (and-mail, name curto) nãthe é tocada", () => {
    const text = "fala com maria@exemplo.com ou com @todos";
    expect(textoComMencoesResolvidas(text, [MARIA])).toBe(text);
  });
});

describe("lerMencoesDeGrupo — the metadata of fora, validado", () => {
  it("lê the lista gravada by the ingest", () => {
    expect(lerMencoesDeGrupo({ mentions: [MARIA, UNKNOWN] })).toEqual([MARIA, UNKNOWN]);
  });

  it("metadata without the chave, of outro tipo or ausente returns lista vazia", () => {
    expect(lerMencoesDeGrupo(null)).toEqual([]);
    expect(lerMencoesDeGrupo(undefined)).toEqual([]);
    expect(lerMencoesDeGrupo("mentions")).toEqual([]);
    expect(lerMencoesDeGrupo({ group_sender: MARIA })).toEqual([]);
    expect(lerMencoesDeGrupo({ mentions: "não é lista" })).toEqual([]);
  });

  it("item fora of the contrato é descartado without derrubar the outros", () => {
    expect(lerMencoesDeGrupo({ mentions: [{ lid: "abc" }, MARIA] })).toEqual([MARIA]);
  });
});
