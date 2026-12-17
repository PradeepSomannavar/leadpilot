import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import type { CredentialRow } from "@/hooks/ai/useCredentials";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

const ORG = "11111111-1111-4111-8111-111111111111";

const database = vi.hoisted(() => ({
  linhas: [] as unknown[],
  settings: {} as Record<string, unknown>,

  iaPrincipal: true,

  roteadores: [] as unknown[],

  fluxos: [] as unknown[],

  versoesEmCurso: [] as unknown[],
}));
const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/app/app/ai/credentials/_actions", () => ({ refreshCredentialsView: vi.fn(async () => {}) }));


vi.mock("@/lib/installation/modules", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  isModuleEnabled: vi.fn(async () => false),
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(async () => ({ id: "actor", idioma: "pt-BR" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, role: "admin" })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const data =
        table === "ai_provider_credentials_safe"
          ? database.linhas
          : table === "ai_routers"
            ? database.roteadores
            : table === "followup_flow_pointers"
              ? database.fluxos
              : table === "followup_flow_versions"
                ? database.versoesEmCurso
                : [];
      const chain: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
          Promise.resolve({ data: data, error: null }).then(ok, error),

        maybeSingle: async () => ({
          data: table === "organizations" ? { settings: database.settings } : null,
          error: null,
        }),
      };
      for (const m of ["select", "eq", "order", "in", "limit", "not"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

vi.mock("@/lib/ai/gateway-binding", () => ({
  resolvePointModel: vi.fn(async () =>
    database.iaPrincipal ? { model: {}, modelId: "anthropic/claude-haiku-4-5", origem: "padrao" } : null,
  ),
}));

import CredentialsPage from "@/app/app/ai/credentials/page";

function credential(provider: CredentialRow["provider"], id: string): CredentialRow {
  const now = new Date().toISOString();
  return {
    id,
    organization_id: ORG,
    provider,
    label: provider,
    api_key_last4: "c0de",
    validated_at: now,
    validation_error: null,
    models_available: [],
    is_active: true,
    created_by: "actor",
    created_at: now,
    updated_at: now,
  };
}

const JEV = credential("typesafe", "22222222-2222-4222-8222-222222222222");
const ANTHROPIC = credential("anthropic", "33333333-3333-4333-8333-333333333333");


function environment(filled: string[]) {
  for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "AI_GATEWAY_API_KEY"]) {
    vi.stubEnv(name, filled.includes(name) ? "chave-da-instalacao" : "");
  }
}

let qc: QueryClient;

async function open(rows: CredentialRow[]) {
  database.linhas = rows;
  api.get.mockResolvedValue({ data: rows });
  const page = await CredentialsPage();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <IdiomaProvider locale="pt-BR">
      <QueryClientProvider client={qc}>
        {page}
      </QueryClientProvider>
    </IdiomaProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  database.settings = {};
  database.iaPrincipal = true;
  database.roteadores = [];
  database.fluxos = [];
  database.versoesEmCurso = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("Credentials screen — the warning that the main AI is missing", () => {
  it("just Jev's key and no AI in the installation: warn", async () => {
    environment([]);
    await open([JEV]);
    expect(screen.getByTestId("aviso-so-decisao")).toHaveTextContent(/Jev doesn't talk to the customer — your main AI's key is missing\./);

    expect(screen.getByText("Jev (TypeSafe AI)")).toBeInTheDocument();
  });

  it.each([["ANTHROPIC_API_KEY"], ["OPENAI_API_KEY"], ["OPENROUTER_API_KEY"], ["AI_GATEWAY_API_KEY"]])(
    "just Jev's key, but the installation brought %s: no warning",
    async (variable) => {
      environment([variable]);
      await open([JEV]);
      expect(screen.getByText("Jev (TypeSafe AI)")).toBeInTheDocument();
      expect(screen.queryByTestId("aviso-so-decisao")).toBeNull();
    },
  );

  it("DECLINED conversation key does not count as main AI", async () => {
    environment([]);
    await open([JEV, { ...ANTHROPIC, validated_at: null, validation_error: "auth_failed_401" }]);
    expect(screen.getByTestId("aviso-so-decisao")).toBeInTheDocument();
  });

  it("Jev key and registered conversation AI key: does not warn", async () => {
    environment([]);
    await open([JEV, ANTHROPIC]);
    expect(screen.queryByTestId("aviso-so-decisao")).toBeNull();
  });
});

describe("Credentials screen — where Jev's key works", () => {
  const ACCEPT = { em: "2026-09-01T12:00:00.000Z", por: "44444444-4444-4444-8444-444444444444" };

  it("Jev on: the key he uses says \"Used on\" with his task", async () => {
    environment([]);
    database.settings = { jev: { ligado: true, modo: "observacao", aceite: ACCEPT } };
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).toHaveTextContent("Used in: Measure the conversation's mood");

    expect(screen.getAllByTestId("credencial-usada-em")).toHaveLength(1);
  });

  it("key changed: the line returns alone when the reread list brings the validated key", async () => {
    environment([]);
    database.settings = { jev: { ligado: true, modo: "decide", aceite: ACCEPT } };
    await open([{ ...JEV, validated_at: null }, ANTHROPIC]);
    expect(screen.queryByTestId("credencial-usada-em"), "chave em teste não sai para a rede").toBeNull();


    api.get.mockResolvedValue({ data: [JEV, ANTHROPIC] });
    await qc.invalidateQueries();
    expect(await screen.findByTestId("credencial-usada-em")).toHaveTextContent(
      "Used in: Measure the conversation's mood",
    );
  });

  it("agent choice only goes into \"Used in\" with an active intent router", async () => {
    environment([]);
    database.settings = { jev: { ligado: true, modo: "observacao", aceite: ACCEPT } };
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).not.toHaveTextContent("Choose which agent handles it");



    cleanup();
    database.roteadores = [{ id: "roteador-vazio", intencoes: [{ count: 0 }] }];
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).not.toHaveTextContent("Choose which agent handles it");

    cleanup();
    database.roteadores = [{ id: "roteador-ativo", intencoes: [{ count: 2 }] }];
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).toHaveTextContent("Choose which agent handles it");
  });

  it("reading the response to the follow-up only goes into \"Used in\" with a follow-up published with the \"Classify (IA)\" step", async () => {
    environment([]);
    database.settings = { jev: { ligado: true, modo: "observacao", aceite: ACCEPT } };
    const graph = (...types: string[]) => ({ graph: { nodes: types.map((type) => ({ type, config: { classes: ["quer", "não quer"] } })) } });
    const flow = (...types: string[]) => ({ versao: graph(...types) });
    database.fluxos = [flow("trigger", "action", "end")];
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).not.toHaveTextContent("Read the follow-up reply");

    cleanup();
    database.fluxos = [flow("trigger", "action", "ai_classify")];
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).toHaveTextContent("Read the follow-up reply");


    cleanup();
    database.fluxos = [];
    database.versoesEmCurso = [graph("trigger", "action", "ai_classify")];
    await open([JEV, ANTHROPIC]);
    expect(screen.getByTestId("credencial-usada-em")).toHaveTextContent("Read the follow-up reply");
  });

  it("Jev turned off: his key doesn't work at all", async () => {
    environment([]);
    database.settings = { jev: { ligado: false, modo: "observacao", aceite: ACCEPT } };
    await open([JEV, ANTHROPIC]);
    expect(screen.queryByTestId("credencial-usada-em")).toBeNull();
  });
});

describe("Credentials screen — what deleting Jev's key does", () => {
  const ACCEPT = { em: "2026-09-01T12:00:00.000Z", por: "44444444-4444-4444-8444-444444444444" };


  function deleteKeyInUse(): HTMLElement {
    const card = screen.getByTestId("credencial-usada-em").parentElement as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Delete credential" }));
    return screen.getByRole("alertdialog");
  }

  beforeEach(() => {
    environment([]);
    database.settings = { jev: { ligado: true, modo: "decide", aceite: ACCEPT } };
  });

  it("with the main AI measuring: it measures itself again", async () => {
    await open([JEV, ANTHROPIC]);
    expect(deleteKeyInUse()).toHaveTextContent(/The conversation's mood goes back to being measured only by your main AI\./);
  });

  it("no main AI: dialogue says climate stops being measured", async () => {
    database.iaPrincipal = false;
    await open([JEV]);
    const dialog = deleteKeyInUse();
    expect(dialog).toHaveTextContent(/The conversation's mood stops being measured:/);
    expect(dialog).not.toHaveTextContent(/volta a ser medido/);
  });

  it("there is another key left from Jev that passed the test: it does not say that Jev turns off", async () => {
    const moreNew = { ...JEV, id: "55555555-5555-4555-8555-555555555555", created_at: "2099-01-01T00:00:00.000Z" };
    await open([JEV, moreNew, ANTHROPIC]);
    const dialog = deleteKeyInUse();
    expect(dialog).toHaveTextContent(/Without it, it switches to its other key that already passed the test\./);
    expect(dialog).not.toHaveTextContent(/é desligado/);
  });

  it("Jev's key doesn't show 'In use by 0' next to 'Used by'", async () => {
    await open([JEV]);
    const card = screen.getByTestId("credencial-usada-em").parentElement as HTMLElement;
    expect(card).not.toHaveTextContent(/In use by/);
  });
});
