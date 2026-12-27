import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ProvisionModule from "@/lib/auth/provision";

const h = vi.hoisted(() => ({
  env: { TENANT_PROVISIONING_SECRET: "" },
  provision: vi.fn(),
  rotate: vi.fn(),
  limite: vi.fn(),
  espiar: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: h.env }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: h.limite,
  peekRateLimit: h.espiar,
}));
vi.mock("@/lib/tenants/api-key", () => ({ rotateIntegrationApiKey: h.rotate }));
vi.mock("@/lib/auth/provision", async (original) => {
  const real = await original<typeof ProvisionModule>();
  return {
    ProvisionConflictError: real.ProvisionConflictError,
    EmailAlreadyHasAccountError: real.EmailAlreadyHasAccountError,
    provisionExternalTenant: h.provision,
  };
});

const { POST } = await import("./route");
const { ProvisionConflictError, EmailAlreadyHasAccountError: EmailAlreadyHasAccountError } = await import("@/lib/auth/provision");

const SECRET = "s".repeat(40);
const BODY = {
  integration: "clinicfx",
  external_id: "clinica-42",
  organization_name: "Clínica Sorriso",
  owner_email: "dona@clinica.test",
  owner_name: "Dona da Clínica",
};

function requestData(
  bearer: string | null,
  requestBody: unknown = BODY,
  extra: Record<string, string> = { "x-forwarded-for": "203.0.113.7" },
): NextRequest {
  return new NextRequest("http://localhost/api/v1/tenants/provision", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...extra,
      ...(bearer === null ? {} : { authorization: `Bearer ${bearer}` }),
    },
    body: JSON.stringify(requestBody),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.env.TENANT_PROVISIONING_SECRET = SECRET;
  h.limite.mockResolvedValue({ allowed: true, count: 1, limit: 10, window_sec: 60 });
  h.espiar.mockResolvedValue(0);
  h.provision.mockResolvedValue({ organizationId: "org-1", ownerId: "user-1", replay: false });
  h.rotate.mockResolvedValue("dsk_abcd1234_segredo");
});

describe("disabled by default", () => {
  it("without the installation secret, the route does not exist, even with Bearer", async () => {
    h.env.TENANT_PROVISIONING_SECRET = "";
    for (const bearer of [null, "", "qualquer-coisa", SECRET]) {
      const res = await POST(requestData(bearer));
      expect(res.status, `bearer=${String(bearer)}`).toBe(404);
    }
    expect(h.provision).not.toHaveBeenCalled();
  });

  it("a secret that is too short also leaves the route disabled", async () => {
    h.env.TENANT_PROVISIONING_SECRET = "s".repeat(31);
    expect((await POST(requestData("s".repeat(31)))).status).toBe(404);
    expect(h.provision).not.toHaveBeenCalled();
  });
});

describe("enabled: guards in order", () => {
  it("wrong or missing Bearer → 401 without provisioning", async () => {
    expect((await POST(requestData("s".repeat(39) + "x"))).status).toBe(401);
    expect((await POST(requestData(null))).status).toBe(401);
    expect(h.provision).not.toHaveBeenCalled();
  });

  it("above the limit → 429 with Retry-After, before checking the secret", async () => {
    // Deliberately WRONG secret: with the right one, this case would also pass if the
    // guards ran in the opposite order. Wrong and still 429 proves the order.
    h.espiar.mockResolvedValue(10);
    const res = await POST(requestData("s".repeat(39) + "x"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(res.headers.get("X-RateLimit-Limit")).toBe("10");
    expect(h.limite).not.toHaveBeenCalled();
    expect(h.provision).not.toHaveBeenCalled();
  });

  it("buckets are per IP and count only FAILURES: the correct secret does not use up the limit", async () => {
    await POST(requestData("s".repeat(39) + "x"));
    expect(h.espiar).toHaveBeenCalledWith("tenants_provision:falha:ip:203.0.113.7", 60);
    expect(h.limite).toHaveBeenCalledWith("tenants_provision:falha:ip:203.0.113.7", 10, 60);

    h.limite.mockClear();
    expect((await POST(requestData(SECRET))).status).toBe(201);
    expect(h.limite).not.toHaveBeenCalled();
  });

  it("no identifiable IP means no bucket, never a bucket shared by everyone", async () => {
    const res = await POST(requestData("s".repeat(39) + "x", BODY, {}));
    expect(res.status).toBe(401);
    expect(h.espiar).not.toHaveBeenCalled();
    expect(h.limite).not.toHaveBeenCalled();
  });

  it("Bearer uses the same extractor as the rest of the API: lowercase and extra spaces pass", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/v1/tenants/provision", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `bearer   ${SECRET}` },
        body: JSON.stringify(BODY),
      }),
    );
    expect(res.status).toBe(201);
  });

  it("invalid body → 422 without provisioning", async () => {
    const res = await POST(requestData(SECRET, { ...BODY, integration: "tem espaço" }));
    expect(res.status).toBe(422);
    expect(h.provision).not.toHaveBeenCalled();
  });

  it("rejects extra body fields: organization_id never comes from the client", async () => {
    const res = await POST(requestData(SECRET, { ...BODY, organization_id: "org-de-outro" }));
    expect(res.status).toBe(422);
    expect(h.provision).not.toHaveBeenCalled();
  });
});

describe("enabled: provisioning", () => {
  it("creation → 201 with the key, shown once, and the integration scope", async () => {
    const res = await POST(requestData(SECRET));
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      data: { organization_id: "org-1", api_key: "dsk_abcd1234_segredo", replay: false },
    });
    expect(h.provision).toHaveBeenCalledWith({
      integration: "clinicfx",
      externalId: "clinica-42",
      organizationName: "Clínica Sorriso",
      ownerEmail: "dona@clinica.test",
      ownerName: "Dona da Clínica",
      requestId: expect.any(String),
    });
    expect(h.rotate).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        createdBy: "user-1",
        integrationScope: "integration:clinicfx",
      }),
    );
  });

  it("replay → 200", async () => {
    h.provision.mockResolvedValue({ organizationId: "org-1", ownerId: "user-1", replay: true });
    expect((await POST(requestData(SECRET))).status).toBe(200);
  });

  it("email already tied to an account → 409 with the correct path and no key (owner decision, 19/09)", async () => {
    h.provision.mockRejectedValue(new EmailAlreadyHasAccountError());
    const res = await POST(requestData(SECRET));
    expect(res.status).toBe(409);
    const requestBody = (await res.json()) as { error: { code: string; message: string } };
    expect(requestBody.error.code).toBe("owner_email_ja_tem_conta");
    expect(requestBody.error.message).toContain("That email already has an account on this installation — invite the person through the company's screen.");
    expect(h.rotate).not.toHaveBeenCalled();
  });

  it("#2846 when the installation offers plans with no default, returns 409 plano_obrigatorio for the integrator, not 500", async () => {
    h.provision.mockRejectedValue(new Error("provisioning: org insert failed: plano_obrigatorio"));
    const res = await POST(requestData(SECRET));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("plano_obrigatorio");
    expect(h.rotate).not.toHaveBeenCalled();
  });

  it("an organization slug not created by this provisioning flow → 409 without a key", async () => {
    h.provision.mockRejectedValue(new ProvisionConflictError());
    expect((await POST(requestData(SECRET))).status).toBe(409);
    expect(h.rotate).not.toHaveBeenCalled();
  });
});
