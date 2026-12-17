// @vitest-environment node













import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import {
  isRequiredSignatureMissing,
  optionWithoutSignature,
} from "@/lib/webhooks/subscription-authorization";



const route = vi.hoisted(() => ({
  fonte: null as Record<string, unknown> | null,
  update: vi.fn(),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "user-1", idioma: "pt" },
    org: { orgId: "org-1", role: "manager" },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      update: (...args: unknown[]) => {
        route.update(...args);
        return chain;
      },
      maybeSingle: async () => ({ data: route.fonte, error: null }),
      single: async () => ({ data: { ...route.fonte, secret_encrypted: null }, error: null }),
    };
    return { from: () => chain };
  },
}));

import { PATCH } from "@/app/api/v1/webhook-sources/[id]/route";

const WITHOUT_SECRET = { authorize_ai_on_capture: false, secret_encrypted: null };
const WITH_SECRET = { authorize_ai_on_capture: false, secret_encrypted: "cifrado" };
const ENCRYPTED = "cifrado";

describe("the option to update the card through integration requires a subscription (#2316)", () => {
  it("⭐ call without signature at source: decline by pointing to the right option", () => {
    expect(
      optionWithoutSignature(WITHOUT_SECRET, { update_existing_lead_on_capture: true }),
    ).toBe("update_lead");
  });

  it("source that already has a subscription: calls without asking for anything", () => {
    expect(
      optionWithoutSignature(WITH_SECRET, { update_existing_lead_on_capture: true }),
    ).toBeNull();
  });

  it("subscription defined in the SAME patch: connect together", () => {
    expect(
      optionWithoutSignature(WITHOUT_SECRET, {
        update_existing_lead_on_capture: true,
        secret: ENCRYPTED,
      }),
    ).toBeNull();
  });

  it("remove subscription with ON option: decline — turn off first", () => {
    expect(
      optionWithoutSignature(
        { authorize_ai_on_capture: false, secret_encrypted: ENCRYPTED },
        { update_existing_lead_on_capture: true, secret: null },
      ),
    ).toBe("update_lead");
  });

  it("Turn OFF the option never asks for subscription", () => {
    expect(
      optionWithoutSignature(WITH_SECRET, { update_existing_lead_on_capture: false }),
    ).toBeNull();
    expect(optionWithoutSignature(WITHOUT_SECRET, { update_existing_lead_on_capture: false })).toBeNull();
  });
});

describe("the AI authorization rule remains the same", () => {
  it("turn on AI without signature: decline pointing to AI", () => {
    expect(optionWithoutSignature(WITHOUT_SECRET, { authorize_ai_on_capture: true })).toBe("ai");
  });

  it("both linked at once without signature: AI is the first response", () => {
    expect(
      optionWithoutSignature(WITHOUT_SECRET, {
        authorize_ai_on_capture: true,
        update_existing_lead_on_capture: true,
      }),
    ).toBe("ai");
  });

  it("the historical boolean still responds the same", () => {
    expect(isRequiredSignatureMissing(WITHOUT_SECRET, { authorize_ai_on_capture: true })).toBe(true);
    expect(
      isRequiredSignatureMissing(WITHOUT_SECRET, { update_existing_lead_on_capture: true }),
    ).toBe(true);
    expect(isRequiredSignatureMissing(WITH_SECRET, { authorize_ai_on_capture: true })).toBe(false);


    expect(isRequiredSignatureMissing(WITHOUT_SECRET, { secret: ENCRYPTED })).toBe(false);
  });
});

describe("reusing a contact's open card requires signature (#3101)", () => {
  it("⭐ the PATCH that turns on reuse in a source WITHOUT a signature refuses with 422 signature_required", async () => {
    route.update.mockClear();
    route.fonte = {
      id: "fonte-1",
      authorize_ai_on_capture: false,
      update_existing_lead_on_capture: false,
      reuse_open_lead_on_capture: false,
      secret_encrypted: null,
    };
    const req = new NextRequest("http://localhost/api/v1/webhook-sources/fonte-1", {
      method: "PATCH",
      body: JSON.stringify({ reuse_open_lead_on_capture: true }),
      headers: { "content-type": "application/json" },
    });

    const response = await PATCH(req, { params: Promise.resolve({ id: "fonte-1" }) });

    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("signature_required");
    expect(body.error.message).toContain("Set up the source signature before reusing the contact's open card.");
    expect(route.update, "a opção foi gravada sem assinatura na fonte").not.toHaveBeenCalled();
  });

  it("remove subscription with reuse ON: decline — turn off first", () => {
    expect(
      optionWithoutSignature(
        { authorize_ai_on_capture: false, reuse_open_lead_on_capture: true, secret_encrypted: ENCRYPTED },
        { secret: null },
      ),
    ).toBe("reuse_lead");
  });

  it("font with signature links reuse; turning off never asks for subscription", () => {
    expect(optionWithoutSignature(WITH_SECRET, { reuse_open_lead_on_capture: true })).toBeNull();
    expect(optionWithoutSignature(WITHOUT_SECRET, { reuse_open_lead_on_capture: false })).toBeNull();
  });
});
