import { describe, expect, it } from "vitest";

import { modeloEmVigor } from "@/app/app/ai/agents/_components/AgentCard";
import type { AgentRow } from "@/hooks/ai/useAgent";

function agente(over: Partial<AgentRow>): AgentRow {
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

describe("modelo mostrado no cartão do agente", () => {
  it("não repete o modelo no lugar do provedor", () => {
    // O defeito literal: sem barra, o `split` devolvia o próprio modelo.
    expect(modeloEmVigor(agente({ model: "claude-sonnet-4-6" }))).toBe("claude-sonnet-4-6");
  });

  it("mostra o modelo da versão PUBLICADA, não o do cadastro", () => {
    // `ai_agents.model` é o valor do cadastro e nunca é atualizado ao publicar.
    // Quem responde no WhatsApp é o da versão.
    const a = agente({
      model: "claude-sonnet-4-6",
      published_version_id: "v7",
      versao_publicada: { provider: "anthropic", model: "claude-sonnet-5" },
    });
    expect(modeloEmVigor(a)).toBe("anthropic · claude-sonnet-5");
  });

  it("mantém provedor · modelo para o rag_bot legado, onde a coluna é a fonte", () => {
    const a = agente({ kind: "rag_bot", model: "anthropic/claude-sonnet-4-6" });
    expect(modeloEmVigor(a)).toBe("anthropic · claude-sonnet-4-6");
  });

  it("agente sem modelo nenhum não inventa um", () => {
    expect(modeloEmVigor(agente({ model: "" }))).toBe("—");
  });
});
