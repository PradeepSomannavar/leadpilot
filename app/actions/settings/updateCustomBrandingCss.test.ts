import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  headers: vi.fn(),
  loadAuthUser: vi.fn(),
  requireAdminWriteOrReject: vi.fn(),
  gravarPelaTela: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/escritaDeAdminOuRecusa", () => ({
  requireAdminWriteOrReject: mocks.requireAdminWriteOrReject,
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: mocks.loadAuthUser }));
vi.mock("@/lib/installation/config", () => ({ saveFromScreen: mocks.gravarPelaTela }));

import { updateCustomBrandingCss } from "./updateCustomBrandingCss";

const ADMIN = { id: "00000000-0000-4000-8000-000000000001" };
const CSS = ".text-muted-foreground { color: #52645a; }";

describe("updateCustomBrandingCss", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.headers.mockResolvedValue(new Headers({ "x-request-id": "req-test" }));
    mocks.requireAdminWriteOrReject.mockResolvedValue({
      ok: true,
      ctx: { user: ADMIN, platformAdmin: { scope: "full" } },
    });
    mocks.loadAuthUser.mockResolvedValue({ support: null });
    mocks.gravarPelaTela.mockResolvedValue({ ok: true });
  });

  it("rejects non-text input without writing", async () => {
    const result = await updateCustomBrandingCss({ css: CSS } as never);

    expect(result.ok).toBe(false);
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("users without write access receive the rejection, not the validator message", async () => {
    mocks.requireAdminWriteOrReject.mockResolvedValue({ ok: false, error: "forbidden" });

    for (const entrada of ["body { color: red; }", { css: CSS } as never]) {
      expect(await updateCustomBrandingCss(entrada)).toEqual({
        ok: false,
        error: "This action requires full access to the installation.",
      });
    }
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("rejects insufficient platform scope", async () => {
    mocks.requireAdminWriteOrReject.mockResolvedValue({ ok: false, error: "forbidden_scope" });

    const result = await updateCustomBrandingCss(CSS);

    expect(result).toEqual({
      ok: false,
      error: "This action requires full access to the installation.",
    });
    expect(mocks.loadAuthUser).not.toHaveBeenCalled();
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("rejects a session with pending two-step verification", async () => {
    mocks.requireAdminWriteOrReject.mockResolvedValue({ ok: false, error: "mfa_required" });

    const result = await updateCustomBrandingCss(CSS);

    expect(result).toEqual({ ok: false, error: "Confirm two-step verification." });
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("rejects changes during administrative support", async () => {
    mocks.loadAuthUser.mockResolvedValue({ support: { status: "active" } });

    const result = await updateCustomBrandingCss(CSS);

    expect(result.ok).toBe(false);
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
  });

  it("saves the validated stylesheet and audits only metadata, not CSS", async () => {
    const result = await updateCustomBrandingCss({ claro: CSS, escuro: "" });

    expect(result).toEqual({ ok: true });
    expect(mocks.gravarPelaTela).toHaveBeenCalledWith("APP_CUSTOM_CSS", CSS, {
      ehSegredo: false,
      ator: ADMIN.id,
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform_branding.updated",
        metadata: expect.objectContaining({
          fields_changed: ["custom_css", "custom_css_dark"],
          css_rules: 1,
        }),
      }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain(CSS);
  });

  it("saves the dark theme under its own key and both stylesheets in one save", async () => {
    const DARK = ".card { background-color: #10261a; }";

    expect(await updateCustomBrandingCss({ claro: CSS, escuro: DARK })).toEqual({ ok: true });

    expect(mocks.gravarPelaTela).toHaveBeenCalledWith("APP_CUSTOM_CSS", CSS, {
      ehSegredo: false,
      ator: ADMIN.id,
    });
    expect(mocks.gravarPelaTela).toHaveBeenCalledWith("APP_CUSTOM_CSS_DARK", DARK, {
      ehSegredo: false,
      ator: ADMIN.id,
    });
    // The dark stylesheet is audited by its RULE COUNT, never its text.
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ css_dark_rules: 1 }),
      }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain(DARK);
  });

  it("an invalid dark theme rejects the ENTIRE save — the light theme is not saved either", async () => {
    const result = await updateCustomBrandingCss({
      claro: CSS,
      escuro: ".card { position: fixed; }",
    });

    expect(result.ok).toBe(false);
    expect(mocks.gravarPelaTela).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
