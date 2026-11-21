import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRow } from "@/hooks/ai/useAgent";

const estado = vi.hoisted(() => ({ agentes: [] as AgentRow[] }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
// O menu de ações é outro assunto (e chama server actions); a busca da lista não passa por ele.
vi.mock("./AgentRowMenu", () => ({ AgentRowMenu: () => null }));
vi.mock("@/hooks/ai/useAgents", () => ({
  useAgentsList: () => ({ data: estado.agentes, isLoading: false }),
}));

import { AgentsList } from "./AgentsList";

function agente(id: string, name: string): AgentRow {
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

function montar(agentes: AgentRow[]) {
  estado.agentes = agentes;
  render(<AgentsList initialData={agentes} canWrite={false} />);
  return screen.getByRole("textbox", { name: "Search agents" });
}

function digitar(campo: HTMLElement, termo: string) {
  fireEvent.change(campo, { target: { value: termo } });
}

afterEach(cleanup);

describe('Agentes: "pos-venda" acha o agente "Pós-venda"', () => {
  const LISTA = [
    agente("a1", "Atendimento Pós-venda"),
    agente("a2", "Pós Venda"),
    agente("a3", "Suporte técnico"),
  ];

  it("sem acento e em maiúsculas, o agente acentuado continua na lista", () => {
    const campo = montar(LISTA);

    digitar(campo, "pos-venda");
    expect(screen.getByText("Atendimento Pós-venda")).toBeTruthy();
    expect(screen.queryByText("Suporte técnico")).toBeNull();

    digitar(campo, "PÓS VENDA");
    expect(screen.getByText("Pós Venda")).toBeTruthy();
    expect(screen.queryByText("Atendimento Pós-venda")).toBeNull();
  });

  it("termo que não existe continua devolvendo a lista vazia", () => {
    const campo = montar(LISTA);
    digitar(campo, "financeiro");
    expect(screen.queryByText("Atendimento Pós-venda")).toBeNull();
    expect(screen.getByText("No agent matches the current filters.")).toBeTruthy();
  });
});
