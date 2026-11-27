import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/grupos/servico", async (orig) => ({
  ...(await orig<typeof import("@/lib/grupos/servico")>()),
  criarDepsDeGrupos: vi.fn(() => ({})),
  listarGruposDoNumero: vi.fn(),
  alternarGrupo: vi.fn(),
  definirIaDoGrupo: vi.fn(),
}));

import { requireRole } from "@/lib/auth/require-role";
import { alternarGrupo, definirIaDoGrupo, GrupoError, listarGruposDoNumero } from "@/lib/grupos/servico";
import { GET, PUT } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: SESS }) };
const authorized = () =>
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: "u1" }, org: { orgId: ORG, role: "manager" } } as never);

beforeEach(() => vi.clearAllMocks());

describe("number's groups", () => {
  it("an agent cannot enable a group (the route requires a manager)", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", enabled: true }) }), ctx);
    expect(res.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.anything());
    expect(alternarGrupo).not.toHaveBeenCalled();
  });
  it("lists groups using the session organization, never the body", async () => {
    authorized();
    vi.mocked(listarGruposDoNumero).mockResolvedValue([{ chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true, iaResponde: false }]);
    const res = await GET(new NextRequest("http://x"), ctx);
    expect(res.status).toBe(200);
    expect(listarGruposDoNumero).toHaveBeenCalledWith(expect.anything(), { organizationId: ORG, channelSessionId: SESS });
  });
  it("enables a group", async () => {
    authorized();
    vi.mocked(alternarGrupo).mockResolvedValue({ enabled: true });
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", subject: "A", enabled: true, organization_id: "outra" }) }), ctx);
    expect(res.status).toBe(200);
    expect(alternarGrupo).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: ORG, groupChatId: "1@g.us", ligar: true, actorUserId: "u1" }));
  });
  it("an unconfirmed filter returns 502 and the group remains disabled", async () => {
    authorized();
    vi.mocked(alternarGrupo).mockRejectedValue(new GrupoError("filtro_nao_confirmado"));
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", enabled: true }) }), ctx);
    expect(res.status).toBe(502);
  });
  it("WhatsApp unavailable during listing returns a 502 error envelope, not a raw 500", async () => {
    authorized();
    vi.mocked(listarGruposDoNumero).mockRejectedValue(new Error("groups_422"));
    const res = await GET(new NextRequest("http://x"), ctx);
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("channel_unavailable");
    expect(body.error.message).toMatch(/did not respond/);
  });
  it("invalid body returns 400", async () => {
    authorized();
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "5568@c.us", enabled: "sim" }) }), ctx);
    expect(res.status).toBe(400);
  });

  // ── #2729 — the PER-GROUP setting "Allow AI to reply in this group" ────
  it("#2729: enables AI for a group without touching the WhatsApp filter", async () => {
    authorized();
    vi.mocked(definirIaDoGrupo).mockResolvedValue({ ia_responde: true });
    const res = await PUT(
      new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", ia_responde: true }) }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(definirIaDoGrupo).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: ORG, groupChatId: "1@g.us", iaResponde: true, actorUserId: "u1" }));
    expect(alternarGrupo).not.toHaveBeenCalled();
    // The same `organization_id` forged in the body that the test above proves is ignored.
    expect(vi.mocked(definirIaDoGrupo).mock.calls[0]![1]).not.toHaveProperty("organization_id");
  });

  it("#2729: a disabled group returns 409 — there is no setting to enable", async () => {
    authorized();
    vi.mocked(definirIaDoGrupo).mockRejectedValue(new GrupoError("grupo_desligado"));
    const res = await PUT(
      new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", ia_responde: true }) }),
      ctx,
    );
    expect(res.status).toBe(409);
  });

  it("#2729: a body with nothing to change returns 400", async () => {
    authorized();
    const res = await PUT(
      new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us" }) }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(alternarGrupo).not.toHaveBeenCalled();
    expect(definirIaDoGrupo).not.toHaveBeenCalled();
  });
});
