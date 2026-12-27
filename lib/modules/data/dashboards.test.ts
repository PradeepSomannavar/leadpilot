import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ rows: vi.fn(), contagem: vi.fn(), orgsPedidas: [] as unknown[] }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "is", "order", "limit"]) chain[m] = vi.fn(() => chain);
      chain.eq = vi.fn((column: string, value: unknown) => {
        if (column === "organization_id") mocks.orgsPedidas.push(value);
        return chain;
      });
      chain.then = (r: (v: unknown) => unknown) =>
        r(table === "extension_installations" ? mocks.rows() : mocks.contagem());
      return chain;
    },
  }),
}));

function installation(over: Record<string, unknown> = {}) {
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
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.orgsPedidas.length = 0;
  // Padrão: a organização TEM ficha. Os casos que medem o recorte sobrescrevem.
  mocks.contagem.mockReturnValue({ count: 1, error: null });
});

describe("paineisDaEntidade", () => {
  it("returns the painel of the objeto that declara referência to the contact", async () => {
    mocks.rows.mockReturnValue({ data: [installation()], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");

    expect(await dashboardsOfEntity("contato", ORG)).toEqual([
      { modulo: "odontograma", objeto: "marcacao" },
    ]);
  });

  it("objeto without referência to the contact nãthe vira painel in the ficha of the contact", async () => {
    const withoutRef = installation();
    (
      withoutRef.extension_artifacts.manifest.data.objetos[0] as unknown as Record<string, unknown>
    ).refs = [];
    mocks.rows.mockReturnValue({ data: [withoutRef], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");

    expect(await dashboardsOfEntity("contato", ORG)).toEqual([]);
  });

  it("pacote declarativo (without dados) nãthe contribui painel none", async () => {
    const declarative = installation();
    (declarative.extension_artifacts.manifest as Record<string, unknown>).profile = "declarative";
    mocks.rows.mockReturnValue({ data: [declarative], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");

    expect(await dashboardsOfEntity("contato", ORG)).toEqual([]);
  });

  it("⭐ company without none ficha nãthe recebe painel — nem the name of the módulo", async () => {
    mocks.rows.mockReturnValue({ data: [installation()], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");
    mocks.contagem.mockReturnValue({ count: 0, error: null });

    expect(await dashboardsOfEntity("contato", OTHER)).toEqual([]);
  });

  it("⭐ and the company with ficha recebe — senãthe the case of cima seria vacuidade", async () => {
    mocks.rows.mockReturnValue({ data: [installation()], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");
    mocks.contagem.mockReturnValue({ count: 3, error: null });

    expect(await dashboardsOfEntity("contato", ORG)).toEqual([
      { modulo: "odontograma", objeto: "marcacao" },
    ]);
  });

  it("the contagem é pedida with the organizaçãthe DADA, and NEVER without filtro", async () => {
    mocks.rows.mockReturnValue({ data: [installation()], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");
    await dashboardsOfEntity("contato", OTHER);
    expect(mocks.orgsPedidas).toEqual([OTHER]);
  });

  it("contagem that failure nãthe vira painel — failure fechada, how the resto", async () => {
    mocks.rows.mockReturnValue({ data: [installation()], error: null });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");
    mocks.contagem.mockReturnValue({ count: null, error: { code: "42P01", message: "sem tabela" } });

    expect(await dashboardsOfEntity("contato", ORG)).toEqual([]);
  });

  it("failure of reading returns lista vazia — the ficha of the contact nãthe depende disto", async () => {
    mocks.rows.mockReturnValue({ data: null, error: { message: "fora do ar" } });
    const { entityDashboards: dashboardsOfEntity } = await import("./dashboards");

    expect(await dashboardsOfEntity("contato", ORG)).toEqual([]);
  });
});
