
import { beforeEach, describe, expect, it, vi } from "vitest";
const { conferirNoDns: checkInDns, carregar: load, oficial: official, admin, loggerError } = vi.hoisted(() => ({
  conferirNoDns: vi.fn(),
  carregar: vi.fn(),
  oficial: vi.fn(),
  admin: vi.fn(),
  loggerError: vi.fn(),
}));
vi.mock("@/lib/email/dominio-de-envio-dns", () => ({ conferirDominioDeEnvio: checkInDns }));
vi.mock("@/lib/email/resend-da-organizacao", () => ({
  carregarContaResend: load,
  dominioOficialDaContaResend: official,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: admin }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  isMfaOutstanding: vi.fn(),
}));
vi.mock("@/lib/auth/pode-administrar-empresa", () => ({ canManageCompany: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: loggerError } }));
import { conferirDominioDeEnvio } from "@/app/actions/settings/conferirDominioDeEnvio";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { supportWriteError } from "@/lib/impersonate/support";
import { dominioOficial } from "@/tests/fixtures/email-dominio-oficial";
const ACCOUNT = { apiKey: "re_fixture_apenas_unit", fromEmail: "contato@lojadaana.com" };
const DOMINIO = dominioOficial();
const DIAGNOSIS = {
  dominio: "lojadaana.com",
  registros: [],
  bloqueios: [],
  avisos: [],
  estadoNaResend: "verified",
  envioHabilitado: true,
  conferidoEm: "2026-10-26T12:00:00Z",
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadAuthUser).mockResolvedValue({ id: "user-1", support: null } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: "org-1", role: "admin" } as never);
  vi.mocked(canManageCompany).mockReturnValue(true);
  vi.mocked(isMfaOutstanding).mockResolvedValue(false);
  vi.mocked(supportWriteError).mockReturnValue(null);
  admin.mockReturnValue({ fixture: "admin" });
  load.mockResolvedValue(ACCOUNT);
  official.mockResolvedValue({ ok: true, dominio: DOMINIO });
  checkInDns.mockResolvedValue({ ok: true, diagnostico: DIAGNOSIS });
});
describe("ports come before credential, provider and DNS", () => {
  it.each(["sessao", "suporte", "tenant", "papel", "mfa"] as const)("bar %s no effect", async (port) => {
    if (port === "sessao") vi.mocked(loadAuthUser).mockResolvedValue(null as never);
    if (port === "suporte") vi.mocked(supportWriteError).mockReturnValue({ ok: false } as never);
    if (port === "tenant") vi.mocked(resolveActiveOrg).mockResolvedValue(null as never);
    if (port === "papel") vi.mocked(canManageCompany).mockReturnValue(false);
    if (port === "mfa") vi.mocked(isMfaOutstanding).mockResolvedValue(true);
    const error = {
      sessao: "unauthenticated",
      suporte: "forbidden_role",
      tenant: "forbidden_tenant",
      papel: "forbidden_role",
      mfa: "mfa_required",
    }[port];
    expect(await conferirDominioDeEnvio()).toEqual({ ok: false, error });
    expect(admin).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(official).not.toHaveBeenCalled();
    expect(checkInDns).not.toHaveBeenCalled();
    if (port === "papel") expect(isMfaOutstanding).not.toHaveBeenCalled();
  });
});
describe("the tenant account determines the domain", () => {
  it("extra arguments do not choose domain or organization", async () => {
    const r = await Reflect.apply(conferirDominioDeEnvio, undefined, [
      "servidor.interno",
      "org-invasora",
    ]);
    expect(load).toHaveBeenCalledWith({ fixture: "admin" }, "org-1");
    expect(official).toHaveBeenCalledWith(ACCOUNT);
    expect(checkInDns).toHaveBeenCalledWith(DOMINIO);
    expect(r).toEqual({ ok: true, diagnostico: DIAGNOSIS });
    expect(JSON.stringify(r)).not.toContain(ACCOUNT.apiKey);
  });
  it("absence of account does not consult provider or DNS", async () => {
    load.mockResolvedValue(null);
    expect(await conferirDominioDeEnvio()).toEqual({ ok: false, error: "conta_nao_conectada" });
    expect(official).not.toHaveBeenCalled();
    expect(checkInDns).not.toHaveBeenCalled();
  });
  it("unreadable account is a failure, without consulting as if it was not configured", async () => {
    load.mockRejectedValue(new Error(ACCOUNT.apiKey));
    const r = await conferirDominioDeEnvio();
    expect(r).toEqual({ ok: false, error: "conta_indisponivel" });
    expect(official).not.toHaveBeenCalled();
    expect(JSON.stringify(r)).not.toContain(ACCOUNT.apiKey);
  });
  it("official refusal remains named and does not do DNS", async () => {
    official.mockResolvedValue({ ok: false, motivo: "permissao_insuficiente" });
    expect(await conferirDominioDeEnvio()).toEqual({ ok: false, error: "permissao_insuficiente" });
    expect(checkInDns).not.toHaveBeenCalled();
  });
  it("invalid domain is refusal of the layer itself", async () => {
    checkInDns.mockResolvedValue({
      ok: false,
      motivo: "dominio_invalido",
      bloqueios: ["domínio inválido"],
    });
    expect(await conferirDominioDeEnvio()).toEqual({ ok: false, error: "dominio_invalido" });
  });
  it("unexpected exception becomes refusal without logging the transport message", async () => {
    checkInDns.mockRejectedValue(new Error(ACCOUNT.apiKey));
    expect(await conferirDominioDeEnvio()).toEqual({ ok: false, error: "consulta_indisponivel" });
    expect(loggerError).toHaveBeenCalled();
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain(ACCOUNT.apiKey);
  });
});
