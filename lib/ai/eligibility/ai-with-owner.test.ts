import { describe, expect, it } from "vitest";

import {
  AI_WITH_OWNER_KEY,
  doesHumanOwnerBlockAi,
  readAiWithOwnerMode,
  metadataWithAiWithOwnerMode,
  doesModeProtectOwner,
} from "./ai-with-owner";

describe("lerModoIaComDono", () => {
  it("only boolean `true` enables", () => {
    expect(readAiWithOwnerMode({ [AI_WITH_OWNER_KEY]: true })).toBe(true);
  });

  it.each([
    ["false", { [AI_WITH_OWNER_KEY]: false }],
    ["string 'true'", { [AI_WITH_OWNER_KEY]: "true" }],
    ["número 1", { [AI_WITH_OWNER_KEY]: 1 }],
    ["objeto", { [AI_WITH_OWNER_KEY]: { ligado: true } }],
    ["chave ausente", { handoff_tecnico: {} }],
    ["null", null],
    ["undefined", undefined],
    ["array", [true]],
    ["string solta", "ai_com_dono"],
    ["número solto", 1],
  ])("%s does not enable", (_name, metadata) => {
    expect(readAiWithOwnerMode(metadata)).toBe(false);
  });
});

describe("metadataComModoIaComDono", () => {
  it("enabling preserves the rest of jsonb", () => {
    expect(metadataWithAiWithOwnerMode({ handoff_tecnico: { chamado: "T-1" } }, true)).toEqual({
      handoff_tecnico: { chamado: "T-1" },
      ai_com_dono: true,
    });
  });

  it("disabling REMOVES the key rather than storing false", () => {
    const after = metadataWithAiWithOwnerMode({ ai_com_dono: true, outra: 1 }, false);
    expect(after).toEqual({ outra: 1 });
    expect(AI_WITH_OWNER_KEY in after).toBe(false);
  });

  it("disabling on garbage returns an empty object without throwing", () => {
    expect(metadataWithAiWithOwnerMode(null, false)).toEqual({});
    expect(metadataWithAiWithOwnerMode("lixo", false)).toEqual({});
    expect(metadataWithAiWithOwnerMode([1, 2], false)).toEqual({});
  });

  it("does not MUTATE the input object", () => {
    const before = { ai_com_dono: true, outra: 1 };
    const copy = { ...before };
    metadataWithAiWithOwnerMode(before, false);
    expect(before).toEqual(copy);
  });
});

describe("donoHumanoVetaIA", () => {
  it("human owner without mode vetoes (existing behavior)", () => {
    expect(doesHumanOwnerBlockAi({ assigneeKind: "user", iaComDono: false })).toBe(true);
  });

  it("human owner WITH mode does not veto", () => {
    expect(doesHumanOwnerBlockAi({ assigneeKind: "user", iaComDono: true })).toBe(false);
  });

  it("other assignee_kind values remain unaffected by the mode", () => {
    expect(doesHumanOwnerBlockAi({ assigneeKind: "ai", iaComDono: false })).toBe(false);
    expect(doesHumanOwnerBlockAi({ assigneeKind: null, iaComDono: false })).toBe(false);
    expect(doesHumanOwnerBlockAi({ assigneeKind: "ai", iaComDono: true })).toBe(false);
  });
});

describe("modoProtegeODono", () => {
  it("requires BOTH enabled mode and owner", () => {
    expect(doesModeProtectOwner({ metadata: { ai_com_dono: true }, assignedToUserId: "u1" })).toBe(true);
    expect(doesModeProtectOwner({ metadata: { ai_com_dono: true }, assignedToUserId: null })).toBe(false);
    expect(doesModeProtectOwner({ metadata: {}, assignedToUserId: "u1" })).toBe(false);
    expect(doesModeProtectOwner({ metadata: null, assignedToUserId: "u1" })).toBe(false);
  });
});
