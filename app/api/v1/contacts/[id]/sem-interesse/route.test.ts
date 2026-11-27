import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { desfazerSemInteresse, registrarSemInteresse } from "@/lib/lgpd/registrar-sem-interesse";

import { DELETE, POST } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/lgpd/registrar-sem-interesse", () => ({
  registrarSemInteresse: vi.fn(),
  desfazerSemInteresse: vi.fn(),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const USER = "44444444-4444-4444-8444-444444444444";

const context = (id = CONTACT) => ({ params: Promise.resolve({ id }) });
const req = (method: "POST" | "DELETE", body?: unknown) =>
  new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/sem-interesse`, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "en" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(registrarSemInteresse).mockResolvedValue({ gravado: true, negociosFechados: 1, followupsEncerrados: 0 });
  vi.mocked(desfazerSemInteresse).mockResolvedValue({ desfeito: true });
});

describe("POST — mark as not interested", () => {
  it("lets an agent mark the contact using the SESSION organization, never the body", async () => {
    const r = await POST(req("POST", { organization_id: "99999999-9999-4999-8999-999999999999" }), context());
    expect(r.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "contacts" }));
    expect(registrarSemInteresse).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: ORG,
        contactId: CONTACT,
        origem: "ficha",
        actor: { type: "user", id: USER },
      }),
    );
    expect(await r.json()).toMatchObject({ data: { gravado: true, negocios_fechados: 1 } });
  });

  it("returns 403 without writing when the required role is missing", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden", "Acesso negado.", 403) });
    expect((await POST(req("POST"), context())).status).toBe(403);
    expect(registrarSemInteresse).not.toHaveBeenCalled();
  });

  it("rejects read-only support before any side effect", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: USER,
      is_platform_admin: true,
      support: { organization_id: ORG, status: "active", access_mode: "support_readonly" },
    } as Awaited<ReturnType<typeof loadAuthUser>>);
    expect((await POST(req("POST"), context())).status).toBe(403);
    expect((await DELETE(req("DELETE"), context())).status).toBe(403);
    expect(registrarSemInteresse).not.toHaveBeenCalled();
    expect(desfazerSemInteresse).not.toHaveBeenCalled();
  });

  it("returns 422 for a malformed ID", async () => {
    expect((await POST(req("POST"), context("nao-e-uuid"))).status).toBe(422);
    expect(registrarSemInteresse).not.toHaveBeenCalled();
  });

  it.each([
    ["nao_encontrado", 404],
    ["anonimizado", 403],
    ["erro", 500],
  ] as const)("desfecho %s → %i", async (motivo, status) => {
    vi.mocked(registrarSemInteresse).mockResolvedValue({ gravado: false, motivo });
    expect((await POST(req("POST"), context())).status).toBe(status);
  });

  it("returns 200 without recording another opt-out if one already exists (idempotent)", async () => {
    vi.mocked(registrarSemInteresse).mockResolvedValue({ gravado: false, motivo: "ja_recusado", negociosFechados: 0, followupsEncerrados: 0 });
    const r = await POST(req("POST"), context());
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ data: { gravado: false } });
  });
});

describe("DELETE — undo the opt-out (LGPD tab)", () => {
  it("lets only an administrator undo the opt-out", async () => {
    const r = await DELETE(req("DELETE"), context());
    expect(r.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.objectContaining({ resource: "contacts" }));
    expect(desfazerSemInteresse).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: ORG, contactId: CONTACT }),
    );
  });

  it("returns 200 with no effect when there is no opt-out, and 404 for an outside contact", async () => {
    vi.mocked(desfazerSemInteresse).mockResolvedValue({ desfeito: false, motivo: "sem_recusa" });
    expect((await DELETE(req("DELETE"), context())).status).toBe(200);
    vi.mocked(desfazerSemInteresse).mockResolvedValue({ desfeito: false, motivo: "nao_encontrado" });
    expect((await DELETE(req("DELETE"), context())).status).toBe(404);
  });
});
