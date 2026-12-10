import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PipelinesClient, neighborWhenMoving, type PipelineListItem } from "./_client";

// #979 — os mocks precisam existir ANTES do import de `_client` (o `vi.hoisted`
// garante isso mesmo com o hoisting do vitest).
const { editar, arquivar } = vi.hoisted(() => ({ editar: vi.fn(), arquivar: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ cliente_pela_agenda: false }),
  useAuth: () => ({ user: { id: "u1", idioma: "pt-BR" } }),
  usePermission: () => true,
}));
vi.mock("@/hooks/pipelines/usePipelines", () => ({
  useCreatePipeline: () => ({ mutate: vi.fn(), isPending: false }),
  useEditPipeline: () => ({ mutate: editar, isPending: false }),
  useArchivePipeline: () => ({ mutate: arquivar, isPending: false }),
}));

const funil = (id: string): PipelineListItem => ({
  id,
  name: id,
  slug: id,
  description: null,
  position: 1000,
  is_default: false,
});

describe("vizinhoAoMover", () => {
  const lista = [funil("a"), funil("b"), funil("c"), funil("d")];

  it("moving up swaps with the item above — the new upper neighbor was TWO positions above", () => {
    expect(neighborWhenMoving(lista, 2, "subir")).toBe("a");
  });

  it("moving up from second position reaches the top without an upper neighbor", () => {
    expect(neighborWhenMoving(lista, 1, "subir")).toBeNull();
  });

  it("moving down places the pipeline immediately below its lower neighbor", () => {
    expect(neighborWhenMoving(lista, 0, "descer")).toBe("b");
  });

  it("moving down from the penultimate position points to the last item", () => {
    expect(neighborWhenMoving(lista, 2, "descer")).toBe("d");
  });

  it("does not invent a neighbor outside the list", () => {
    expect(neighborWhenMoving(lista, 0, "subir")).toBeNull();
    expect(neighborWhenMoving(lista, 3, "descer")).toBeNull();
  });
});

describe("archive drawer (#979)", () => {
  const vivo: PipelineListItem = {
    id: "f-vivo",
    name: "Orders",
    slug: "pedidos",
    description: null,
    position: 1000,
    is_default: true,
    is_client_pipeline: false,
  };
  const arquivado: PipelineListItem = {
    id: "f-arq",
    name: "Sales",
    slug: "vendas",
    description: null,
    position: 2000,
    is_default: false,
    is_client_pipeline: false,
  };

  beforeEach(() => {
    editar.mockReset();
    arquivar.mockReset();
  });

  function tela(opts: { arquivados?: PipelineListItem[]; podeGerenciar?: boolean } = {}) {
    return render(
      <PipelinesClient
        funis={[vivo]}
        arquivados={opts.arquivados ?? [arquivado]}
        podeGerenciar={opts.podeGerenciar ?? true}
        podeImportar={false}
      />,
    );
  }

  it("starts CLOSED and, when opened, shows both actions for the archived pipeline", async () => {
    const user = userEvent.setup();
    tela();

    expect(screen.getByTestId("arquivados-abrir")).toBeInTheDocument();
    // Fechada por padrão: o arquivo é o passado da operação, não a lista.
    expect(screen.queryByTestId("desarquivar-f-arq")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("arquivados-abrir"));

    expect(screen.getByTestId("arquivado-f-arq")).toBeInTheDocument();
    expect(screen.getByTestId("desarquivar-f-arq")).toBeInTheDocument();
    expect(screen.getByTestId("excluir-arquivado-f-arq")).toBeInTheDocument();
  });

  it("«Tirar do arquivo» sends ONLY { is_archived: false } — the only request PATCH accepts", async () => {
    const user = userEvent.setup();
    tela();
    await user.click(screen.getByTestId("arquivados-abrir"));
    await user.click(screen.getByTestId("desarquivar-f-arq"));

    expect(editar).toHaveBeenCalledTimes(1);
    expect(editar).toHaveBeenCalledWith(
      { id: "f-arq", patch: { is_archived: false } },
      expect.anything(),
    );
    expect(arquivar).not.toHaveBeenCalled();
  });

  it("«Excluir de vez» asks for confirmation and only then sends definitivo: true", async () => {
    const user = userEvent.setup();
    tela();
    await user.click(screen.getByTestId("arquivados-abrir"));
    await user.click(screen.getByTestId("excluir-arquivado-f-arq"));

    // O clique ABRE a pergunta; a ação destrutiva só sai de dentro dela
    // (docs/doctrine/destructive-requests-confirmation.md).
    expect(screen.getByTestId("excluir-painel-f-arq")).toBeInTheDocument();
    expect(arquivar).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("excluir-confirmar-f-arq"));
    expect(arquivar).toHaveBeenCalledWith({ id: "f-arq", definitivo: true }, expect.anything());
  });

  it("without archived items there is no drawer — an empty drawer is permanent noise", () => {
    tela({ arquivados: [] });
    expect(screen.queryByTestId("arquivados")).not.toBeInTheDocument();
  });

  it("users without management access do not see the drawer — unarchiving and deleting require manager+", () => {
    tela({ podeGerenciar: false });
    expect(screen.queryByTestId("arquivados")).not.toBeInTheDocument();
  });
});
