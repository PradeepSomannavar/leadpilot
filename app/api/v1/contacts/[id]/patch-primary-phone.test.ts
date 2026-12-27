import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";

import { patchContactHandler } from "../_handler";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: () => Promise.resolve({ error: null }) }),
}));
vi.mock("@/lib/customer-service/source", () => ({ observeServiceOrigin: vi.fn(async () => null) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT_ID = "44444444-4444-4444-8444-444444444444";

interface Fake {
  cliente: unknown;
  atualizou: () => boolean;
}

function fakeSupabase(existing: Record<string, unknown>, extras: unknown[]): Fake {
  let updated = false;
  const client = {
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        is: () => q,
        limit: () => q,
        update: () => {
          if (table === "contacts") updated = true;
          return q;
        },
        maybeSingle: async () => ({
          data: table === "contacts" ? existing : null,
          error: null,
        }),
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
          Promise.resolve({ data: table === "contact_phones" ? extras : [], error: null }).then(ok, ko),
      };
      return q;
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  };
  return { cliente: client, atualizou: () => updated };
}

const CTX = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1",
  idioma: "en" as const,
};

const CONTACT = {
  id: CONTACT_ID,
  organization_id: ORG,
  is_anonymized: false,
  tags: [],
  email: null,
  phone_number: "+5511999998888",
  name: "Client",
  display_name: null,
  consent: {},
  custom_fields: {},
};

describe("contact PATCH — primary phone", () => {
  it("returns 409 primary_phone_has_extras and writes nothing when clearing the primary phone with an additional number", async () => {
    const f = fakeSupabase(CONTACT, [{ id: "55555555-5555-4555-8555-555555555555" }]);

    const error = await patchContactHandler(f.cliente as never, CTX, CONTACT_ID, { phone_number: null } as never).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe("primary_phone_has_extras");
    expect(f.atualizou()).toBe(false);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("clears the primary phone as before when there are no additional numbers (writes null)", async () => {
    const f = fakeSupabase(CONTACT, []);

    await patchContactHandler(f.cliente as never, CTX, CONTACT_ID, { phone_number: null } as never);

    expect(f.atualizou()).toBe(true);
  });

  it("passes phone_type and phone_whatsapp to the contact update", async () => {
    const f = fakeSupabase(CONTACT, []);
    const writes: Record<string, unknown>[] = [];
    const client = {
      ...(f.cliente as Record<string, unknown>),
      from: (table: string) => {
        const base = (f.cliente as { from: (t: string) => Record<string, unknown> }).from(table);
        return {
          ...base,
          update: (v: Record<string, unknown>) => {
            writes.push(v);
            return base;
          },
        };
      },
    };

    await patchContactHandler(client as never, CTX, CONTACT_ID, {
      phone_type: "fixo",
      phone_whatsapp: "nao",
    } as never);

    expect(writes[0]).toMatchObject({ phone_type: "landline", phone_whatsapp: "no" });
  });
});
