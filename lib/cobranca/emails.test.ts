import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, filtros, valorDoFiltro, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ enviar: vi.fn(), aviso: vi.fn() }));
vi.mock("@/lib/email/roteador", () => ({ sendEmail: h.enviar }));
vi.mock("@/lib/branding/saida", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/branding/saida")>()),
  marcaDaSaida: async () => ({ nome: "Revenda", logoUrl: null, accent: "#336699", accentFg: "#ffffff", origens: { nome: "padrao", cor: "padrao" } }),
}));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.exemplo.com/" } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.aviso, error: vi.fn(), info: vi.fn() } }));

import { avisarTrocaDeChave, emailDoAdminDaEmpresa, enviarAvisoAosAdmins } from "./emails";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const TEXT = { titulo: "We haven't detected the payment for 05/10", corpo: "Pague pelo link.", severidade: "warn" as const };

const FAILURE_OF_AUTH = { data: { user: null }, error: { name: "AuthRetryableFetchError", status: 503, code: undefined } };

function mount(reply: (c: Cadeia) => Resposta, { authFalhaPara: authFailureTo = [] as string[] } = {}) {
  const database = bancoFalso(reply);
  const admin = {
    ...database.cliente,
    auth: {
      admin: {
        getUserById: async (id: string) =>
          authFailureTo.includes(id) ? FAILURE_OF_AUTH : { data: { user: { email: `${id}@exemplo.com` } }, error: null },
      },
    },
  };
  return { admin: admin as never, banco: database };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.enviar.mockResolvedValue({ ok: true, via: "smtp" });
});

describe("Send administrator notice", () => {
  it("⭐ One email per active company administrator, with the payment link in the button", async () => {
    const { admin, banco: databaseLocal } = mount(() => ({ data: [{ user_id: "ana" }, { user_id: "bia" }] }));
    await enviarAvisoAosAdmins(admin, { id: ORG, idioma: "en" }, TEXT, "https://invoice.stripe.com/i/x");
    expect(filtros(databaseLocal.cadeias[0]!)).toEqual([
      ["eq", "organization_id", ORG],
      ["eq", "role", "admin"],
      ["is", "revoked_at", null],
    ]);
    expect(h.enviar).toHaveBeenCalledTimes(2);
    expect(h.enviar.mock.calls.map((c) => c[0].to)).toEqual(["ana@exemplo.com", "bia@exemplo.com"]);
    expect(h.enviar.mock.calls[0]?.[0].html).toContain('href="https://invoice.stripe.com/i/x"');
    expect(h.enviar.mock.calls[0]?.[0].subject).toBe("We haven't detected the payment for 05/10 — Revenda");
  });

  it("Without a payment link, the button opens plan and billing", async () => {
    const { admin } = mount(() => ({ data: [{ user_id: "ana" }] }));
    await enviarAvisoAosAdmins(admin, { id: ORG, idioma: "en" }, TEXT, null);
    expect(h.enviar.mock.calls[0]?.[0].html).toContain('href="https://crm.exemplo.com/app/settings/billing"');
  });

  it("⭐ SMTP rejection does not throw and logs without the address", async () => {
    h.enviar.mockResolvedValue({ ok: false, error: "sender_rejected", via: "smtp" });
    const { admin } = mount(() => ({ data: [{ user_id: "ana" }] }));
    await expect(enviarAvisoAosAdmins(admin, { id: ORG, idioma: "en" }, TEXT, null)).resolves.toBeUndefined();
    expect(h.aviso).toHaveBeenCalledWith("cobranca.email_nao_saiu", { organization_id: ORG, erro: "sender_rejected", via: "smtp" });
    expect(JSON.stringify(h.aviso.mock.calls)).not.toContain("@exemplo.com");
  });

  it("Auth failure reading one administrator still permits delivery to the others on a best-effort basis", async () => {
    const { admin } = mount(() => ({ data: [{ user_id: "ana" }, { user_id: "bia" }] }), { authFalhaPara: ["ana"] });
    await enviarAvisoAosAdmins(admin, { id: ORG, idioma: "en" }, TEXT, null);
    expect(h.enviar.mock.calls.map((c) => c[0].to)).toEqual(["bia@exemplo.com"]);
  });

  it("Failed administrator reading neither throws nor sends", async () => {
    const { admin } = mount(() => ({ error: { code: "57014", message: "timeout" } }));
    await expect(enviarAvisoAosAdmins(admin, { id: ORG, idioma: "en" }, TEXT, null)).resolves.toBeUndefined();
    expect(h.enviar).not.toHaveBeenCalled();
  });
});

describe("Notify key change", () => {
  it("Full-access owners receive the old and new key's last 4 characters, never the key", async () => {
    const { admin, banco: databaseLocal2 } = mount(() => ({ data: [{ user_id: "dono" }] }));
    await avisarTrocaDeChave(admin, { antigo: "1234", novo: "5678" });
    expect(filtros(databaseLocal2.cadeias[0]!)).toEqual([["eq", "scope", "full"], ["is", "revoked_at", null]]);
    expect(h.enviar.mock.calls[0]?.[0].subject).toContain("…1234 → …5678");
    expect(h.enviar.mock.calls[0]?.[0].html).toContain('href="https://crm.exemplo.com/admin/cobranca"');
  });
});

describe("emailDoAdminDaEmpresa — customer email when the owner generates a link", () => {
  const withOwners = (owners: string[], admins: (c: Cadeia) => string[]) =>
    mount((c) => ({ data: (c.tabela === "platform_admins" ? owners : admins(c)).map((user_id) => ({ user_id })) }));

  it("⭐ Returns the oldest active administrator, ordered by created_at and filtered by organization", async () => {
    const { admin, banco: databaseLocal3 } = withOwners([], () => ["ana", "bia"]);
    expect(await emailDoAdminDaEmpresa(admin, ORG)).toBe("ana@exemplo.com");
    const read = databaseLocal3.cadeias.find((c) => c.tabela === "user_organizations")!;
    expect(filtros(read)).toEqual([
      ["eq", "organization_id", ORG],
      ["eq", "role", "admin"],
      ["is", "revoked_at", null],
      ["eq", "provisional_until_handover", false],
    ]);
    expect(argumentos(read, "order")).toEqual(["created_at"]);
    expect(filtros(databaseLocal3.cadeias.find((c) => c.tabela === "platform_admins")!)).toEqual([["is", "revoked_at", null]]);
  });

  it("⭐ The owner's temporary membership is not a company administrator: pending invitation → null (409 empresa_sem_email)", async () => {
    const { admin } = withOwners([], (c) => (valorDoFiltro(c, "eq", "provisional_until_handover") === false ? [] : ["dono"]));
    expect(await emailDoAdminDaEmpresa(admin, ORG)).toBeNull();
    await enviarAvisoAosAdmins(admin, { id: ORG, idioma: "en" }, TEXT, null);
    expect(h.enviar.mock.calls.map((c) => c[0].to)).toEqual(["dono@exemplo.com"]);
  });

  it("⭐ For a pre-0237 company, the owner membership is nontemporary and oldest but still excluded", async () => {
    const { admin } = withOwners(["dono"], () => ["dono", "cliente"]);
    expect(await emailDoAdminDaEmpresa(admin, ORG)).toBe("cliente@exemplo.com");
  });

  it("⭐ An old undelivered company whose only administrator is the owner returns null (409 empresa_sem_email)", async () => {
    const { admin } = withOwners(["dono"], () => ["dono"]);
    expect(await emailDoAdminDaEmpresa(admin, ORG)).toBeNull();
  });

  it("Returns null when no administrator has an email", async () => {
    const { admin } = withOwners([], () => []);
    expect(await emailDoAdminDaEmpresa(admin, ORG)).toBeNull();
  });

  it("Throws on administrator read failure so the caller decides, never null misread as no administrator", async () => {
    const { admin } = mount((c) => (c.tabela === "platform_admins" ? { data: [] } : { error: { code: "57014", message: "timeout" } }));
    await expect(emailDoAdminDaEmpresa(admin, ORG)).rejects.toThrow("unreadable admins (57014)");
  });

  it("⭐ Auth failure reading the oldest administrator throws instead of saving the second email at the provider", async () => {
    const { admin } = mount((c) => ({ data: c.tabela === "platform_admins" ? [] : [{ user_id: "ana" }, { user_id: "bia" }] }), {
      authFalhaPara: ["ana"],
    });
    await expect(emailDoAdminDaEmpresa(admin, ORG)).rejects.toThrow("unreadable admin email (503)");
  });

  it("⭐ Auth failure reading the only administrator throws 500, never a false 409 for no administrator email", async () => {
    const { admin } = mount((c) => ({ data: c.tabela === "platform_admins" ? [] : [{ user_id: "ana" }] }), { authFalhaPara: ["ana"] });
    await expect(emailDoAdminDaEmpresa(admin, ORG)).rejects.toThrow("unreadable admin email");
  });

  it("Throws if owner reading fails so the owner's email cannot leak to the provider", async () => {
    const { admin } = mount((c) => (c.tabela === "platform_admins" ? { error: { code: "57014", message: "timeout" } } : { data: [{ user_id: "ana" }] }));
    await expect(emailDoAdminDaEmpresa(admin, ORG)).rejects.toThrow("unreadable owners (57014)");
  });
});
