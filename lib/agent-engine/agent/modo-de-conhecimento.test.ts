import { describe, expect, it } from "vitest";

import {
  DEFAULT_KNOWLEDGE_MODE,
  applyKnowledgeToolsGate,
  readKnowledgeMode,
  effectiveKnowledgeMode,
  planTurnKnowledge,
} from "./modo-de-conhecimento";


function tools() {
  return { search_knowledge: {}, ler_documento: {}, send_message: {} } as Record<string, unknown>;
}

const IDS = ["11111111-1111-4111-8111-111111111111"];

describe("config reading", () => {
  it("absent, null or unknown vocabulary falls back to `busca`", () => {
    expect(DEFAULT_KNOWLEDGE_MODE).toBe("busca");
    expect(readKnowledgeMode(undefined)).toBe("busca");
    expect(readKnowledgeMode(null)).toBe("busca");
    expect(readKnowledgeMode({})).toBe("busca");
    expect(readKnowledgeMode({ knowledge_mode: "LEITURA_DIRETA" })).toBe("busca");
    expect(readKnowledgeMode({ knowledge_mode: "leitura_direta" })).toBe("leitura_direta");
  });
});

describe("regression: `busca` is TODAY'S turn", () => {
  it("materials list builds search_knowledge and NOT ler_documento", () => {
    const toolsOfTurn = tools();
    applyKnowledgeToolsGate(toolsOfTurn, {
      modo: "busca",
      knowledgeSourceIds: IDS,
      activeKbVersionId: null,
    });
    expect(Object.keys(toolsOfTurn)).toEqual(["search_knowledge", "send_message"]);
  });

  it("legacy pointer alone retains search_knowledge", () => {
    const toolsOfTurnLocal = tools();
    applyKnowledgeToolsGate(toolsOfTurnLocal, {
      modo: "busca",
      knowledgeSourceIds: [],
      activeKbVersionId: "kb-v1",
    });
    expect(toolsOfTurnLocal.search_knowledge).toBeDefined();
    expect(toolsOfTurnLocal.ler_documento).toBeUndefined();
  });

  it("neither list NOR pointer removes search_knowledge, the existing gate", () => {
    const toolsOfTurnLocal2 = tools();
    applyKnowledgeToolsGate(toolsOfTurnLocal2, {
      modo: "busca",
      knowledgeSourceIds: [],
      activeKbVersionId: null,
    });
    expect(toolsOfTurnLocal2.search_knowledge).toBeUndefined();
    expect(toolsOfTurnLocal2.ler_documento).toBeUndefined();
    expect(toolsOfTurnLocal2.send_message).toBeDefined();
  });
});

describe("leitura_direta: index + ler_documento, without search", () => {
  it("injects index and builds ler_documento; search_knowledge is NOT included", () => {
    const plan = planTurnKnowledge({
      modo: "leitura_direta",
      knowledgeSourceIds: IDS,
      activeKbVersionId: null,
    });
    expect(plan).toEqual({
      modo: "leitura_direta",
      injetaIndice: true,
      montaLeitura: true,
      montaBusca: false,
    });

    const toolsOfTurnLocal3 = tools();
    applyKnowledgeToolsGate(toolsOfTurnLocal3, {
      modo: "leitura_direta",
      knowledgeSourceIds: IDS,
      activeKbVersionId: null,
    });
    expect(Object.keys(toolsOfTurnLocal3)).toEqual(["ler_documento", "send_message"]);
  });

  it("no materials list falls back to `busca`, retaining a tool", () => {
    const ctx = {
      modo: "leitura_direta" as const,
      knowledgeSourceIds: [],
      activeKbVersionId: "kb-v1",
    };
    expect(effectiveKnowledgeMode(ctx)).toBe("busca");
    const planLocal = planTurnKnowledge(ctx);
    expect(planLocal.injetaIndice).toBe(false);
    expect(planLocal.montaBusca).toBe(true);
    expect(planLocal.montaLeitura).toBe(false);
  });

  it("an agent without materials gets neither index nor tool", () => {
    const planLocal2 = planTurnKnowledge({
      modo: "leitura_direta",
      knowledgeSourceIds: [],
      activeKbVersionId: null,
    });
    expect(planLocal2).toEqual({
      modo: "busca",
      injetaIndice: false,
      montaLeitura: false,
      montaBusca: false,
    });
  });
});
