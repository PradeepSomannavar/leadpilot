import { beforeEach, describe, expect, it, vi } from "vitest";
import { fail } from "@/lib/api/wrappers";
import { POST } from "@/app/api/v1/leads/[id]/conversion/retry/route";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const id = "12345678-1234-4234-8234-123456789012";
const rpc = vi.fn();
const call = () =>
  POST(
    new Request("https://example.test", {
      method: "POST",
      body: JSON.stringify({ organization_id: "atacante" }),
    }),
    { params: Promise.resolve({ id }) },
  );
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: "org-da-sessao" },
    user: { id: "admin" },
  } as never);
  vi.mocked(createAdminClient).mockReturnValue({ rpc } as never);
  rpc.mockResolvedValue({ data: true, error: null });
});
describe("authorized reprocessing", () => {
  it("uses session organization, requires admin and audits scheduling", async () => {
    expect((await call()).status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.anything());
    expect(rpc).toHaveBeenCalledWith("fn_solicitar_reenvio_conversao", {
      p_org: "org-da-sessao",
      p_lead: id,
    });
    expect(audit).toHaveBeenCalledOnce();
  });
  it("select qualification without repeating the purchase event", async () => {
    const answer = await POST(
      new Request("https://example.test?event_name=QualifiedLead", { method: "POST" }),
      { params: Promise.resolve({ id }) },
    );
    expect(answer.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("fn_solicitar_reenvio_conversao", {
      p_org: "org-da-sessao",
      p_lead: id,
      p_event: "QualifiedLead",
    });
  });
  it("accepts event from a configured step (0436)", async () => {
    const stage = "stage:11111111-1111-4111-8111-111111111111";
    const answer = await POST(
      new Request(`https://example.test?event_name=${encodeURIComponent(stage)}`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(answer.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("fn_solicitar_reenvio_conversao", {
      p_org: "org-da-sessao",
      p_lead: id,
      p_event: stage,
    });
  });
  it("refuses step with malformed identifier", async () => {
    expect(
      (
        await POST(new Request("https://example.test?event_name=stage:1%27%3B--", { method: "POST" }), {
          params: Promise.resolve({ id }),
        })
      ).status,
    ).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("refuses arbitrary event before accessing the bank", async () => {
    expect(
      (
        await POST(new Request("https://example.test?event_name=Inventado", { method: "POST" }), {
          params: Promise.resolve({ id }),
        })
      ).status,
    ).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("repetition without effect does not generate audit", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect((await call()).status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
  });
  it("read-only support does not write", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(fail("forbidden_role", "Sem permissão", 403));
    expect((await call()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("insufficient paper does not reach PRC", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Sem permissão", 403),
    });
    expect((await call()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("persistence error does not inform scheduling", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "erro privado" } });
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("erro privado");
  });
});
