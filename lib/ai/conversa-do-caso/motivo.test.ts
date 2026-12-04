import { describe, expect, it } from "vitest";

import {
  LlmBudgetExceededError,
  LlmModelNotEnabledError,
  LlmNotConfiguredError,
  LlmProviderUnknownError,
} from "@/lib/agent-engine/edge/llm/run-model-call";

import { motivoDaConversaDoCaso } from "./motivo";

describe("motivoDaConversaDoCaso", () => {
  it("without an AI provider, code and phrase explain WHERE to configure it", () => {
    const m = motivoDaConversaDoCaso(new LlmNotConfiguredError());
    expect(m.codigo).toBe("llm_not_configured");
    expect(m.texto).toContain("AI › Providers");
    expect(m.acionavel).toBe(true);
  });

  it("exhausted budget has its own code, not try again", () => {


    const m = motivoDaConversaDoCaso(new LlmBudgetExceededError());
    expect(m.codigo).toBe("orcamento_esgotado");
    expect(m.texto).toContain("Adjust it in AI Usage › Budget.");
  });

  it("a disabled model and unknown provider use the SAME code", () => {


    expect(motivoDaConversaDoCaso(new LlmModelNotEnabledError("gpt-9")).codigo).toBe(
      "modelo_indisponivel",
    );
    expect(motivoDaConversaDoCaso(new LlmProviderUnknownError("acme")).codigo).toBe(
      "modelo_indisponivel",
    );
  });

  it("unknown errors use the generic message, which states the ACTION", () => {
    const m = motivoDaConversaDoCaso(new Error("ECONNRESET"));
    expect(m.codigo).toBe("case_chat_unavailable");
    expect(m.acionavel).toBe(false);


    expect(m.texto).toContain("Try again; if it keeps happening, send this code to whoever installed the system.");
  });

  it("non-Error values also use the generic message without crashing", () => {
    expect(motivoDaConversaDoCaso(undefined).codigo).toBe("case_chat_unavailable");
    expect(motivoDaConversaDoCaso("boom").codigo).toBe("case_chat_unavailable");
  });
});
