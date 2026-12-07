import { describe, expect, it } from "vitest";

import { buildState, initialProvider } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";

const t = (text: string) => text;

describe("initial provider of a versionless agent", () => {
  it("inherits settings.llm.provider from organization", () => {
    const state = buildState({ version: null, t, provedorPadrao: "openai" });
    expect(state.provider).toBe("openai");
  });

  it("without a past provider, anthropic continues to be born", () => {
    expect(initialProvider(undefined)).toBe("anthropic");
    expect(buildState({ version: null, t }).provider).toBe("anthropic");
  });

  it("provider that the selector does not offer falls into anthropic, not blank", () => {
    expect(initialProvider("provedor-que-nao-existe")).toBe("anthropic");
    expect(initialProvider("")).toBe("anthropic");
  });

  it("the existing version continues to command the provider", () => {
    const version = { provider: "google" } as AgentVersionRow;
    const state = buildState({ version: version, t, provedorPadrao: "openai" });
    expect(state.provider).toBe("google");
  });
});
