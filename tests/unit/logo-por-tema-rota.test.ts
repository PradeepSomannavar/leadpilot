// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111", is_platform_admin: false },
  role: "admin",
  rpc: vi.fn(),
  upsert: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  audit: vi.fn(),
  eq: vi.fn(),
}));
const org = "22222222-2222-4222-8222-222222222222";
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => mocks.user,
  activeOrganizationWithoutGate: async () => ({
    orgId: "22222222-2222-4222-8222-222222222222",
    role: mocks.role,
    org_status: "active",
  }),
  isMfaOutstanding: async () => false,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>();
  const { loadAuthUser: userDoCase } = await import("@/lib/auth/server");
  return {
    ...real,


    requirePlatformAdminWrite: async () => {
      const u = await userDoCase();
      if (!u?.is_platform_admin) throw new Error("NEXT_REDIRECT;/admin/forbidden");
      return { user: { id: u.id }, platformAdmin: { user_id: u.id, scope: "full", mfa_required: false } };
    },
  };
});
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/branding/instalacao", () => ({ invalidateInstallationBranding: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({
        eq: (...args: unknown[]) => {
          mocks.eq(...args);
          return { maybeSingle: async () => ({ data: { settings: { branding: {} } } }) };
        },
      }),
      upsert: mocks.upsert,
    }),
    storage: { from: () => ({ upload: mocks.upload, remove: mocks.remove }) },
  }),
}));
import { POST, DELETE } from "@/app/api/v1/marca/logo/route";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.is_platform_admin = false;
  mocks.role = "admin";
  mocks.rpc.mockResolvedValue({ data: 1, error: null });
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.upload.mockResolvedValue({ error: null });
  mocks.remove.mockResolvedValue({ error: null });
  mocks.audit.mockResolvedValue(undefined);
});
async function post(theme?: string, scope = "organizacao") {
  const form = new FormData();
  form.set("escopo", scope);
  if (theme !== undefined) form.set("tema", theme);
  form.set(
    "file",
    new File(
      [
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
          "base64",
        ),
      ],
      "logo.png",
      { type: "image/png" },
    ),
  );
  return POST(
    await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
  );
}
describe("upload by theme", () => {
  it("omit theme continues recording of course", async () => {
    expect((await post()).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fn_definir_logo_por_tema_da_organizacao",
      expect.objectContaining({ p_org: org, p_tema: "claro" }),
    );
  });
  it("dark records only the installation field and audits the theme", async () => {
    mocks.user.is_platform_admin = true;
    expect((await post("escuro", "instalacao")).status).toBe(200);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, logo_dark_path: expect.stringMatching(/^platform\//) }),
      { onConflict: "id" },
    );
    expect(mocks.upsert.mock.calls[0]![0]).not.toHaveProperty("logo_path");
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ fields_changed: ["logo_dark_path"], tema: "escuro" }),
      }),
    );
  });
  it("refuse unknown theme before upload, bank or removal", async () => {
    expect((await post("inventado")).status).toBe(422);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("refuses to change installation logo to organization admin", async () => {
    expect((await post("escuro", "instalacao")).status).toBe(403);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("viewer cannot change the dark logo", async () => {
    mocks.role = "viewer";
    expect((await post("escuro")).status).toBe(403);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("remove dark only uses the session tenant and the requested theme", async () => {
    const response = await DELETE(
      new NextRequest("http://localhost/api/v1/marca/logo?escopo=organizacao&tema=escuro"),
    );
    expect(response.status).toBe(200);
    expect(mocks.eq).toHaveBeenCalledWith("id", org);
    expect(mocks.rpc).toHaveBeenCalledWith("fn_definir_logo_por_tema_da_organizacao", {
      p_org: org,
      p_actor: mocks.user.id,
      p_path: null,
      p_tema: "escuro",
    });
  });
});
