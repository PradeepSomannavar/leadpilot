import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";
import { fail } from "@/lib/api/wrappers";
import { signupConversationOwner } from "@/lib/contacts/creator-conversation";
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ cookieClient: true })),
}));
vi.mock("@/lib/legal/country-profile", async () => {
  const actual = await vi.importActual<typeof import("@/lib/legal/country-profile")>(
    "@/lib/legal/country-profile",
  );
  return { ...actual, organizationProfile: vi.fn(async () => actual.countryProfile("BR")) };
});
vi.mock("@/app/api/v1/contacts/_handler", () => ({ createContactHandler: vi.fn() }));
const id = "44444444-4444-4444-8444-444444444444";
const ctx = { params: Promise.resolve({ id }) };
const req = (body: object) =>
  new NextRequest("http://localhost/api/v1/leads/" + id + "/contact", {
    method: "POST",
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "user-a", idioma: "pt-BR" },
    org: { orgId: "org-a", role: "agent" },
  } as never);
  vi.mocked(createContactHandler).mockResolvedValue({
    contact: { id: "contact-a" },
    action: "created",
  } as never);
});
describe("creating a contact on a deal — authorization", () => {
    it("ignores the body's organization and link; uses the session and path card", async () => {
    const res = await POST(
      req({
        name: "Person",
        phone_number: "+5511999998888",
        organization_id: "org-alheia",
        contact_id: "existing",
      }),
      ctx,
    );
    expect(res.status).toBe(201);
    expect(createContactHandler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organization_id: "org-a",
        actor: { type: "user", id: "user-a", role: "agent" },
      }),
      expect.not.objectContaining({ organization_id: "org-alheia" }),
      id,
    );
  });
    it("read-only support stops before creation", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(fail("forbidden", "Read only", 403));
    expect((await POST(req({ phone_number: "+5511999998888" }), ctx)).status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
    expect(createContactHandler).not.toHaveBeenCalled();
  });
    it("a viewer without permission can't create", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Sem permissão", 403),
    });
    expect((await POST(req({ phone_number: "+5511999998888" }), ctx)).status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("agent", expect.anything());
    expect(createContactHandler).not.toHaveBeenCalled();
  });
    it("a phone without area code fails validation", async () => {
    expect((await POST(req({ name: "Person", phone_number: "2655-9389" }), ctx)).status).toBe(422);
    expect(createContactHandler).not.toHaveBeenCalled();
  });
});
describe("creating a contact on a deal — conversation owner in own mode", () => {
  const passedActor = () => vi.mocked(createContactHandler).mock.calls[0]![1].actor;
    it("an attendant owns the new conversation, and the body role is ignored", async () => {
    const res = await POST(
      req({ name: "Person", phone_number: "+5511999998888", role: "manager" }),
      ctx,
    );
    expect(res.status).toBe(201);
    expect(signupConversationOwner(passedActor(), "own")).toBe("user-a");
  });
    it("control: a manager still has no owner, as on the regular path", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "user-g", idioma: "pt-BR" },
      org: { orgId: "org-a", role: "manager" },
    } as never);
    const res = await POST(req({ name: "Person", phone_number: "+5511999998888" }), ctx);
    expect(res.status).toBe(201);
    expect(passedActor()).toEqual({ type: "user", id: "user-g", role: "manager" });
    expect(signupConversationOwner(passedActor(), "own")).toBeNull();
  });
});
