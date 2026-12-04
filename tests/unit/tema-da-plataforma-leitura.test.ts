import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TemaDeExtensao } from "@/lib/extensions/tema";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  valorDaInstalacao: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/instalacao/config", () => ({
  valorDaInstalacao: mocks.valorDaInstalacao,
  gravarPelaTela: vi.fn(),
  voltarAoAmbiente: vi.fn(),
}));

import {
  CHAVE_TEMA_DA_PLATAFORMA,
  conferirTemaDaPlataforma,
  cssDoTemaDaPlataforma,
  idDoTemaDaPlataforma,
  invalidarTemaDaPlataforma,
  temasInstaladosDaPlataforma,
} from "@/lib/extensions/tema-da-plataforma";

const THEME: TemaDeExtensao = {
  palette: "mist",
  claro: {
    "--color-bg": "#f6f6f4",
    "--color-border": "#e7e3da",
    "--color-accent": "var(--color-accent-600)",
    "--color-accent-600": "#33475b",
  },
  escuro: {
    "--color-bg": "#11151c",
    "--color-border": "#2a2f38",
    "--color-accent": "var(--color-accent-400)",
    "--color-accent-400": "#8fa8be",
  },
};

const INSTALLATION = {
  id: "11111111-1111-4111-8111-111111111111",
  publisher: "acme",
  name: "tema-do-cliente",
  version: "1.2.0",
  removed_at: null,
  extension_artifacts: { manifest: { contributions: { theme: THEME } } },
};

type Result = { data: unknown; error: unknown };

function customerFalse(result: () => Result) {
  const readings: string[] = [];
  const functionObjectnativecode = {
    select: () => functionObjectnativecode,
    eq: () => functionObjectnativecode,
    is: () => functionObjectnativecode,
    order: () => functionObjectnativecode,
    limit: () => functionObjectnativecode,
    maybeSingle: async () => result(),
    then: (ok: (v: Result) => unknown, failure?: (e: unknown) => unknown) =>
      Promise.resolve(result()).then(ok, failure),
  };
  return {
    leituras: readings,
    from: (table: string) => {
      readings.push(table);
      return functionObjectnativecode;
    },
  };
}

describe("platform theme reading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidarTemaDaPlataforma();
    mocks.valorDaInstalacao.mockResolvedValue({ valor: null, fonte: "env" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: null, error: null })));
  });

  it("no choice, does not consult any extension and does not emit CSS", async () => {
    const db = customerFalse(() => ({ data: null, error: null }));
    mocks.admin.mockReturnValue(db);

    expect(await cssDoTemaDaPlataforma(false)).toBeNull();
    expect(mocks.valorDaInstalacao).toHaveBeenCalledWith(CHAVE_TEMA_DA_PLATAFORMA);
    expect(db.leituras).toEqual([]);
  });

  it("with a chosen theme, the CSS comes out in `:root:root`, without accent and without the organization selector", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: INSTALLATION, error: null })));

    const css = await cssDoTemaDaPlataforma(false);

    expect(css).not.toBeNull();
    expect(css).toContain(":root:root {");
    expect(css).toContain(':root:root[data-theme="dark"] {');
    expect(css).toContain("--color-bg: #f6f6f4");
    expect(css).not.toContain("--color-accent");
    expect(css).not.toContain("body:has");
  });

  it("Installation removed (without current line) does not paint anything", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: null, error: null })));

    expect(await cssDoTemaDaPlataforma(false)).toBeNull();
  });

  it("failure of the bank does not launch: factory palette", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(
      customerFalse(() => ({ data: null, error: { message: "connection reset" } })),
    );

    await expect(cssDoTemaDaPlataforma(false)).resolves.toBeNull();
  });

  it("manifesto without a valid theme paints nothing", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(
      customerFalse(() => ({
        data: { ...INSTALLATION, extension_artifacts: { manifest: { contributions: {} } } },
        error: null,
      })),
    );

    expect(await cssDoTemaDaPlataforma(false)).toBeNull();
  });

  it("`?sem_css=1` turns off the sheet without touching the bench", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    const db = customerFalse(() => ({ data: INSTALLATION, error: null }));
    mocks.admin.mockReturnValue(db);

    expect(await cssDoTemaDaPlataforma(true)).toBeNull();
    expect(mocks.valorDaInstalacao).not.toHaveBeenCalled();
    expect(db.leituras).toEqual([]);
  });

  it("invalidation overturns the memo: the new choice is read on the next screen", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: INSTALLATION, error: null })));
    expect(await cssDoTemaDaPlataforma(false)).not.toBeNull();


    mocks.valorDaInstalacao.mockResolvedValue({ valor: null, fonte: "env" });
    invalidarTemaDaPlataforma();

    expect(await cssDoTemaDaPlataforma(false)).toBeNull();
  });
});

describe("what the Brand screen offers, and what the action gives", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidarTemaDaPlataforma();
  });

  it("the list only shows installations that declare a theme, with the label from the extensions screen", async () => {
    mocks.admin.mockReturnValue(
      customerFalse(() => ({
        data: [
          INSTALLATION,
          {
            id: "22222222-2222-4222-8222-222222222222",
            publisher: "acme",
            name: "sem-tema",
            version: "0.9.0",
            removed_at: null,
            extension_artifacts: { manifest: { contributions: {} } },
          },
        ],
        error: null,
      })),
    );

    const topics = await temasInstaladosDaPlataforma();

    expect(topics).toHaveLength(1);
    expect(topics[0]).toEqual({
      instalacaoId: INSTALLATION.id,
      rotulo: "acme/tema-do-cliente",
      versao: "1.2.0",
      tema: THEME,
    });
  });

  it("action check refuses installation that does not exist", async () => {
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: null, error: null })));

    expect(await conferirTemaDaPlataforma(INSTALLATION.id)).toEqual({
      ok: false,
      motivo: "nao_instalada",
    });
  });

  it("action conference accepts installation with valid theme and separate transport mesh", async () => {
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: INSTALLATION, error: null })));
    expect(await conferirTemaDaPlataforma(INSTALLATION.id)).toEqual({ ok: true, tema: THEME });

    mocks.admin.mockReturnValue(
      customerFalse(() => ({ data: null, error: { message: "timeout" } })),
    );
    expect(await conferirTemaDaPlataforma(INSTALLATION.id)).toEqual({
      ok: false,
      motivo: "banco_indisponivel",
    });
  });

  it("the recorded id is read from the platform key, and empty is absence", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: "   ", fonte: "banco" });
    expect(await idDoTemaDaPlataforma()).toBeNull();

    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    expect(await idDoTemaDaPlataforma()).toBe(INSTALLATION.id);
    expect(mocks.valorDaInstalacao).toHaveBeenCalledWith("APP_TEMA_DA_PLATAFORMA");
  });
});
