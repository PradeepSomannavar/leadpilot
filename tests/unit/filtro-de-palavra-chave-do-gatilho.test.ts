import { describe, expect, it } from "vitest";

import {
  corpoTemTexto,
  lerFiltroDePalavraChave,
  turnoDisparaNaPalavraChave,
  turnoDisparaNasMensagens,
} from "@/lib/agent-engine/agent/palavra-chave-do-gatilho";

/** Shape that `TriggerEditor` writes (via `lib/ai/agents/validation.ts`). */
const triggerWith = (keywordRegex: unknown) => ({
  events: ["message"],
  filters: { ignore_groups: true, ignore_self: true, keyword_regex: keywordRegex },
});

describe("lerFiltroDePalavraChave", () => {
  it("reads the regex recorded in the published version, case insensitive", () => {
    const filter = lerFiltroDePalavraChave(triggerWith("orçamento|pedido"));
    expect(filter).not.toBeNull();
    expect(filter?.test("quero um orçamento")).toBe(true);
    expect(filter?.test("Tem PEDIDO em aberto?")).toBe(true);
  });

  it("without keyword_regex filled in it is without filter (the agent enters everything)", () => {
    expect(lerFiltroDePalavraChave(triggerWith(null))).toBeNull();
    expect(lerFiltroDePalavraChave(triggerWith(""))).toBeNull();
    expect(lerFiltroDePalavraChave(triggerWith("   "))).toBeNull();
    expect(lerFiltroDePalavraChave({ events: ["message"], filters: {} })).toBeNull();
    expect(lerFiltroDePalavraChave({ events: ["message"] })).toBeNull();
    expect(lerFiltroDePalavraChave(null)).toBeNull();
    expect(lerFiltroDePalavraChave("orçamento")).toBeNull();
  });

  it("OPEN FAIL in malformed regex — never becomes a gag", () => {
    expect(lerFiltroDePalavraChave(triggerWith("["))).toBeNull();
    expect(lerFiltroDePalavraChave(triggerWith("(orçamento"))).toBeNull();
    expect(lerFiltroDePalavraChave(triggerWith(42))).toBeNull();
    expect(lerFiltroDePalavraChave(triggerWith({}))).toBeNull();
  });
});

describe("turnoDisparaNaPalavraChave", () => {
  const filter = lerFiltroDePalavraChave(triggerWith("orçamento|pedido"));

  it("message WITH the keyword triggers the turn", () => {
    expect(turnoDisparaNaPalavraChave(filter, "quero um orçamento")).toBe(true);
    expect(turnoDisparaNaPalavraChave(filter, "Tem pedido em aberto?")).toBe(true);
  });

  it("message WITHOUT the keyword does not trigger the turn", () => {
    expect(turnoDisparaNaPalavraChave(filter, "oi, bom dia")).toBe(false);
    expect(turnoDisparaNaPalavraChave(filter, "camiseta azul, tamanho M")).toBe(false);
  });

  it("without a keyword filled in, it always fires (backwards compatible)", () => {
    expect(turnoDisparaNaPalavraChave(null, "oi, bom dia")).toBe(true);
    expect(turnoDisparaNaPalavraChave(null, "")).toBe(true);
    expect(turnoDisparaNaPalavraChave(null, null)).toBe(true);
  });

  it("body without text (media without caption/transcription) failure OPEN — triggers", () => {
    expect(turnoDisparaNaPalavraChave(filter, null)).toBe(true);
  });

  it("MEDIA arrives as `[audio]`/`[image]`, not null — and also fails OPEN", () => {
    for (const marcador of ["[audio]", "[image]", "[document]", "[video]"]) {
      expect(turnoDisparaNaPalavraChave(filter, marcador), marcador).toBe(true);
    }
  });

  it("COM derived media is judged by transcribed text (the router ruler)", () => {
    const transcribed =
      "[Mídia do cliente: ele enviou um áudio e o sistema já processou o conteúdo pra você.]\n" +
      "Conteúdo: oi, tudo bem?";
    expect(turnoDisparaNaPalavraChave(filter, transcribed)).toBe(false);
    expect(corpoTemTexto(transcribed)).toBe(true);
  });

  it("empty body/whitespace is 'no text' — nothing to match is not 'not matched'", () => {
    expect(turnoDisparaNaPalavraChave(filter, "")).toBe(true);
    expect(turnoDisparaNaPalavraChave(filter, "   ")).toBe(true);
  });
});

describe("corpoTemTexto", () => {
  it("people's text has text", () => {
    expect(corpoTemTexto("quero um orçamento")).toBe(true);
    expect(corpoTemTexto("  [audio] do cliente falando de preço")).toBe(true);
  });

  it("null, empty, whitespace and media marker do not have", () => {
    expect(corpoTemTexto(null)).toBe(false);
    expect(corpoTemTexto("")).toBe(false);
    expect(corpoTemTexto(" \n ")).toBe(false);
    expect(corpoTemTexto("[audio]")).toBe(false);
    expect(corpoTemTexto("[IMAGE]")).toBe(false);
    expect(corpoTemTexto(" [audio] ")).toBe(false);
  });
});

describe("shiftDisparaNasMensagens — the RAJADA is judged by the group (#2696, point 3)", () => {
  const filter = lerFiltroDePalavraChave(triggerWith("orçamento|pedido"));

  it("'hi' + 'I want a quote' enters: the drain coalesces the 2nd one into the 1st job", () => {


    expect(turnoDisparaNaPalavraChave(filter, "oi")).toBe(false);
    expect(turnoDisparaNasMensagens(filter, ["oi", "quero um orçamento"])).toBe(true);
  });

  it("no message from burst home ⇒ does not enter", () => {
    expect(turnoDisparaNasMensagens(filter, ["oi", "camiseta azul, tamanho M"])).toBe(false);
  });

  it("media without text in any burst message fails OPEN", () => {


    expect(turnoDisparaNasMensagens(filter, ["camiseta azul", "[audio]"])).toBe(true);
  });

  it("empty list (nothing to judge) OPEN failure and no filter always enters", () => {
    expect(turnoDisparaNasMensagens(filter, [])).toBe(true);
    expect(turnoDisparaNasMensagens(null, ["oi"])).toBe(true);
  });
});
