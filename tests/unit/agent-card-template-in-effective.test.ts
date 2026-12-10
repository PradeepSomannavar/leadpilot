import { describe, expect, it } from "vitest";

import { activeTemplate } from "@/app/app/ai/agents/_components/AgentCard";
import type { AgentRow } from "@/hooks/ai/useAgent";

function agent(over: Partial<AgentRow>): AgentRow {
  return {
    id: "a1",
    organization_id: "org-1",
    name: "Agent",
    description: null,
    model: "claude-sonnet-4-6",
    system_prompt: "instruções",
    is_active: true,
    is_default: false,
    config: {},
    guardrails: [],
    active_kb_version_id: null,
    kind: "mcp_agent",
    published_version_id: null,
    archived_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  } as AgentRow;
}

describe("model shown on the agent card", () => {
  it("does not repeat the model in place of the provider", () => {

    expect(activeTemplate(agent({ model: "claude-sonnet-4-6" }))).toBe("claude-sonnet-4-6");
  });

  it("shows the model of the PUBLISHED version, not the one in the registration", () => {


    const a = agent({
      model: "claude-sonnet-4-6",
      published_version_id: "v7",
      versao_publicada: { provider: "anthropic", model: "claude-sonnet-5" },
    });
    expect(activeTemplate(a)).toBe("anthropic · claude-sonnet-5");
  });

  it("maintains provider · model for legacy rag_bot, where column is the source", () => {
    const a = agent({ kind: "rag_bot", model: "anthropic/claude-sonnet-4-6" });
    expect(activeTemplate(a)).toBe("anthropic · claude-sonnet-4-6");
  });

  it("an agent with no model does not invent one", () => {
    expect(activeTemplate(agent({ model: "" }))).toBe("—");
  });
});
