import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";

const db = vi.hoisted(() => ({
  erroEm: {
    ponteiros: false,
    versaoAtiva: false,
    versoes: false,
    aprendizados: false,
  },
/** Fresh installation: the pointer query returns no row. */
  temPonteiro: true,
  conteudo: "Sempre confirme o prazo de entrega antes de prometer.",
  versoes: [] as Array<Record<string, unknown>>,
  aprendizados: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
// By default, the client refetch stays pending (see `beforeEach`), so the test
// measures what the page delivered. Refetch tests override the response.
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: api.get, post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/hooks/auth/AuthProvider", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  usePermission: () => true,
}));
vi.mock("@/app/actions/settings/definirLimiteDoPesoDaMemoria", () => ({
  definirLimiteDoPesoDaMemoria: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(async () => ({
    id: "actor",
    idioma: "pt-BR",
    is_platform_admin: false,
    support: null,
  })),
  resolveActiveOrg: vi.fn(async () => ({
    orgId: ORG,
    role: "admin",
    timezone: "America/Sao_Paulo",
  })),
}));

const DATABASE_ERROR = { message: "canceling statement due to statement timeout", code: "57014" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        maybeSingle: async () => {
          if (table === "org_memory_pointers") {
            if (db.erroEm.ponteiros) return { data: null, error: DATABASE_ERROR };
            return db.temPonteiro
              ? { data: { version_id: "v1" }, error: null }
              : { data: null, error: null };
          }
          if (table === "org_memory_versions") {
            return db.erroEm.versaoAtiva
              ? { data: null, error: DATABASE_ERROR }
              : {
                  data: {
                    id: "v1",
                    version_number: 3,
                    content: db.conteudo,
                    created_at: "2026-10-01T00:00:00Z",
                  },
                  error: null,
                };
          }
          if (table === "organizations") return { data: { settings: {} }, error: null };
          return { data: null, error: null };
        },
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) => {
          if (table === "org_memory_entries") {
            return Promise.resolve(
              db.erroEm.aprendizados
                ? { data: null, error: DATABASE_ERROR }
                : { data: db.aprendizados, error: null },
            ).then(ok, error);
          }
          if (table === "org_memory_versions") {
            return Promise.resolve(
              db.erroEm.versoes ? { data: null, error: DATABASE_ERROR } : { data: db.versoes, error: null },
            ).then(ok, error);
          }
          return Promise.resolve({ data: [], error: null }).then(ok, error);
        },
      };
      for (const m of ["select", "eq", "neq", "order"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import OrgMemoryPage from "@/app/app/ai/memory/page";

async function renderPage() {
  const page = await OrgMemoryPage();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}>{page}</QueryClientProvider>);
}

const EMPTY_STATE = "No version published yet";
const FAILURE_NOTICE = "I couldn't read the memory right now";
const EMPTY_ENTRIES_MESSAGE = /Nenhum aprendizado ainda/;

beforeEach(() => {
  api.get.mockReset();
  api.get.mockImplementation(() => new Promise(() => {}));
  db.erroEm = { ponteiros: false, versaoAtiva: false, versoes: false, aprendizados: false };
  db.temPonteiro = true;
  db.conteudo = "Sempre confirme o prazo de entrega antes de prometer.";
  db.versoes = [{ id: "v1", version_number: 3, created_at: "2026-10-01T00:00:00Z" }];
  db.aprendizados = [];
});
afterEach(cleanup);

describe("a read failure is distinct from empty memory", () => {
  it("reports a read failure rather than no published version when the pointer cannot be read", async () => {
    db.erroEm.ponteiros = true;

    await renderPage();

    expect(screen.queryByText(EMPTY_STATE)).toBeNull();
    expect(screen.getByTestId("memoria-leitura-falhou").textContent).toContain(FAILURE_NOTICE);
    expect(screen.getByTestId("memoria-documento-falha").textContent).toContain(
      "I couldn't read the active version",
    );
  });

  it("offers a retry and hides empty-state text when all four reads fail", async () => {
    db.erroEm = { ponteiros: true, versaoAtiva: true, versoes: true, aprendizados: true };

    await renderPage();

    expect(screen.queryByText(EMPTY_STATE)).toBeNull();
    expect(screen.queryByText(EMPTY_ENTRIES_MESSAGE)).toBeNull();
    expect(screen.getByTestId("memoria-leitura-falhou")).not.toBeNull();
    expect(screen.getByTestId("memoria-versoes-falha").textContent).toContain(
      "I couldn't read the version history right now.",
    );
    expect(screen.getByTestId("memoria-aprendizados-falha").textContent).toContain(
      "I couldn't read the learnings right now.",
    );
    expect(screen.getByTestId("memoria-tentar-de-novo")).not.toBeNull();
  });

  it("still shows the published document when only the learned entries fail to load", async () => {
    db.erroEm.aprendizados = true;

    await renderPage();

    expect(screen.getByDisplayValue(db.conteudo)).not.toBeNull();
    expect(screen.queryByText(EMPTY_STATE)).toBeNull();
    expect(screen.queryByText(EMPTY_ENTRIES_MESSAGE)).toBeNull();
    expect(screen.getByTestId("memoria-aprendizados-falha")).not.toBeNull();
  });
});

describe("client refetch after a read failure", () => {
  const REFETCHED = {
    data: {
      document: {
        version_id: "v1",
        version_number: 3,
        content: "Sempre confirme o prazo de entrega antes de prometer.",
        created_at: "2026-10-01T00:00:00Z",
      },
      versions: [{ id: "v1", version_number: 3, created_at: "2026-10-01T00:00:00Z" }],
      entries: [],
    },
  };

  it("clears the warning and shows the empty state after a successful refetch with no entries", async () => {
    // The page could not read the learned entries, but the subsequent client
    // request succeeded and returned no entries.
    db.erroEm.aprendizados = true;
    api.get.mockResolvedValue(REFETCHED);

    await renderPage();

    await waitFor(() => expect(screen.queryByTestId("memoria-leitura-falhou")).toBeNull());
    expect(screen.queryByTestId("memoria-aprendizados-falha")).toBeNull();
    expect(screen.getByText(EMPTY_ENTRIES_MESSAGE)).not.toBeNull();
  });

  it("keeps the warning when the refetch fails too", async () => {
    db.erroEm.aprendizados = true;
    api.get.mockRejectedValue(new Error("HTTP 500"));

    await renderPage();

    await waitFor(() => expect(api.get).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId("memoria-tentar-de-novo").textContent).toContain("Try again"),
    );
    expect(screen.getByTestId("memoria-leitura-falhou")).not.toBeNull();
    expect(screen.queryByText(EMPTY_ENTRIES_MESSAGE)).toBeNull();
  });
});

describe("a successful read with no data shows an empty state", () => {
  it("shows the usual empty states and no warning when there is no version or entry", async () => {
    // Fresh installation state: the pointer query returns no row.
    db.temPonteiro = false;
    db.versoes = [];
    db.conteudo = "";

    await renderPage();

    expect(screen.queryByTestId("memoria-leitura-falhou")).toBeNull();
    expect(screen.queryByTestId("memoria-documento-falha")).toBeNull();
    expect(screen.getByText(EMPTY_STATE)).not.toBeNull();
    expect(screen.getByText(EMPTY_ENTRIES_MESSAGE)).not.toBeNull();
  });
});
