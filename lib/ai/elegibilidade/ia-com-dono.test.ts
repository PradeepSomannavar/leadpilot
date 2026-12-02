import { describe, expect, it } from "vitest";

import {
  CHAVE_DA_IA_COM_DONO,
  donoHumanoVetaIA,
  lerModoIaComDono,
  metadataComModoIaComDono,
  modoProtegeODono,
} from "./ia-com-dono";

describe("lerModoIaComDono", () => {
  it("only boolean `true` enables", () => {
    expect(lerModoIaComDono({ [CHAVE_DA_IA_COM_DONO]: true })).toBe(true);
  });

  it.each([
    ["false", { [CHAVE_DA_IA_COM_DONO]: false }],
    ["string 'true'", { [CHAVE_DA_IA_COM_DONO]: "true" }],
    ["número 1", { [CHAVE_DA_IA_COM_DONO]: 1 }],
    ["objeto", { [CHAVE_DA_IA_COM_DONO]: { ligado: true } }],
    ["chave ausente", { handoff_tecnico: {} }],
    ["null", null],
    ["undefined", undefined],
    ["array", [true]],
    ["string solta", "ai_com_dono"],
    ["número solto", 1],
  ])("%s does not enable", (_name, metadata) => {
    expect(lerModoIaComDono(metadata)).toBe(false);
  });
});

describe("metadataComModoIaComDono", () => {
  it("enabling preserves the rest of jsonb", () => {
    expect(metadataComModoIaComDono({ handoff_tecnico: { chamado: "T-1" } }, true)).toEqual({
      handoff_tecnico: { chamado: "T-1" },
      ai_com_dono: true,
    });
  });

  it("disabling REMOVES the key rather than storing false", () => {
    const after = metadataComModoIaComDono({ ai_com_dono: true, outra: 1 }, false);
    expect(after).toEqual({ outra: 1 });
    expect(CHAVE_DA_IA_COM_DONO in after).toBe(false);
  });

  it("disabling on garbage returns an empty object without throwing", () => {
    expect(metadataComModoIaComDono(null, false)).toEqual({});
    expect(metadataComModoIaComDono("lixo", false)).toEqual({});
    expect(metadataComModoIaComDono([1, 2], false)).toEqual({});
  });

  it("does not MUTATE the input object", () => {
    const before = { ai_com_dono: true, outra: 1 };
    const copy = { ...before };
    metadataComModoIaComDono(before, false);
    expect(before).toEqual(copy);
  });
});

describe("donoHumanoVetaIA", () => {
  it("human owner without mode vetoes (existing behavior)", () => {
    expect(donoHumanoVetaIA({ assigneeKind: "user", iaComDono: false })).toBe(true);
  });

  it("human owner WITH mode does not veto", () => {
    expect(donoHumanoVetaIA({ assigneeKind: "user", iaComDono: true })).toBe(false);
  });

  it("other assignee_kind values remain unaffected by the mode", () => {
    expect(donoHumanoVetaIA({ assigneeKind: "ai", iaComDono: false })).toBe(false);
    expect(donoHumanoVetaIA({ assigneeKind: null, iaComDono: false })).toBe(false);
    expect(donoHumanoVetaIA({ assigneeKind: "ai", iaComDono: true })).toBe(false);
  });
});

describe("modoProtegeODono", () => {
  it("requires BOTH enabled mode and owner", () => {
    expect(modoProtegeODono({ metadata: { ai_com_dono: true }, assignedToUserId: "u1" })).toBe(true);
    expect(modoProtegeODono({ metadata: { ai_com_dono: true }, assignedToUserId: null })).toBe(false);
    expect(modoProtegeODono({ metadata: {}, assignedToUserId: "u1" })).toBe(false);
    expect(modoProtegeODono({ metadata: null, assignedToUserId: "u1" })).toBe(false);
  });
});
