import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";



vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import { PATCH } from "@/app/api/v1/ai/credentials/[id]/route";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { decryptKey, byteaToBuffer } from "@/lib/crypto/aes_gcm";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/provider-validators", () => ({
  validateProviderKey: vi.fn(async () => ({ ok: true, models: ["claude-x"] })),
}));

const org = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const KEY_NEW = "sk-ant-api03-NOVA-CHAVE-ABCD";

type Answer = { data?: unknown; error?: unknown };
type Patch = Record<string, unknown>;
type Fake = {
  from: (table: string) => unknown;
  updates: Patch[];
};

function fakeAdmin(config: Record<string, Answer>): Fake {
  const updates: Patch[] = [];
  return {
    updates,
    from(table: string) {
      let op = "select";
      const respond = () => config[`${table}:${op}`] ?? config[table] ?? { data: null, error: null };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        update: (patch: Patch) => {
          op = "update";
          updates.push(patch);
          return chain;
        },
        insert: () => {
          op = "insert";
          return chain;
        },
        delete: () => {
          op = "delete";
          return chain;
        },
        maybeSingle: async () => respond(),
        single: async () => respond(),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(respond()).then(resolve),
      };
      return chain;
    },
  };
}

const cred = {
  id,
  organization_id: org,
  provider: "anthropic",
  label: "Production",
  api_key_last4: "old1",
};


const safe = {
  id,
  organization_id: org,
  provider: "anthropic",
  label: "Production",
  api_key_last4: "ABCD",
  validated_at: null,
  validation_error: null,
  models_available: null,
  is_active: true,
  created_by: "actor",
  created_at: "2026-09-17T00:00:00Z",
  updated_at: "2026-09-17T00:00:00Z",
};

function invocar(body: unknown) {
  return PATCH(new NextRequest(`http://localhost/api/v1/ai/credentials/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: org, role: "admin", name: "Org" },
    user: { id: "actor", idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
});

describe("PATCH /api/v1/ai/credentials/:id", () => {
  it("change the key: cipher, mark to revalidate and the NEW key is the one that decrypts", async () => {
    const fake = fakeAdmin({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_provider_credentials:update": { data: { id }, error: null },
      "ai_provider_credentials_safe:select": { data: safe, error: null },
    });
    vi.mocked(createAdminClient).mockReturnValue(fake as unknown as ReturnType<typeof createAdminClient>);

    const response = await invocar({ api_key: KEY_NEW });
    expect(response.status).toBe(200);

    const patch = fake.updates[0] ?? {};

    expect(JSON.stringify(patch)).not.toContain(KEY_NEW);
    expect(patch.api_key_last4).toBe("ABCD");

    expect(patch.validated_at).toBeNull();
    expect(patch.validation_error).toBeNull();
    expect(patch.models_available).toBeNull();


    const deciphered = decryptKey({
      ciphertext: byteaToBuffer(patch.api_key_encrypted),
      iv: byteaToBuffer(patch.api_key_iv),
      tag: byteaToBuffer(patch.api_key_tag),
    });
    expect(deciphered).toBe(KEY_NEW);

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.credential_updated",
        resourceId: id,
        organizationId: org,
      }),
    );
  });

  it("does not leak the key in the response (neither in clear nor the encrypted field)", async () => {
    const fake = fakeAdmin({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_provider_credentials:update": { data: { id }, error: null },
      "ai_provider_credentials_safe:select": { data: safe, error: null },
    });
    vi.mocked(createAdminClient).mockReturnValue(fake as unknown as ReturnType<typeof createAdminClient>);

    const response = await invocar({ api_key: KEY_NEW });
    const text = JSON.stringify(await response.json());

    expect(text).not.toContain(KEY_NEW);
    expect(text).not.toContain("api_key_encrypted");
    expect(text).not.toContain("api_key_iv");
    expect(text).not.toContain("api_key_tag");
    expect(JSON.parse(text).data.api_key_last4).toBe("ABCD");
  });

  it("just renaming does not change the key or trigger revalidation", async () => {
    const fake = fakeAdmin({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_provider_credentials:update": { data: { id }, error: null },
      "ai_provider_credentials_safe:select": { data: { ...safe, label: "Produção 2" }, error: null },
    });
    vi.mocked(createAdminClient).mockReturnValue(fake as unknown as ReturnType<typeof createAdminClient>);

    const response = await invocar({ label: "Produção 2" });
    expect(response.status).toBe(200);

    const patch = fake.updates[0] ?? {};
    expect(patch.label).toBe("Produção 2");
    expect(patch.api_key_encrypted).toBeUndefined();
    expect(patch.validated_at).toBeUndefined();
  });

  it("collided label responds 409 as POST", async () => {
    const fake = fakeAdmin({
      "ai_provider_credentials:select": { data: cred, error: null },
      "ai_provider_credentials:update": { data: null, error: { code: "23505", message: "duplicate key" } },
    });
    vi.mocked(createAdminClient).mockReturnValue(fake as unknown as ReturnType<typeof createAdminClient>);

    const response = await invocar({ label: "Production" });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("label_already_used");
    expect(audit).not.toHaveBeenCalled();
  });

  it("without any field answers 422, without touching the bank", async () => {
    const fake = fakeAdmin({ "ai_provider_credentials:select": { data: cred, error: null } });
    vi.mocked(createAdminClient).mockReturnValue(fake as unknown as ReturnType<typeof createAdminClient>);

    const response = await invocar({});
    expect(response.status).toBe(422);
    expect(fake.updates).toHaveLength(0);
  });

  it("credential from another organization responds 404 and does not record", async () => {
    const fake = fakeAdmin({
      "ai_provider_credentials:select": { data: { ...cred, organization_id: "outra-org" }, error: null },
    });
    vi.mocked(createAdminClient).mockReturnValue(fake as unknown as ReturnType<typeof createAdminClient>);

    const response = await invocar({ api_key: KEY_NEW });
    expect(response.status).toBe(404);
    expect(fake.updates).toHaveLength(0);
  });
});
