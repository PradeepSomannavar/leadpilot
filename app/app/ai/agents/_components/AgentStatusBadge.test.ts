import { describe, it, expect } from "vitest";

import { deriveAgentStatus } from "./AgentStatusBadge";
import type { AgentRow } from "@/hooks/ai/useAgent";

const base = {
  id: "a", organization_id: "o", name: "Atendente IA", description: null,
  model: "anthropic/claude-sonnet-4-6", system_prompt: "oi", is_active: true,
  is_default: true, kind: "rag_bot", priority: 0, published_version_id: null,
  archived_at: null, config: {}, guardrails: {}, active_kb_version_id: null,
  created_at: "", updated_at: "",
} as unknown as AgentRow;

describe("deriveAgentStatus", () => {
  it("mcp_agent sem versão publicada é RASCUNHO — a config dele vive na versão", () => {
    expect(deriveAgentStatus({ ...base, kind: "mcp_agent", published_version_id: null } as AgentRow)).toBe("draft");
  });

  it("rag_bot legado ATIVO e sem versão é RASCUNHO — precisa de publicação para voltar a atender", () => {
    expect(deriveAgentStatus({ ...base, is_active: true, published_version_id: null })).toBe("draft");
  });

  it("rag_bot legado DESATIVADO e sem versão é RASCUNHO", () => {
    expect(deriveAgentStatus({ ...base, is_active: false, published_version_id: null })).toBe("draft");
  });

  it("com versão publicada e ativo é PUBLICADO", () => {
    expect(deriveAgentStatus({ ...base, published_version_id: "v1" } as AgentRow)).toBe("published");
  });

  it("com versão publicada é PUBLICADO mesmo com is_active false — em QUALQUER kind", () => {
    expect(
      deriveAgentStatus({ ...base, published_version_id: "v1", is_active: false } as AgentRow),
    ).toBe("published");
    expect(
      deriveAgentStatus({
        ...base,
        kind: "mcp_agent",
        published_version_id: "v1",
        is_active: false,
      } as AgentRow),
    ).toBe("published");
  });

  it("arquivado vence tudo", () => {
    expect(deriveAgentStatus({ ...base, archived_at: "2026-01-01", published_version_id: "v1" } as AgentRow)).toBe("archived");
  });
});
