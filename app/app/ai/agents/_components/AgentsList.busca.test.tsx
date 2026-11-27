import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRow } from "@/hooks/ai/useAgent";

const status = vi.hoisted(() => ({ agentes: [] as AgentRow[] }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
// The actions menu is separate (and calls server actions); list search does not go through it.
vi.mock("./AgentRowMenu", () => ({ AgentRowMenu: () => null }));
vi.mock("@/hooks/ai/useAgents", () => ({
  useAgentsList: () => ({ data: status.agentes, isLoading: false }),
}));

import { AgentsList } from "./AgentsList";

function agent(id: string, name: string): AgentRow {
  return {
    id,
    organization_id: "00000000-0000-4000-8000-000000000002",
    name,
    description: null,
    model: "anthropic/claude-sonnet-4-6",
    system_prompt: "",
    is_active: true,
    is_default: false,
    config: {},
    guardrails: null,
    active_kb_version_id: null,
    published_version_id: null,
    archived_at: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  };
}

function renderList(agents: AgentRow[]) {
  status.agentes = agents;
  render(<AgentsList initialData={agents} canWrite={false} />);
  return screen.getByRole("textbox", { name: "Search agents" });
}

function type(field: HTMLElement, term: string) {
  fireEvent.change(field, { target: { value: term } });
}

afterEach(cleanup);

describe('Agentes: "pos-venda" acha o agente "Pós-venda"', () => {
  const LIST = [
    agent("a1", "Atendimento Pós-venda"),
    agent("a2", "Pós Venda"),
    agent("a3", "Suporte técnico"),
  ];

  it("sem acento e em maiúsculas, o agente acentuado continua na lista", () => {
    const field = renderList(LIST);

    type(field, "pos-venda");
    expect(screen.getByText("Atendimento Pós-venda")).toBeTruthy();
    expect(screen.queryByText("Suporte técnico")).toBeNull();

    type(field, "PÓS VENDA");
    expect(screen.getByText("Pós Venda")).toBeTruthy();
    expect(screen.queryByText("Atendimento Pós-venda")).toBeNull();
  });

  it("termo que não existe continua devolvendo a lista vazia", () => {
    const field = renderList(LIST);
    type(field, "financeiro");
    expect(screen.queryByText("Atendimento Pós-venda")).toBeNull();
    expect(screen.getByText("No agent matches the current filters.")).toBeTruthy();
  });
});
