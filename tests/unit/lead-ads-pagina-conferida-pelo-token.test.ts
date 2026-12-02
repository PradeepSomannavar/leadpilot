import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  papel: "admin" as "manager" | "admin",
  fonte: null as Record<string, unknown> | null,
  update: vi.fn(),
  paginaDoToken: vi.fn(),
  decifrar: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => {
  const RANK = { viewer: 1, agent: 2, manager: 3, admin: 4 } as const;
  return {
    requireRole: async (minimum: keyof typeof RANK) =>
      RANK[h.papel] >= RANK[minimum]
        ? { ok: true, user: { id: "user-1", idioma: "pt" }, org: { orgId: "org-1", role: h.papel } }
        : { ok: false, response: new Response(null, { status: 403 }) },
  };
});
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customer("servidor") }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async () => "\\x0cifrado",
  decryptWebhookSecret: h.decifrar,
}));
vi.mock("@/lib/leads/lead-ads/respostas-na-meta", () => ({ paginaDoToken: h.paginaDoToken }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customer("sessao") }));


function customer(who: "sessao" | "servidor") {
  let recorded: Record<string, unknown> = {};
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    update: (patch: Record<string, unknown>) => {
      h.update(patch, who);
      recorded = patch;
      return chain;
    },
    maybeSingle: async () => ({ data: h.fonte, error: null }),
    single: async () => ({ data: { ...h.fonte, ...recorded }, error: null }),
  };
  return { from: () => chain };
}

import { PATCH } from "@/app/api/v1/webhook-sources/[id]/route";

const TOKEN = "EAAB".padEnd(64, "x");
const PAGE = "1029384756";

function patch(body: Record<string, unknown>) {
  const req = new NextRequest("http://localhost/api/v1/webhook-sources/fonte-1", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  return PATCH(req, { params: Promise.resolve({ id: "fonte-1" }) });
}

beforeEach(() => {
  h.papel = "admin";
  h.update.mockReset();
  h.paginaDoToken.mockReset();
  h.decifrar.mockReset();
  h.fonte = {
    id: "fonte-1",
    authorize_ai_on_capture: false,
    update_existing_lead_on_capture: false,
    reuse_open_lead_on_capture: false,
    secret_encrypted: null,
    meta_page_id: null,
    meta_page_token_encrypted: null,
    meta_lead_retrieval: false,
  };
});

describe("the Lead Ads source page", () => {
  it("anyone who is not an admin does not change the page — not even without touching the token", async () => {
    h.papel = "manager";
    const response = await patch({ meta_page_id: PAGE });
    expect(response.status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("the manager continues editing the rest of the source", async () => {
    h.papel = "manager";
    const response = await patch({ name: "Landing" });
    expect(response.status).toBe(200);
    expect(h.update.mock.calls[0]![1]).toBe("sessao");
  });

  it("page that the token does NOT read is rejected, and nothing is written", async () => {
    h.paginaDoToken.mockResolvedValue({ ok: true, pageId: "5555555555" });
    const response = await patch({ meta_page_id: PAGE, meta_page_token: TOKEN });
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("page_mismatch");
    expect(h.update).not.toHaveBeenCalled();
  });

  it("new token with blank page writes the page that the token reads", async () => {
    h.paginaDoToken.mockResolvedValue({ ok: true, pageId: PAGE });
    const response = await patch({ meta_page_id: null, meta_page_token: TOKEN });
    expect(response.status).toBe(200);
    expect(h.paginaDoToken).toHaveBeenCalledWith(TOKEN);
    expect(h.update.mock.calls[0]![0]).toMatchObject({ meta_page_id: PAGE });

    expect(h.update.mock.calls[0]![1]).toBe("servidor");
    const json = (await response.json()) as { data: Record<string, unknown> };
    expect(json.data.meta_page_id).toBe(PAGE);
    expect(json.data.has_meta_page_token).toBe(true);
    expect(json.data).not.toHaveProperty("meta_page_token_encrypted");
  });

  it("page without a recorded token is not saved", async () => {
    const response = await patch({ meta_page_id: PAGE });
    expect(response.status).toBe(422);
    expect(h.paginaDoToken).not.toHaveBeenCalled();
    expect(h.update).not.toHaveBeenCalled();
  });

  it("changing only the page checks against the ALREADY recorded token", async () => {
    h.fonte = { ...h.fonte, meta_page_token_encrypted: "\\x0cifrado" };
    h.decifrar.mockResolvedValue(TOKEN);
    h.paginaDoToken.mockResolvedValue({ ok: true, pageId: "5555555555" });
    const response = await patch({ meta_page_id: PAGE });
    expect(response.status).toBe(422);
    expect(h.paginaDoToken).toHaveBeenCalledWith(TOKEN);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("token that Meta does not confirm is rejected", async () => {
    h.paginaDoToken.mockResolvedValue({ ok: false, motivo: "recusada_pela_meta", detalhe: "http_400" });
    const response = await patch({ meta_page_token: TOKEN });
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("page_token_unverified");
    expect(h.update).not.toHaveBeenCalled();
  });

  it("remove the token leaving the page is declined; remove both passes", async () => {
    h.fonte = { ...h.fonte, meta_page_id: PAGE, meta_page_token_encrypted: "\\x0cifrado" };
    expect((await patch({ meta_page_token: null })).status).toBe(422);
    const response = await patch({ meta_page_token: null, meta_page_id: null, meta_lead_retrieval: false });
    expect(response.status).toBe(200);
    expect(h.update.mock.calls[0]![0]).toMatchObject({ meta_page_id: null, meta_page_token_encrypted: null });
  });
});
