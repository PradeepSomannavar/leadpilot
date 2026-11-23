import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { dispensarParDeContatos } from "@/lib/contacts/dispensar-par";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/contacts/dispensar-par", () => ({ dispensarParDeContatos: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_SESSION = "22222222-2222-4222-8222-222222222222";
const ORG_OTHER = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/contacts/duplicates/dismiss", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function callRoute(body: unknown): Promise<Response> {
  const { POST } = await import("./route");
  return POST(request(body));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID } as never,
    org: { orgId: ORG_SESSION, name: "Org" } as never,
  });
  vi.mocked(dispensarParDeContatos).mockResolvedValue({ ok: true, criada: true, candidatos: [A, B] });
});

describe("POST /contacts/duplicates/dismiss: authorization and validation", () => {
  it("without a manager role → 403, and dismissal is not attempted", async () => {
    // Mutation check: removing `requireRole("manager")` makes this test fail.
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: Response.json(
        { error: { code: "forbidden_role", message: "Juntar contatos exige papel de gerente ou acima." } },
        { status: 403 },
      ),
    } as never);

    const response = await callRoute({ contact_ids: [A, B] });

    expect(requireRole).toHaveBeenCalledWith("manager", expect.anything());
    expect(response.status).toBe(403);
    expect(dispensarParDeContatos).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("two identical IDs → 422, and nothing is written", async () => {
    const response = await callRoute({ contact_ids: [A, A] });

    expect(response.status).toBe(422);
    expect(dispensarParDeContatos).not.toHaveBeenCalled();
  });

  it("phone or email pair (the helper says par_forte) → 422 not_dismissable, without audit", async () => {
    vi.mocked(dispensarParDeContatos).mockResolvedValue({ ok: false, motivo: "par_forte" });

    const response = await callRoute({ contact_ids: [A, B] });
    const json = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(422);
    expect(json.error.code).toBe("not_dismissable");
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("POST /contacts/duplicates/dismiss: after the write", () => {
  it("records outside this organization (the helper says nao_encontrado) → 404, without audit", async () => {
    // Mutation check: removing the organization filter from the helper makes the case for
    // another organization find the records — that is proved by the invariant, not here.
    vi.mocked(dispensarParDeContatos).mockResolvedValue({ ok: false, motivo: "nao_encontrado" });

    const response = await callRoute({ contact_ids: [A, B] });
    const json = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(404);
    expect(json.error.code).toBe("not_found");
    expect(audit).not.toHaveBeenCalled();
  });

  it("new dismissal → 201 and ONE audit entry containing only the IDs", async () => {
    const response = await callRoute({ contact_ids: [A, B] });
    const json = (await response.json()) as { data: { candidates: string[]; criada: boolean } };

    expect(response.status).toBe(201);
    expect(json.data).toEqual({ candidates: [A, B], criada: true });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({
      action: "contact.duplicate_dismissed",
      organizationId: ORG_SESSION,
      actorUserId: USER_ID,
      metadata: { candidates: [A, B] },
    });
  });

  it("an existing dismissal (criada:false) → 200 and NO audit", async () => {
    // Mutation check: auditing every time instead of only when created makes this test fail.
    vi.mocked(dispensarParDeContatos).mockResolvedValue({ ok: true, criada: false, candidatos: [A, B] });

    const response = await callRoute({ contact_ids: [B, A] });

    expect(response.status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
  });

  it("the write uses the SESSION organization even if the body contains another", async () => {
    // Mutation check: reading `organization_id` from the body makes this test fail.
    const response = await callRoute({ contact_ids: [A, B], organization_id: ORG_OTHER });

    expect(response.status).toBe(201);
    expect(dispensarParDeContatos).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: ORG_SESSION, userId: USER_ID }),
    );
    const args = vi.mocked(dispensarParDeContatos).mock.calls[0]![1];
    expect(args.organizationId).not.toBe(ORG_OTHER);
  });
});
