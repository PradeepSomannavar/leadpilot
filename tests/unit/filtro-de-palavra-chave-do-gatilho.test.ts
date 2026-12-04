import { describe, expect, it } from "vitest";

import {
  bodyHasText,
  readKeywordFilter,
  turnTriggersOnKeyword,
  turnTriggersOnMessages,
} from "@/lib/agent-engine/agent/palavra-chave-do-gatilho";

/** Shape that `TriggerEditor` writes (via `lib/ai/agents/validation.ts`). */
const triggerWith = (keywordRegex: unknown) => ({
  events: ["message"],
  filters: { ignore_groups: true, ignore_self: true, keyword_regex: keywordRegex },
});

describe("readKeywordFilter", () => {
  it("reads the regex recorded in the published version, case insensitive", () => {
    const filter = readKeywordFilter(triggerWith("orçamento|pedido"));
    expect(filter).not.toBeNull();
    expect(filter?.test("quero um orçamento")).toBe(true);
    expect(filter?.test("Tem PEDIDO em aberto?")).toBe(true);
  });

  it("without keyword_regex filled in it is without filter (the agent enters everything)", () => {
    expect(readKeywordFilter(triggerWith(null))).toBeNull();
    expect(readKeywordFilter(triggerWith(""))).toBeNull();
    expect(readKeywordFilter(triggerWith("   "))).toBeNull();
    expect(readKeywordFilter({ events: ["message"], filters: {} })).toBeNull();
    expect(readKeywordFilter({ events: ["message"] })).toBeNull();
    expect(readKeywordFilter(null)).toBeNull();
    expect(readKeywordFilter("orçamento")).toBeNull();
  });

  it("OPEN FAIL in malformed regex — never becomes a gag", () => {
    expect(readKeywordFilter(triggerWith("["))).toBeNull();
    expect(readKeywordFilter(triggerWith("(orçamento"))).toBeNull();
    expect(readKeywordFilter(triggerWith(42))).toBeNull();
    expect(readKeywordFilter(triggerWith({}))).toBeNull();
  });
});

describe("turnTriggersOnKeyword", () => {
  const filter = readKeywordFilter(triggerWith("orçamento|pedido"));

  it("message WITH the keyword triggers the turn", () => {
    expect(turnTriggersOnKeyword(filter, "quero um orçamento")).toBe(true);
    expect(turnTriggersOnKeyword(filter, "Tem pedido em aberto?")).toBe(true);
  });

  it("message WITHOUT the keyword does not trigger the turn", () => {
    expect(turnTriggersOnKeyword(filter, "oi, bom dia")).toBe(false);
    expect(turnTriggersOnKeyword(filter, "camiseta azul, tamanho M")).toBe(false);
  });

  it("without a keyword filled in, it always fires (backwards compatible)", () => {
    expect(turnTriggersOnKeyword(null, "oi, bom dia")).toBe(true);
    expect(turnTriggersOnKeyword(null, "")).toBe(true);
    expect(turnTriggersOnKeyword(null, null)).toBe(true);
  });

  it("body without text (media without caption/transcription) failure OPEN — triggers", () => {
    expect(turnTriggersOnKeyword(filter, null)).toBe(true);
  });

  it("MEDIA arrives as `[audio]`/`[image]`, not null — and also fails OPEN", () => {
    for (const marcador of ["[audio]", "[image]", "[document]", "[video]"]) {
      expect(turnTriggersOnKeyword(filter, marcador), marcador).toBe(true);
    }
  });

  it("COM derived media is judged by transcribed text (the router ruler)", () => {
    const transcribed =
      "[Mídia do cliente: ele enviou um áudio e o sistema já processou o conteúdo pra você.]\n" +
      "Conteúdo: oi, tudo bem?";
    expect(turnTriggersOnKeyword(filter, transcribed)).toBe(false);
    expect(bodyHasText(transcribed)).toBe(true);
  });

  it("empty body/whitespace is 'no text' — nothing to match is not 'not matched'", () => {
    expect(turnTriggersOnKeyword(filter, "")).toBe(true);
    expect(turnTriggersOnKeyword(filter, "   ")).toBe(true);
  });
});

describe("bodyHasText", () => {
  it("people's text has text", () => {
    expect(bodyHasText("quero um orçamento")).toBe(true);
    expect(bodyHasText("  [audio] do cliente falando de preço")).toBe(true);
  });

  it("null, empty, whitespace and media marker do not have", () => {
    expect(bodyHasText(null)).toBe(false);
    expect(bodyHasText("")).toBe(false);
    expect(bodyHasText(" \n ")).toBe(false);
    expect(bodyHasText("[audio]")).toBe(false);
    expect(bodyHasText("[IMAGE]")).toBe(false);
    expect(bodyHasText(" [audio] ")).toBe(false);
  });
});

describe("shiftDisparaNasMensagens — the RAJADA is judged by the group (#2696, point 3)", () => {
  const filter = readKeywordFilter(triggerWith("orçamento|pedido"));

  it("'hi' + 'I want a quote' enters: the drain coalesces the 2nd one into the 1st job", () => {


    expect(turnTriggersOnKeyword(filter, "oi")).toBe(false);
    expect(turnTriggersOnMessages(filter, ["oi", "quero um orçamento"])).toBe(true);
  });

  it("no message from burst home ⇒ does not enter", () => {
    expect(turnTriggersOnMessages(filter, ["oi", "camiseta azul, tamanho M"])).toBe(false);
  });

  it("media without text in any burst message fails OPEN", () => {


    expect(turnTriggersOnMessages(filter, ["camiseta azul", "[audio]"])).toBe(true);
  });

  it("empty list (nothing to judge) OPEN failure and no filter always enters", () => {
    expect(turnTriggersOnMessages(filter, [])).toBe(true);
    expect(turnTriggersOnMessages(null, ["oi"])).toBe(true);
  });
});
