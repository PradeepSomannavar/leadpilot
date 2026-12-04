// @vitest-environment node
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";

import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),
  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>();
  const { loadAuthUser: testUser } = await import("@/lib/auth/server");
  return {
    ...actual,
    // Use the test's user: the server owner passes; everyone else gets the
    // redirect from the real helper. Scope and MFA: lib/auth/requirePlatformAdmin.test.ts.
    requirePlatformAdminWrite: async () => {
      const u = await testUser();
      if (!u?.is_platform_admin) throw new Error("NEXT_REDIRECT;/admin/forbidden");
      return { user: { id: u.id }, platformAdmin: { user_id: u.id, scope: "full", mfa_required: false } };
    },
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
// Use the format from `caminhoNovoDoLogo` (uuid.png) so `podeApagar` denies
// the PREFIX, not a malformed name.
const INSTALLATION_LOGO = "platform/33333333-3333-4333-8333-333333333333.png";
const ORGANIZATION_LOGO = `${ORG_ID}/44444444-4444-4444-8444-444444444444.png`;

/** Only the 8 bytes `farejarTipo` needs to recognize PNG (RFC 2083 §3.1). */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

function pngFile(): File {
  return new File([PNG_BYTES], "logo.png", { type: "image/png" });
}

function createAdminSpy(previousOrganizationLogo: string | null = null) {
  const fromCalls: string[] = [];
  const rpcCalls: Array<{ nome: string; args: unknown }> = [];
  const removeCalls: string[] = [];
  const upsertCalls: Array<Record<string, unknown>> = [];

  const client = {
    from: (table: string) => {
      fromCalls.push(table);
      const row =
        table === "organizations" && previousOrganizationLogo
          ? { settings: { branding: { logo_path: previousOrganizationLogo } } }
          : null;
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: row, error: null }),
        upsert: async (values: Record<string, unknown>) => {
          upsertCalls.push(values);
          return { error: null };
        },
      };
      return builder;
    },
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ nome: name, args });
      return { data: 1, error: null };
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async (paths: string[]) => {
          removeCalls.push(...paths);
          return { error: null };
        },
      }),
    },
  };

  return { client, fromChamadas: fromCalls, rpcChamadas: rpcCalls, removeChamadas: removeCalls, upsertChamadas: upsertCalls };
}

function organizationAdminUser(): AuthUser {
  return {
    id: USER_ID,
    email: "admin@org.test",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "admin" }],
  } as AuthUser;
}

function serverOwnerUser(): AuthUser {
  return {
    id: USER_ID,
    email: "dono@instalacao.test",
    full_name: null,
    avatar_url: null,
    is_platform_admin: true,
    idioma: "en",
    organizations: [],
  } as AuthUser;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "admin", org_status: "active" } as never);
});

describe("POST /api/v1/marca/logo — organization scope never touches platform_branding", () => {
  it("upload with scope=organization never calls .from(\"platform_branding\")", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(organizationAdminUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const form = new FormData();
    form.set("escopo", "organizacao");
    form.set("file", pngFile());

    const { POST } = await import("./route");
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    expect(
      spy.fromChamadas,
      "escopo=organizacao chamou .from() na tabela da INSTALAÇÃO",
    ).not.toContain("platform_branding");
    // POSITIVE control: the write used the correct path — otherwise, "did not call
    // platform_branding" would be indistinguishable from "did not write anything".
    expect(spy.rpcChamadas.map((r) => r.nome)).toContain("fn_definir_logo_por_tema_da_organizacao");
  });
  it("a support_readonly platform admin who is an org viewer cannot change the organization's logo", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      ...organizationAdminUser(), is_platform_admin: true, platform_admin_scope: "support_readonly",
    } as AuthUser);
    vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "viewer", org_status: "active" } as never);
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);
    const form = new FormData();
    form.set("escopo", "organizacao");
    form.set("file", pngFile());
    const { POST } = await import("./route");
    const res = await POST(await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }));
    expect(res.status).toBe(403);
    expect(spy.fromChamadas).toHaveLength(0);
  });
});

describe("DELETE /api/v1/marca/logo — organization scope never deletes under the installation prefix", () => {
  it("DELETE with scope=organization neither calls .from(\"platform_branding\") nor deletes files under platform/", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(organizationAdminUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const { DELETE } = await import("./route");
    const res = await DELETE(
      new NextRequest("http://localhost/api/v1/marca/logo?escopo=organizacao", { method: "DELETE" }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    expect(
      spy.fromChamadas,
      "DELETE de escopo=organizacao chamou .from() na tabela da INSTALAÇÃO",
    ).not.toContain("platform_branding");
    expect(
      spy.removeChamadas.some((filePath) => filePath.startsWith("platform/")),
      `DELETE de escopo=organizacao removeu arquivo sob o prefixo da instalação: ${spy.removeChamadas.join(", ")}`,
    ).toBe(false);
  });

  it("does not delete a previous logo tampered with to point to platform/ and logs the denial", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(organizationAdminUser());
    const spy = createAdminSpy(INSTALLATION_LOGO);
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);
    const failure = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    onTestFinished(() => failure.mockRestore());

    const { DELETE } = await import("./route");
    const res = await DELETE(
      new NextRequest("http://localhost/api/v1/marca/logo?escopo=organizacao", { method: "DELETE" }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    expect(
      spy.removeChamadas,
      "DELETE de escopo=organizacao apagou o logo da INSTALAÇÃO a partir de um caminho adulterado",
    ).toEqual([]);
    expect(spy.fromChamadas).not.toContain("platform_branding");
    // A silent denial would be indistinguishable from "there was nothing to delete".
    expect(failure).toHaveBeenCalledWith(
      expect.stringContaining("recusei apagar"),
      expect.objectContaining({ caminho_recusado: INSTALLATION_LOGO }),
    );
  });

  it("positive control: deletes the previous logo inside the organization prefix", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(organizationAdminUser());
    const spy = createAdminSpy(ORGANIZATION_LOGO);
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const { DELETE } = await import("./route");
    const res = await DELETE(
      new NextRequest("http://localhost/api/v1/marca/logo?escopo=organizacao", { method: "DELETE" }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    // Without this, "did not delete under platform/" would be indistinguishable
    // from "never reached the remove spy".
    expect(spy.removeChamadas).toEqual([ORGANIZATION_LOGO]);
  });
});

describe("escopo=instalacao — only the server owner can access it, without touching the organization", () => {
  it("returns 403 to an ORGANIZATION admin who is not a platform admin before any write", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(organizationAdminUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const form = new FormData();
    form.set("escopo", "instalacao");
    form.set("file", pngFile());

    const { POST } = await import("./route");
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
    );

    expect(res.status).toBe(403);
    expect(spy.fromChamadas, "recusou tarde: já tinha ido ao banco").toHaveLength(0);
    expect(spy.rpcChamadas).toHaveLength(0);
  });

  it("the server owner writes to platform_branding without touching the organization", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(serverOwnerUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const form = new FormData();
    form.set("escopo", "instalacao");
    form.set("file", pngFile());

    const { POST } = await import("./route");
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    expect(spy.fromChamadas).toContain("platform_branding");
    expect(
      spy.fromChamadas,
      "escopo=instalacao chamou .from() na tabela da ORGANIZAÇÃO",
    ).not.toContain("organizations");
    expect(spy.rpcChamadas).toHaveLength(0);
  });
});

describe("peca=icone — the tab icon writes favicon_path only at installation scope", () => {
  it("the server owner uploads the icon, writing favicon_path without touching the logo", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(serverOwnerUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const form = new FormData();
    form.set("escopo", "instalacao");
    form.set("peca", "icone");
    form.set("file", pngFile());

    const { POST } = await import("./route");
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    expect(spy.upsertChamadas).toHaveLength(1);
    const saved = spy.upsertChamadas[0] ?? {};
    expect(saved.favicon_path).toMatch(/^platform\/[0-9a-f-]{36}\.png$/);
    expect(saved, "o ícone sobrescreveu o logo").not.toHaveProperty("logo_path");
    expect(saved).not.toHaveProperty("logo_dark_path");
  });

  it("deleting the icon clears favicon_path without touching the logo", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(serverOwnerUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const { DELETE } = await import("./route");
    const res = await DELETE(
      new NextRequest("http://localhost/api/v1/marca/logo?escopo=instalacao&peca=icone", {
        method: "DELETE",
      }),
    );

    expect(res.status, await res.clone().text()).toBe(200);
    expect(spy.upsertChamadas).toEqual([
      expect.objectContaining({ favicon_path: null }),
    ]);
    expect(spy.upsertChamadas[0]).not.toHaveProperty("logo_path");
  });

  it("rejects escopo=organizacao with peca=icone with a 422 without touching the database or storage", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(organizationAdminUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const form = new FormData();
    form.set("escopo", "organizacao");
    form.set("peca", "icone");
    form.set("file", pngFile());

    const { POST } = await import("./route");
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
    );

    expect(res.status).toBe(422);
    expect(spy.fromChamadas).toHaveLength(0);
    expect(spy.rpcChamadas).toHaveLength(0);
  });

  it("rejects an unknown asset with 422", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(serverOwnerUser());
    const spy = createAdminSpy();
    vi.mocked(createAdminClient).mockReturnValue(spy.client as never);

    const form = new FormData();
    form.set("escopo", "instalacao");
    form.set("peca", "fundo");
    form.set("file", pngFile());

    const { POST } = await import("./route");
    const res = await POST(
      await pedidoComTamanho("http://localhost/api/v1/marca/logo", { method: "POST", body: form }),
    );

    expect(res.status).toBe(422);
    expect(spy.upsertChamadas).toHaveLength(0);
  });
});
