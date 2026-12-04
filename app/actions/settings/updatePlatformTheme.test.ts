import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  headers: vi.fn(),
  loadAuthUser: vi.fn(),
  requireAdminWriteOrReject: vi.fn(),
  gravarPelaTela: vi.fn(),
  voltarAoAmbiente: vi.fn(),
  conferirTemaDaPlataforma: vi.fn(),
  invalidarTemaDaPlataforma: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/escritaDeAdminOuRecusa", () => ({
  requireAdminWriteOrReject: mocks.requireAdminWriteOrReject,
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: mocks.loadAuthUser }));
vi.mock("@/lib/instalacao/config", () => ({
  gravarPelaTela: mocks.gravarPelaTela,
  voltarAoAmbiente: mocks.voltarAoAmbiente,
}));
vi.mock("@/lib/extensions/tema-da-plataforma", () => ({
  CHAVE_TEMA_DA_PLATAFORMA: "APP_TEMA_DA_PLATAFORMA",
  conferirTemaDaPlataforma: mocks.conferirTemaDaPlataforma,
  invalidarTemaDaPlataforma: mocks.invalidarTemaDaPlataforma,
}));

import { updatePlatformTheme } from "./updatePlatformTheme";

const ADMIN = { id: "00000000-0000-4000-8000-000000000001" };
const INSTALLATION = "11111111-1111-4111-8111-111111111111";
const THEME = {
  palette: "mist" as const,
  claro: { "--color-bg": "#f6f6f4" },
  escuro: { "--color-bg": "#11151c" },
};

describe("updatePlatformTheme", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.headers.mockResolvedValue(new Headers({ "x-request-id": "req-test" }));
    mocks.requireAdminWriteOrReject.mockResolvedValue({
      ok: true,
      ctx: { user: ADMIN, platformAdmin: { scope: "full" } },
    });
    mocks.loadAuthUser.mockResolvedValue({ support: null });
    mocks.gravarPelaTela.mockResolvedValue({ ok: true });
    mocks.voltarAoAmbiente.mockResolvedValue({ ok: true });
    mocks.conferirTemaDaPlataforma.mockResolvedValue({ ok: true, tema: THEME });
  });

  it("users who cannot write get the rejection, not the validator message", async () => {
    mocks.requireAdminWriteOrReject.mockResolvedValue({ ok: false, error: "forbidden" });

    for (const entrada of [INSTALLATION, null, 42]) {
      expect(await updatePlatformTheme(entrada)).toEqual({
        ok: false,
        error: "This action requires full access to the installation.",
      });
    }
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
    expect(mocks.voltarAoAmbiente).not.toHaveBeenCalled();
  });

  it("rejects a session with outstanding two-step verification", async () => {
    mocks.requireAdminWriteOrReject.mockResolvedValue({ ok: false, error: "mfa_required" });

    expect(await updatePlatformTheme(INSTALLATION)).toEqual({
      ok: false,
      error: "Confirm two-step verification.",
    });
  });

  it("rejects changes during administrative support", async () => {
    mocks.loadAuthUser.mockResolvedValue({ support: { status: "active" } });

    expect((await updatePlatformTheme(INSTALLATION)).ok).toBe(false);
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("a non-string, non-null input does not query the database", async () => {
    // `undefined` is intentional: only `null` means "None", and a payload
    // without the field must not clear the installation choice.
    for (const entrada of [42, { id: INSTALLATION }, "", "x".repeat(201), undefined]) {
      expect((await updatePlatformTheme(entrada)).ok).toBe(false);
    }
    expect(mocks.conferirTemaDaPlataforma).not.toHaveBeenCalled();
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("does not save when the installation does not exist in the database", async () => {
    mocks.conferirTemaDaPlataforma.mockResolvedValue({ ok: false, motivo: "nao_instalada" });

    expect(await updatePlatformTheme(INSTALLATION)).toEqual({
      ok: false,
      error: "That extension is no longer installed in this installation.",
    });
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("does not save when the installation has no valid theme", async () => {
    mocks.conferirTemaDaPlataforma.mockResolvedValue({ ok: false, motivo: "sem_tema" });

    expect(await updatePlatformTheme(INSTALLATION)).toEqual({
      ok: false,
      error: "The chosen extension doesn't offer a valid theme.",
    });
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("a database check failure asks for a retry and does not write", async () => {
    mocks.conferirTemaDaPlataforma.mockResolvedValue({
      ok: false,
      motivo: "banco_indisponivel",
    });

    expect(await updatePlatformTheme(INSTALLATION)).toEqual({
      ok: false,
      error: "We couldn't check the extension right now. Try again.",
    });
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("saves the installation ID, invalidates the memo, and audits the palette", async () => {
    expect(await updatePlatformTheme(INSTALLATION)).toEqual({ ok: true });

    expect(mocks.conferirTemaDaPlataforma).toHaveBeenCalledWith(INSTALLATION);
    expect(mocks.gravarPelaTela).toHaveBeenCalledWith("APP_TEMA_DA_PLATAFORMA", INSTALLATION, {
      ehSegredo: false,
      ator: ADMIN.id,
    });
    expect(mocks.invalidarTemaDaPlataforma).toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform_branding.updated",
        metadata: expect.objectContaining({
          fields_changed: ["platform_theme"],
          platform_theme: INSTALLATION,
          platform_theme_palette: "mist",
        }),
      }),
    );
  });

  it('"None" DELETES the row instead of saving an empty value', async () => {
    expect(await updatePlatformTheme(null)).toEqual({ ok: true });

    expect(mocks.voltarAoAmbiente).toHaveBeenCalledWith("APP_TEMA_DA_PLATAFORMA");
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
    expect(mocks.conferirTemaDaPlataforma).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ platform_theme: "nenhum" }),
      }),
    );
  });

  it("when the database rejects the write, the audit does not record a save that did not happen", async () => {
    mocks.gravarPelaTela.mockResolvedValue({ ok: false, motivo: "banco_recusou", detalhe: "x" });

    expect(await updatePlatformTheme(INSTALLATION)).toEqual({
      ok: false,
      error: "We couldn't save the theme to the installation database.",
    });
    expect(mocks.invalidarTemaDaPlataforma).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
