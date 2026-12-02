import { describe, expect, it } from "vitest";

import { entradaDoInboxDeclarada } from "./entrada-do-inbox";

const STAGE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("entradaDoInboxDeclarada", () => {
  it("no settings, missing key or garbage: unchanged behavior", () => {
    for (const settings of [
      null,
      undefined,
      {},
      { entrada_do_inbox: null },
      { entrada_do_inbox: "ligado" },
      { entrada_do_inbox: { ativa: "sim", stage_id: STAGE } },
      { entrada_do_inbox: { stage_id: STAGE } },
    ]) {
      expect(entradaDoInboxDeclarada(settings), JSON.stringify(settings)).toEqual({
        ativa: false,
        stage_id: null,
      });
    }
  });

  it("only explicit `true` enables", () => {
    expect(entradaDoInboxDeclarada({ entrada_do_inbox: { ativa: true, stage_id: STAGE } })).toEqual({
      ativa: true,
      stage_id: STAGE,
    });
    expect(entradaDoInboxDeclarada({ entrada_do_inbox: { ativa: false, stage_id: STAGE } })).toEqual({
      ativa: false,
      stage_id: STAGE,
    });
  });

  it("remembered stage survives disabled setting: re-enabling needs no reselection", () => {
    expect(entradaDoInboxDeclarada({ entrada_do_inbox: { ativa: false, stage_id: STAGE } }).stage_id).toBe(
      STAGE,
    );
  });

  it("enabled without stage points nowhere; blank stage removes block", () => {
    expect(entradaDoInboxDeclarada({ entrada_do_inbox: { ativa: true } })).toEqual({
      ativa: true,
      stage_id: null,
    });
    expect(entradaDoInboxDeclarada({ entrada_do_inbox: { ativa: true, stage_id: "" } })).toEqual({
      ativa: false,
      stage_id: null,
    });
    expect(
      entradaDoInboxDeclarada({ entrada_do_inbox: { ativa: true, stage_id: "primeira" } }),
    ).toEqual({ ativa: false, stage_id: null });
  });
});
