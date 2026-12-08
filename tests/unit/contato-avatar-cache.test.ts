import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const SIGNED_URL = "https://storage.example/assinada?token=abc";

let contactRow: { avatar_storage_path: string | null; is_anonimizado: boolean } | null = null;
let orgActive: { orgId: string; org_status: string } | null = { orgId: "org-1", org_status: "active" };
let errorOfSignature: { message: string } | null = null;



const createSignedUrl = vi.fn(async (path: string, ttl_seconds: number) =>
  errorOfSignature
    ? { data: null, error: errorOfSignature }
    : { data: { signedUrl: SIGNED_URL }, error: null },
);


function chain(): Record<string, unknown> {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          return async () => ({
            data: contactRow
              ? {
                  avatar_storage_path: contactRow.avatar_storage_path,
                  is_anonymized: contactRow.is_anonimizado,
                }
              : null,
            error: null,
          });
        }
        return () => proxy;
      },
    },
  ) as Record<string, unknown>;
  return proxy;
}

vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  loadAuthUser: async () => ({ id: "user-1" }),
  activeOrganizationWithoutGate: async () => orgActive,
}));


vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ select: () => chain() }) }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => chain() }),
    storage: { from: () => ({ createSignedUrl }) },
  }),
}));

const { GET } = await import("@/app/api/v1/contacts/[id]/avatar/route");

function call(id = "contato-1") {
  return GET(new NextRequest(`http://localhost/api/v1/contacts/${id}/avatar`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/v1/contacts/{id}/avatar — cache do redirect", () => {
  beforeEach(() => {
    contactRow = { avatar_storage_path: "org-1/avatars/contato-1.jpg", is_anonimizado: false };
    orgActive = { orgId: "org-1", org_status: "active" };
    errorOfSignature = null;
    createSignedUrl.mockClear();
  });

  it("responds 307 to signed URL", async () => {
    const response = await call();
    expect(response.status).toBe(307);
    expect(response.headers.get("Location")).toBe(SIGNED_URL);
  });

  it("send Cache-Control — without this the list retraces the entire route per photo with each render", async () => {
    const response = await call();
    const cc = response.headers.get("Cache-Control");

    expect(cc, "o 307 precisa de Cache-Control ou o browser não guarda nada").toBeTruthy();
    expect(cc).toMatch(/max-age=\d+/);
    expect(Number(/max-age=(\d+)/.exec(cc ?? "")?.[1])).toBeGreaterThan(0);
  });

  it("marks the cache as private — authorization is by session organization", async () => {
    const response = await call();
    const cc = response.headers.get("Cache-Control") ?? "";

    expect(cc, "cache compartilhado serviria a foto de um tenant a outro").toContain("private");
    expect(cc).not.toContain("public");
  });

  it("the cache expires BEFORE signing, otherwise the saved redirect points to the expired URL", async () => {
    const response = await call();
    const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control") ?? "")?.[1]);



    const ttlSignature = createSignedUrl.mock.calls[0]?.[1];

    expect(ttlSignature, "o handler precisa ter assinado a URL").toBeDefined();
    expect(ttlSignature ?? 0).toBeGreaterThan(0);
    expect(maxAge).toBeLessThan(ttlSignature ?? 0);
  });

  it("does not cache the 404 of contact without photo", async () => {
    contactRow = { avatar_storage_path: null, is_anonimizado: false };
    const response = await call();

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control") ?? "").not.toMatch(/max-age=[1-9]/);
  });

  it("does not cache the 404 of an anonymized contact — anonymization is irreversible", async () => {
    contactRow = { avatar_storage_path: "org-1/avatars/contato-1.jpg", is_anonimizado: true };
    const response = await call();

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control") ?? "").not.toMatch(/max-age=[1-9]/);
  });

  it("does not cache when subscription fails", async () => {
    errorOfSignature = { message: "storage indisponível" };
    const response = await call();

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control") ?? "").not.toMatch(/max-age=[1-9]/);
  });
});
