import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ rows: vi.fn(), contagem: vi.fn(), orgsPedidas: [] as unknown[] }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "is", "order", "limit"]) chain[m] = vi.fn(() => chain);
      chain.eq = vi.fn((coluna: string, valor: unknown) => {
        if (coluna === "organization_id") mocks.orgsPedidas.push(valor);
        return chain;
      });
      chain.then = (r: (v: unknown) => unknown) =>
        r(tabela === "extension_installations" ? mocks.rows() : mocks.contagem());
      return chain;
    },
  }),
}));

function instalacao(over: Record<string, unknown> = {}) {
  return {
    publisher: "clinica",
    name: "odontograma",
    removed_at: null,
    extension_artifacts: {
      manifest: {
        profile: "data",
        publisher: "clinica",
        name: "odontograma",
        data: {
          mode: "declarado",
          objetos: [
            {
              slug: "marcacao",
              rotulo: { "pt-BR": "Odontograma" },
              campos: [{ slug: "dente", tipo: "inteiro" }],
              refs: [{ slug: "paciente", entidade: "contato" }],
            },
          ],
        },
      },
    },
    ...over,
  };
}

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OUTRA = "bbbbbbbb-0000-4000-8000-000000000002";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.orgsPedidas.length = 0;
  // Padrão: a organização TEM ficha. Os casos que medem o recorte sobrescrevem.
  mocks.contagem.mockReturnValue({ count: 1, error: null });
});

describe("paineisDaEntidade", () => {
  it("devolve o painel do objeto que declara referência ao contato", async () => {
    mocks.rows.mockReturnValue({ data: [instalacao()], error: null });
    const { paineisDaEntidade } = await import("./paineis");

    expect(await paineisDaEntidade("contato", ORG)).toEqual([
      { modulo: "odontograma", objeto: "marcacao" },
    ]);
  });

  it("objeto SEM referência ao contato não vira painel na ficha do contato", async () => {
    const semRef = instalacao();
    (
      semRef.extension_artifacts.manifest.data.objetos[0] as unknown as Record<string, unknown>
    ).refs = [];
    mocks.rows.mockReturnValue({ data: [semRef], error: null });
    const { paineisDaEntidade } = await import("./paineis");

    expect(await paineisDaEntidade("contato", ORG)).toEqual([]);
  });

  it("pacote declarativo (sem dados) não contribui painel nenhum", async () => {
    const declarativo = instalacao();
    (declarativo.extension_artifacts.manifest as Record<string, unknown>).profile = "declarative";
    mocks.rows.mockReturnValue({ data: [declarativo], error: null });
    const { paineisDaEntidade } = await import("./paineis");

    expect(await paineisDaEntidade("contato", ORG)).toEqual([]);
  });

  it("⭐ empresa SEM nenhuma ficha não recebe painel — nem o nome do módulo", async () => {
    mocks.rows.mockReturnValue({ data: [instalacao()], error: null });
    const { paineisDaEntidade } = await import("./paineis");
    mocks.contagem.mockReturnValue({ count: 0, error: null });

    expect(await paineisDaEntidade("contato", OUTRA)).toEqual([]);
  });

  it("⭐ e a empresa COM ficha recebe — senão o caso de cima seria vacuidade", async () => {
    mocks.rows.mockReturnValue({ data: [instalacao()], error: null });
    const { paineisDaEntidade } = await import("./paineis");
    mocks.contagem.mockReturnValue({ count: 3, error: null });

    expect(await paineisDaEntidade("contato", ORG)).toEqual([
      { modulo: "odontograma", objeto: "marcacao" },
    ]);
  });

  it("a contagem é pedida com a organização DADA, e nunca sem filtro", async () => {
    mocks.rows.mockReturnValue({ data: [instalacao()], error: null });
    const { paineisDaEntidade } = await import("./paineis");
    await paineisDaEntidade("contato", OUTRA);
    expect(mocks.orgsPedidas).toEqual([OUTRA]);
  });

  it("contagem que FALHA não vira painel — falha fechada, como o resto", async () => {
    mocks.rows.mockReturnValue({ data: [instalacao()], error: null });
    const { paineisDaEntidade } = await import("./paineis");
    mocks.contagem.mockReturnValue({ count: null, error: { code: "42P01", message: "sem tabela" } });

    expect(await paineisDaEntidade("contato", ORG)).toEqual([]);
  });

  it("falha de leitura devolve lista vazia — a ficha do contato não depende disto", async () => {
    mocks.rows.mockReturnValue({ data: null, error: { message: "fora do ar" } });
    const { paineisDaEntidade } = await import("./paineis");

    expect(await paineisDaEntidade("contato", ORG)).toEqual([]);
  });
});
