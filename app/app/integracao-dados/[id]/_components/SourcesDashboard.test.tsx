import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { estado, salvarMock, invalidar, definirDados } = vi.hoisted(() => ({
  estado: {
    salvas: { data: undefined as unknown, isLoading: false, isError: false },
    catalogo: {
      data: undefined as unknown,
      isLoading: false,
      isError: false,
      isSuccess: true,
      refetch: vi.fn(),
    },
  },
  salvarMock: vi.fn(),
  invalidar: vi.fn(),
  definirDados: vi.fn(),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: invalidar, setQueryData: definirDados }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/external-db/useExternalConnections", () => ({ externalConnectionsQueryKey: ["lista"] }));
vi.mock("@/hooks/external-db/useExternalCatalog", () => ({ externalCatalogQueryKey: (id: string) => ["schemas", id] }));
vi.mock("@/hooks/external-db/useConnectionSources", () => ({
  sourcesQueryKey: (id: string) => ["sources", id],
  saveSources: salvarMock,
  useConnectionSources: () => estado.salvas,
}));
const useCatalogoCompletoMock = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/external-db/useCatalogComplete", () => ({
  useFullCatalog: useCatalogoCompletoMock,
}));

import { SourcesPanel } from "./SourcesDashboard";

function tabela(nome: string, colunas: string[], tipo: "tabela" | "view" = "tabela") {
  return {
    schema: "public",
    nome,
    tipo,
    colunas: colunas.map((c, i) => ({ nome: c, tipo: "text", nulavel: true, posicao: i + 1 })),
    chavePrimaria: ["id"],
    estimativaLinhas: 10,
  };
}

const CATALOGO = [tabela("pedidos", ["id", "telefone", "total"]), tabela("wp_users", ["id", "user_pass"])];

function preparar(opts: {
  modo?: "all" | "list";
  fontes?: unknown[];
  catalogo?: unknown[];
  catalogoErro?: boolean;
}) {
  estado.salvas = { data: { source_mode: opts.modo ?? "list", sources: opts.fontes ?? [] }, isLoading: false, isError: false };
  estado.catalogo = {
    data: opts.catalogoErro ? undefined : (opts.catalogo ?? CATALOGO),
    isLoading: false,
    isError: opts.catalogoErro === true,
    isSuccess: opts.catalogoErro !== true,
    refetch: vi.fn(),
  };
}

function montar(props: Partial<{ canWrite: boolean; colunaDoCliente: string | null }> = {}) {
  return render(
    <SourcesPanel connectionId="conn-1" canWrite={props.canWrite ?? true} colunaDoCliente={props.colunaDoCliente ?? null} abertoInicial />,
  );
}

beforeEach(() => {
  salvarMock.mockReset();
  invalidar.mockReset();
  definirDados.mockReset();
  useCatalogoCompletoMock.mockReset();
  useCatalogoCompletoMock.mockImplementation(() => estado.catalogo);
});

describe("PainelDeFontes", () => {
  it("1. read-only users see the list without checkboxes or Salvar, and NEVER call the catalog", () => {
    preparar({ fontes: [{ schema: "public", tabela: "pedidos", colunas: ["id"], descricao: "pedidos dos clientes" }] });
    montar({ canWrite: false });
    expect(screen.getByText("public.pedidos")).toBeTruthy();
    expect(screen.getByText(/pedidos dos clientes/)).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(useCatalogoCompletoMock).toHaveBeenCalledWith("conn-1", { enabled: false });
  });

  it("2. list mode with no sources warns that the assistant cannot see anything", () => {
    preparar({ fontes: [] });
    montar();
    expect(screen.getByText("You still need to choose what the assistant can read. Until then, it doesn't see anything in this database.")).toBeTruthy();
  });

  it("3. selecting a table and saving sends EXPLICIT columns", async () => {
    preparar({ fontes: [] });
    salvarMock.mockResolvedValue({ source_mode: "list", sources: [] });
    montar();
    const salvar = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: "Release public.pedidos" }));
    expect(salvar.disabled).toBe(false);
    await userEvent.click(salvar);
    expect(salvarMock).toHaveBeenCalledWith("conn-1", {
      source_mode: "list",
      sources: [{ schema: "public", tabela: "pedidos", colunas: ["id", "telefone", "total"], descricao: "" }],
    });
  });

  it("4. the customer's column stays selected and locked", async () => {
    preparar({ fontes: [] });
    montar({ colunaDoCliente: "telefone" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Release public.pedidos" }));
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    const coluna = screen.getByRole("checkbox", { name: "telefone" }) as HTMLInputElement;
    expect(coluna.checked).toBe(true);
    expect(coluna.disabled).toBe(true);
  });

  it("5. 'todas, inclusive as futuras' shows the warning and saves null", async () => {
    preparar({ fontes: [{ schema: "public", tabela: "pedidos", colunas: ["id", "telefone", "total"], descricao: "" }] });
    salvarMock.mockResolvedValue({ source_mode: "list", sources: [] });
    montar();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    await userEvent.click(screen.getByLabelText("All, including those created later"));
    expect(screen.getByText("A new column (for example, a password) would start being read without anyone checking it.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(salvarMock).toHaveBeenCalledWith("conn-1", {
      source_mode: "list",
      sources: [{ schema: "public", tabela: "pedidos", colunas: null, descricao: "" }],
    });
  });

  it("6. a source missing from the database appears as not found and can be removed", async () => {
    preparar({ fontes: [{ schema: "public", tabela: "apagada", colunas: ["id"], descricao: "" }] });
    montar();
    expect(screen.getByText("Checked, but not found in the database")).toBeTruthy();
    expect(screen.getByText("public.apagada")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Remove from the list" }));
    expect(screen.queryByText("public.apagada")).toBeNull();
  });

  it("7. 'tudo' mode shows the strong warning and hides the tree", () => {
    preparar({ modo: "all" });
    montar();
    expect(screen.getByText(/The assistant sees all the tables the database user sees/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Release public.pedidos" })).toBeNull();
  });

  it("8. without changes, Salvar stays disabled, and Descartar restores the saved state", async () => {
    preparar({ fontes: [] });
    montar();
    await userEvent.click(screen.getByRole("checkbox", { name: "Release public.pedidos" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Release public.pedidos" }) as HTMLInputElement).checked).toBe(false);
  });

  it("9. catalog unavailable: message + Tentar de novo, and the saved list stays visible", async () => {
    preparar({ fontes: [{ schema: "public", tabela: "pedidos", colunas: ["id"], descricao: "" }], catalogoErro: true });
    montar();
    expect(screen.getByText("We couldn't read the database catalog right now. Check the connection and try again.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(estado.catalogo.refetch).toHaveBeenCalled();
    expect(screen.getByText("1 table allowed")).toBeTruthy();
  });

  it("10. a table without the customer's column shows a warning, not a blocker", async () => {
    preparar({ fontes: [] });
    montar({ colunaDoCliente: "telefone" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Release public.wp_users" }));
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText(/This table doesn't have the column that identifies the customer:/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
