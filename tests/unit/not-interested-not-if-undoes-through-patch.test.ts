import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn(async (entry: { metadata?: Record<string, unknown> }) => undefined);
vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

import { consentWithNotInterested } from "@/lib/lgpd/not-interested";

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const CONTACT = "c05e7a00-0000-4000-8000-0000000000c1";
const USER = "c05e7a00-0000-4000-8000-0000000000a1";

let stateCurrent: Record<string, unknown>;
let recorded: Record<string, unknown> | null;

function customerFalse(): unknown {
  return {
    from: () => ({
      select: () => {
        const chain = { eq: () => chain, maybeSingle: async () => ({ data: stateCurrent, error: null }) };
        return chain;
      },
      update: (patch: Record<string, unknown>) => {
        recorded = patch;
        const chain = {
          eq: () => chain,
          select: () => chain,
          maybeSingle: async () => ({ data: { ...stateCurrent, ...patch }, error: null }),
        };
        return chain;
      },
    }),
    rpc: () => ({ then: (r: (v: unknown) => unknown) => r({ error: null }) }),
  };
}

async function patch(input: Record<string, unknown>): Promise<void> {
  const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
  await patchContactHandler(
    customerFalse() as never,
    { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" },
    CONTACT,
    input as never,
  );
}

const REFUSAL = consentWithNotInterested(
  { transactional: { granted: true } },
  { agora: "2026-11-14T12:00:00.000Z", origem: "conversa_de_prospeccao" },
) as Record<string, unknown>;

beforeEach(() => {
  auditSpy.mockClear();
  recorded = null;
  stateCurrent = {
    id: CONTACT,
    organization_id: ORG,
    is_anonymized: false,
    tags: [],
    email: null,
    phone_number: "+5585999999999",
    name: "Oficina do Zé",
    display_name: "Oficina do Zé",
    consent: REFUSAL,
  };
});

describe("Contact PATCH and 'no interest' refusal", () => {
  it("exchange consent.marketing over refusal is refused (409), and nothing is recorded", async () => {
    await expect(patch({ consent: { marketing: { granted: true } } })).rejects.toMatchObject({
      status: 409,
      code: "state_conflict",
    });
    expect(recorded).toBeNull();
  });

  it("resend the SAME refusal passes (the editor who sends the object he read)", async () => {
    await patch({ consent: { marketing: REFUSAL.marketing } });
    expect(recorded).not.toBeNull();
  });

  it("record other purpose passes and maintains refusal", async () => {
    await patch({ consent: { profiling: { granted: true } } });
    expect((recorded?.consent as Record<string, unknown>).marketing).toEqual(REFUSAL.marketing);
  });

  it("without the 'no interest' refusal, the marketing PATCH continues as usual", async () => {
    stateCurrent.consent = { marketing: { granted: false, declined_at: "2026-11-01T00:00:00.000Z" } };
    await patch({ consent: { marketing: { granted: true } } });
    expect((recorded?.consent as Record<string, unknown>).marketing).toEqual({ granted: true });
  });
});
