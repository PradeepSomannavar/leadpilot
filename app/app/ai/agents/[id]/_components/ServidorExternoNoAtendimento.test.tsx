import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { listar: list, patch } = vi.hoisted(() => ({
  listar: vi.fn(),
  patch: vi.fn(),
}));

vi.mock("@/app/actions/settings/listarFerramentasMcpExternas", () => ({
  listarFerramentasMcpExternas: list,
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
// `t` returns the key: the text read here is the Portuguese shown by the screen.
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { ServidorExternoNoAtendimento } from "@/app/app/ai/agents/[id]/_components/ServidorExternoNoAtendimento";
import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";

/** The three ERP tools from the #3586 report, all declared read-only. */
const TOOLS = [
  {
    nome: "buscar_carros",
    descricao: "Consulta o estoque ao vivo.",
    ids: ["mcp_externo:leitura:buscar_carros", "mcp_externo:escrita:buscar_carros"],
    declaradaLeitura: true,
  },
  {
    nome: "detalhes_carro",
    descricao: "Ficha de um carro.",
    ids: ["mcp_externo:leitura:detalhes_carro", "mcp_externo:escrita:detalhes_carro"],
    declaradaLeitura: true,
  },
  {
    nome: "resumo_estoque",
    descricao: null,
    ids: ["mcp_externo:leitura:resumo_estoque", "mcp_externo:escrita:resumo_estoque"],
    declaradaLeitura: true,
  },
];

function Bancada({
  inicial: initialValue = true,
  idsIniciais: initialIds = ["crm_search_products"],
}: {
  inicial?: boolean;
  idsIniciais?: string[];
}) {
  const [toolIds, setToolIds] = useState<string[]>(initialIds);
  return (
    <>
      <ServidorExternoNoAtendimento
        agentId="66666666-6666-4666-8666-666666666666"
        inicial={initialValue}
        toolIds={toolIds}
        onChangeToolIds={setToolIds}
      />
      <output data-testid="tool-ids">{JSON.stringify(toolIds)}</output>
    </>
  );
}

function visibleIds(): string[] {
  return JSON.parse(screen.getByTestId("tool-ids").textContent ?? "[]") as string[];
}

function selectTool(name: string) {
  fireEvent.click(screen.getByTestId(`marcar-${name}`));
}

beforeEach(() => {
  list.mockResolvedValue({ ok: true, host: "erp.loja", ferramentas: TOOLS });
  patch.mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  list.mockReset();
  patch.mockReset();
});

describe("agent editor — external MCP server tools (#3586)", () => {
  it("selecting three tools saves all three IDs in tool_ids while preserving the catalog", async () => {
    render(<Bancada />);
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());

    selectTool("buscar_carros");
    selectTool("detalhes_carro");
    selectTool("resumo_estoque");

    expect(visibleIds()).toEqual([
      "crm_search_products",
      "mcp_externo:escrita:buscar_carros",
      "mcp_externo:escrita:detalhes_carro",
      "mcp_externo:escrita:resumo_estoque",
    ]);
  });

  it("classification defaults to WRITE: the server declaration does not choose for the user", async () => {
    render(<Bancada />);
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());
    selectTool("buscar_carros");

    expect(visibleIds()).toContain("mcp_externo:escrita:buscar_carros");
    expect(visibleIds()).not.toContain("mcp_externo:leitura:buscar_carros");
  });

  it("the administrator selects READ for a declared tool and the id changes classification", async () => {
    render(<Bancada />);
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());
    selectTool("buscar_carros");
    fireEvent.change(screen.getByTestId("marca-buscar_carros"), { target: { value: "leitura" } });

    expect(visibleIds()).toEqual(["crm_search_products", "mcp_externo:leitura:buscar_carros"]);
  });

  it("read access is NOT offered for a tool the server did not declare", async () => {
    list.mockResolvedValue({
      ok: true,
      host: "erp.loja",
      ferramentas: [
        {
          nome: "faturar_pedido",
          descricao: null,
          ids: ["mcp_externo:escrita:faturar_pedido"],
          declaradaLeitura: false,
        },
      ],
    });
    render(<Bancada />);
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());
    selectTool("faturar_pedido");

    const select = screen.getByTestId("marca-faturar_pedido") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["escrita"]);
  });

  it("deselecting removes ONLY that tool — the other two remain", async () => {
    render(
      <Bancada
        idsIniciais={[
          "crm_search_products",
          "mcp_externo:leitura:buscar_carros",
          "mcp_externo:leitura:detalhes_carro",
          "mcp_externo:leitura:resumo_estoque",
        ]}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());

    selectTool("detalhes_carro");

    expect(visibleIds()).toEqual([
      "crm_search_products",
      "mcp_externo:leitura:buscar_carros",
      "mcp_externo:leitura:resumo_estoque",
    ]);
  });

  it("a tool no longer advertised by the server appears with a warning, and its button removes only that tool", async () => {
    render(
      <Bancada
        idsIniciais={[
          "crm_search_products",
          "mcp_externo:leitura:buscar_carros",
          "mcp_externo:leitura:carro_que_saiu_do_estoque",
        ]}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("remotas-orfas")).toBeTruthy());
    expect(screen.getByTestId("remotas-orfas").textContent).toContain(
      "carro_que_saiu_do_estoque",
    );

    fireEvent.click(screen.getByTestId("remover-remotas-orfas"));

    expect(visibleIds()).toEqual([
      "crm_search_products",
      "mcp_externo:leitura:buscar_carros",
    ]);
  });

  it("an offline server shows an error and does NOT erase the saved selection", async () => {
    list.mockResolvedValue({ ok: false, error: "sem_servidor" });
    render(
      <Bancada
        idsIniciais={["crm_search_products", "mcp_externo:leitura:buscar_carros"]}
      />,
    );

    await waitFor(() => expect(screen.getByTestId("erro-do-servidor")).toBeTruthy());
    expect(screen.getByTestId("erro-do-servidor").textContent).toContain(
      "No external server responded.",
    );
    expect(screen.getByTestId("erro-preserva-o-salvo").textContent).toContain(
      "Tools already checked in this version stay as they are.",
    );
    // The key point: what was saved remains there. No "empty list ⇒
    // deletes the selections".
    expect(visibleIds()).toEqual([
      "crm_search_products",
      "mcp_externo:leitura:buscar_carros",
    ]);
    expect(screen.queryByTestId("remotas-orfas")).toBeNull();
  });

  it("at the capability limit, selecting another is rejected and tool_ids stays unchanged", async () => {
    const full = Array.from({ length: TETO_TOOLS_POR_AGENTE }, (_, i) => `nativa_${i}`);
    render(<Bancada idsIniciais={full} />);
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());

    selectTool("buscar_carros");

    expect(screen.getByTestId("recusa-teto").textContent).toContain(String(TETO_TOOLS_POR_AGENTE));
    expect(visibleIds()).toEqual(full);
  });

  it("warns that a write-classified tool does not run in the customer conversation", async () => {
    render(<Bancada />);
    await waitFor(() => expect(screen.getByTestId("ferramentas-do-servidor")).toBeTruthy());

    expect(screen.getByTestId("aviso-escrita-na-conversa").textContent).toContain("for queries, choose Read.");
  });

  it("an agent with the option DISABLED makes no network request and leaves tool_ids unchanged", async () => {
    render(<Bancada inicial={false} idsIniciais={["crm_search_products"]} />);

    expect(list).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ferramentas-do-servidor")).toBeNull();
    expect(visibleIds()).toEqual(["crm_search_products"]);
  });

  it("a disabled option with a saved selection warns that it will not participate in conversations", async () => {
    render(
      <Bancada
        inicial={false}
        idsIniciais={[
          "crm_search_products",
          "mcp_externo:leitura:buscar_carros",
          "mcp_externo:leitura:detalhes_carro",
        ]}
      />,
    );

    expect(screen.getByTestId("remotas-salvas-com-opcao-desligada").textContent).toContain(
      "tools from the external server are still checked in this version.",
    );
    expect(visibleIds()).toEqual([
      "crm_search_products",
      "mcp_externo:leitura:buscar_carros",
      "mcp_externo:leitura:detalhes_carro",
    ]);
  });
});
