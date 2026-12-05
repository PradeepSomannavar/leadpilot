import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

const { listMock, upsertMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  upsertMock: vi.fn(),
}));

vi.mock("resend", () => ({

  Resend: vi.fn(function () {
    return { domains: { list: listMock }, emails: { send: vi.fn() } };
  }),
}));

import { conectarContaResendDaOrganizacao, desconectarContaResendDaOrganizacao } from "@/app/actions/settings/conectarContaResendDaOrganizacao";
import { decryptKey, byteaToBuffer } from "@/lib/crypto/aes_gcm";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), resolveActiveOrg: vi.fn(), isMfaOutstanding: vi.fn() }));
vi.mock("@/lib/auth/pode-administrar-empresa", () => ({ canManageCompany: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: vi.fn(() => false) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers({ "x-request-id": "req-1" })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/http/ip-do-cliente", () => ({ clientIpFromHeaders: vi.fn(() => "10.0.0.1") }));

const KEY_ORG = "re_org_key_1234567890";
const INPUT = { api_key: KEY_ORG, from_email: "contato@lojadaana.com" };


function adminClient(upsertResult: { data: unknown; error: unknown }) {
  const chain = { upsert: upsertMock };
  upsertMock.mockReturnValue({ select: async () => upsertResult });
  return { from: () => chain } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  listMock.mockResolvedValue({
    data: { data: [{ name: "lojadaana.com", status: "verified" }] },
    error: null,
  });

  vi.mocked(loadAuthUser).mockResolvedValue({ id: "user-1", support: null } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: "org-1", role: "admin" } as never);
  vi.mocked(canManageCompany).mockReturnValue(true as never);
  vi.mocked(isMfaOutstanding).mockResolvedValue(false as never);
});

describe("conectarContaResendDaOrganizacao", () => {
  it("records the ENCRYPTED key — never in the clear — and decrypts it back (criterion D)", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminClient({ data: [{ organization_id: "org-1" }], error: null }));

    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: true });

    const payload = upsertMock.mock.calls[0]![0];

    expect(JSON.stringify(payload)).not.toContain(KEY_ORG);

    const deciphered = decryptKey({
      ciphertext: byteaToBuffer(payload.api_key_ciphertext),
      iv: byteaToBuffer(payload.api_key_iv),
      tag: byteaToBuffer(payload.api_key_tag),
    });
    expect(deciphered).toBe(KEY_ORG);

    expect(payload.api_key_last4).toBe("7890");
    expect(payload.from_email).toBe("contato@lojadaana.com");
    expect(payload.organization_id).toBe("org-1");
  });

  it("the audit trail does NOT carry the key or the address (criterion D)", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminClient({ data: [{ organization_id: "org-1" }], error: null }));
    await conectarContaResendDaOrganizacao(INPUT);
    const meta = vi.mocked(audit).mock.calls[0]![0].metadata;
    expect(JSON.stringify(meta)).not.toContain(KEY_ORG);
    expect(JSON.stringify(meta)).not.toContain("lojadaana.com");
    expect(meta).toMatchObject({ dominio_verificado: true });
  });

  it("domain NOT verified → refusal with its own reason and NOTHING is recorded (criterion E)", async () => {
    listMock.mockResolvedValue({
      data: { data: [{ name: "lojadaana.com", status: "pending" }] },
      error: null,
    });
    vi.mocked(createAdminClient).mockReturnValue(adminClient({ data: [], error: null }));

    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: false, error: "dominio_nao_verificado", details: "lojadaana.com" });

    expect(upsertMock).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("key refused by Resend → `chave_recusada`, without recording", async () => {
    listMock.mockResolvedValue({ data: null, error: { name: "validation_error", message: "bad" } });
    vi.mocked(createAdminClient).mockReturnValue(adminClient({ data: [], error: null }));
    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: false, error: "chave_recusada" });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("crooked address is refusal of validation, before any call", async () => {
    const r = await conectarContaResendDaOrganizacao({ api_key: KEY_ORG, from_email: "nao-e-endereco" });
    expect(r.ok).toBe(false);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("recording that did not match line is `nao_gravou` — the screen cannot say connected", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminClient({ data: [], error: null }));
    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: false, error: "nao_gravou" });
  });

  it("gross recording error does not return to browser with credential content", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminClient({ data: null, error: { message: `invalid bytea ${KEY_ORG}` } }));
    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: false, error: "db_error" });
    expect(JSON.stringify(r)).not.toContain(KEY_ORG);
    expect(audit).not.toHaveBeenCalled();
  });

  it("no admin role is `forbidden_role`, and nothing is recorded", async () => {
    vi.mocked(canManageCompany).mockReturnValue(false as never);
    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: false, error: "forbidden_role" });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("MFA in debt is `mfa_required`", async () => {
    vi.mocked(isMfaOutstanding).mockResolvedValue(true as never);
    const r = await conectarContaResendDaOrganizacao(INPUT);
    expect(r).toEqual({ ok: false, error: "mfa_required" });
    expect(upsertMock).not.toHaveBeenCalled();
  });
});

describe("desconectarContaResendDaOrganizacao", () => {
  it("delete the organization line and audit", async () => {
    const deleteMock = vi.fn(async () => ({ error: null }));
    vi.mocked(createAdminClient).mockReturnValue({ from: () => ({ delete: () => ({ eq: deleteMock }) }) } as never);
    const r = await desconectarContaResendDaOrganizacao();
    expect(r).toEqual({ ok: true });
    expect(deleteMock).toHaveBeenCalledWith("organization_id", "org-1");
    expect(audit).toHaveBeenCalled();
  });

  it("gross deletion error does not return to browser", async () => {
    const deleteMock = vi.fn(async () => ({ error: { message: `database detail ${KEY_ORG}` } }));
    vi.mocked(createAdminClient).mockReturnValue({ from: () => ({ delete: () => ({ eq: deleteMock }) }) } as never);
    const r = await desconectarContaResendDaOrganizacao();
    expect(r).toEqual({ ok: false, error: "db_error" });
    expect(JSON.stringify(r)).not.toContain(KEY_ORG);
    expect(deleteMock).toHaveBeenCalledWith("organization_id", "org-1");
    expect(audit).not.toHaveBeenCalled();
  });
});
