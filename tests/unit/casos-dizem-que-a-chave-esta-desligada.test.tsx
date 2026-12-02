import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type * as UseCasesModule from "@/hooks/ai/useCases";

import type { AvisoDeVazioDeCasos } from "@/lib/ai/cases/liberacao-de-casos";

const useCasesMock = vi.fn();
vi.mock("@/hooks/ai/useCases", async () => {
  const actual = await vi.importActual<typeof UseCasesModule>("@/hooks/ai/useCases");
  return { ...actual, useCases: (...args: unknown[]) => useCasesMock(...args) };
});


vi.mock("@/app/app/ai/cases/_components/CaseDetail", () => ({
  CaseDetail: () => null,
}));

import { CaseList } from "@/app/app/ai/cases/_components/CaseList";

function wrap(ui: React.ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;
}

function queueEmpty() {
  useCasesMock.mockReturnValue({ isLoading: false, data: { open_count: 0, cases: [] } });
}

function queueWithCase() {
  useCasesMock.mockReturnValue({
    isLoading: false,
    data: {
      open_count: 1,
      cases: [
        {
          id: "case-1",
          title: "Cliente pede desconto acima do permitido",
          summary: "Quer 30% de desconto",
          blocker: "Fora da política de descontos",
          status: "awaiting_human",
          opened_at: new Date().toISOString(),
          contact_id: "contact-1",
          conversation_id: "conv-1",
          contact_name: "Maria Silva",
          contact_phone: "+551****0000",
        },
      ],
    },
  });
}

const DISABLED: AvisoDeVazioDeCasos = {
  motivo: "chave_desligada",
  href: "/app/ai/agents/ag-1#cases_enabled",
  alvo: "agente",
  podeEditar: true,
};

describe("Cases — Empty screen explains why it is empty", () => {
  it("key off: names the option, says the reason and leads to the agent card", () => {
    queueEmpty();
    render(wrap(<CaseList aviso={DISABLED} />));

    const block = screen.getByTestId("casos-sem-chave");
    expect(block).toHaveTextContent(/No agent in this organization is allowed to open cases/i);


    expect(block).toHaveTextContent(/Let the agent ask someone for a task and keep talking/);
    expect(block).toHaveTextContent(/Ask for help without leaving the conversation/);

    expect(block).toHaveTextContent(/This screen is empty because the option “Let the agent ask someone for a task and keep talking”, in the agent’s “Ask for help without leaving the conversation” card, is turned off — it comes off by default\./);


    const link = within(block).getByRole("link", { name: "Open the agent" });
    expect(link).toHaveAttribute("href", "/app/ai/agents/ag-1#cases_enabled");


    expect(screen.queryByText("No open cases")).not.toBeInTheDocument();
  });

  it("key on and no case: normal empty state, without turning on what is already on", () => {
    queueEmpty();
    render(wrap(<CaseList aviso={null} />));

    expect(screen.getByText("No open cases")).toBeInTheDocument();
    expect(screen.queryByTestId("casos-sem-chave")).not.toBeInTheDocument();


    expect(screen.queryByText(/está desligada/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("with case in queue: list appears and no configuration warning", () => {
    queueWithCase();


    render(wrap(<CaseList aviso={DISABLED} />));

    expect(screen.getByTestId("case-item")).toHaveTextContent("Cliente pede desconto acima do permitido");
    expect(screen.queryByTestId("casos-sem-chave")).not.toBeInTheDocument();
  });

  it("no permission to edit: no button that leads to 403, and says who can call", () => {
    queueEmpty();
    render(
      wrap(
        <CaseList aviso={{ motivo: "chave_desligada", href: null, alvo: "agente", podeEditar: false }} />,
      ),
    );

    const block = screen.getByTestId("casos-sem-chave");
    expect(block).toHaveTextContent(/No agent in this organization is allowed to open cases/i);
    expect(within(block).queryByRole("link")).not.toBeInTheDocument();
    expect(block).toHaveTextContent(/Only an organization administrator can turn this option on/);
  });

  it("manager (sees the agent, does not edit): link exists, label does not promise editing", () => {
    queueEmpty();
    render(
      wrap(<CaseList aviso={{ ...DISABLED, alvo: "agente", podeEditar: false }} />),
    );

    const link = screen.getByRole("link", { name: "View the agent" });
    expect(link).toHaveAttribute("href", "/app/ai/agents/ag-1#cases_enabled");
  });

  it("several agents: the link takes you to the list, because choosing one would mean inventing which one should be able to", () => {
    queueEmpty();
    render(
      wrap(<CaseList aviso={{ motivo: "chave_desligada", href: "/app/ai/agents", alvo: "lista", podeEditar: true }} />),
    );

    expect(screen.getByRole("link", { name: "View the agents" })).toHaveAttribute("href", "/app/ai/agents");
  });

  it("key turned on only in the draft: the void asks for publication, not the key", () => {
    queueEmpty();
    render(wrap(<CaseList aviso={{ ...DISABLED, motivo: "falta_publicar" }} />));

    const block = screen.getByTestId("casos-sem-chave");
    expect(block).toHaveTextContent(/The option to open cases is on, but the agent has not been published/i);
    expect(block).toHaveTextContent(/Open the agent and publish the version so the AI can start asking for help here\./i);
    expect(block).not.toHaveTextContent(/está desligada/i);
  });

  it("organization without any agent: says that the agent needs to be configured", () => {
    queueEmpty();
    render(wrap(<CaseList aviso={{ ...DISABLED, motivo: "sem_agente", alvo: "lista", href: "/app/ai/agents" }} />));

    expect(screen.getByTestId("casos-sem-chave")).toHaveTextContent(/No agent configured yet/i);
  });
});
