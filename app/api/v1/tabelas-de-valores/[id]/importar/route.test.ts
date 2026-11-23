// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const currentState = vi.hoisted(() => ({
  jaImportado: false,
  importar: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: async () => ({
    ok: true,
    via: "session",
    organizationId: "org-a",
    idioma: "pt-BR",
    actor: { type: "user", id: "user-a" },
  }),
  tetoDeEscritaDoToken: async () => null,
}));
vi.mock("@/lib/api/corpo-com-teto", () => ({
  lerCorpoComTeto: async (req: Request) => ({ ok: true, corpo: req }),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/planilha/ler-arquivo", () => ({
  IMPORT_MAX_BYTES: 2 * 1024 * 1024,
  isCsvFilename: (n: string) => n.endsWith(".csv"),
  isXlsxFilename: (n: string) => n.endsWith(".xlsx"),
  parseImportFile: async () => ({ ok: true, sheet: {} }),
}));
vi.mock("@/lib/tabela-de-valores/planilha", () => ({
  lerPlanilhaDaTabelaDeValores: () => ({ colunasIgnoradas: [] }),
}));
vi.mock("@/lib/tabela-de-valores/store", () => ({
  buscarTabelaDeValores: async () => ({ id: "tabela-1" }),
  // Preview of an already imported spreadsheet: no new rows.
  previaDaPlanilha: async () => ({
    entram: [],
    fora: [{ linha: 2, codigo: "P1", motivo: "ja_existe_na_tabela" }],
    resumo: { ja_existe_na_tabela: 1 },
    total_linhas: 1,
  }),
  arquivoJaImportado: async () => currentState.jaImportado,
  importarTabelaDeValores: currentState.importar,
}));

import { POST } from "./route";

function requestData(): import("next/server").NextRequest {
  const form = new FormData();
  form.set("file", new File(["codigo;descricao\nP1;Procedimento"], "tabela.csv", { type: "text/csv" }));
  return new Request("http://localhost/api/v1/tabelas-de-valores/tabela-1/importar", {
    method: "POST",
    body: form,
  }) as unknown as import("next/server").NextRequest;
}

const ctx = { params: Promise.resolve({ id: "tabela-1" }) } as never;

beforeEach(() => {
  currentState.importar.mockReset();
  currentState.importar.mockResolvedValue({
    tabela_id: "tabela-1",
    inseridos: 0,
    ja_existe: 1,
    repetida: true,
    fora: [],
    resumo: {},
    total_linhas: 1,
  });
});

describe("POST /tabelas-de-valores/[id]/importar — the same spreadsheet again", () => {
  it("returns repetida: true rather than 422 for an already imported spreadsheet", async () => {
    currentState.jaImportado = true;
    const r = await POST(requestData(), ctx);
    expect(r.status).toBe(200);
    const requestBody = (await r.json()) as { data: { repetida: boolean; inseridos: number } };
    expect(requestBody.data.repetida).toBe(true);
    expect(requestBody.data.inseridos).toBe(0);
    expect(currentState.importar).toHaveBeenCalledTimes(1);
  });

  it("control: a NEW spreadsheet with no eligible rows is still rejected with 422 and nothing is imported", async () => {
    currentState.jaImportado = false;
    const r = await POST(requestData(), ctx);
    expect(r.status).toBe(422);
    expect(currentState.importar).not.toHaveBeenCalled();
  });
});
