import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn(async (entry: { metadata?: Record<string, unknown> }) => undefined);

vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const CONTACT = "c05e7a00-0000-4000-8000-0000000000c1";
const USER = "c05e7a00-0000-4000-8000-0000000000a1";


let stateCurrent: Record<string, unknown>;

function customerFalse(): unknown {
  return {
    from: () => ({
      select: () => { const chain = { eq: () => chain, maybeSingle: async () => ({ data: stateCurrent, error: null }) }; return chain; },
      update: (patch: Record<string, unknown>) => { const chain = { eq: () => chain, select: () => chain, maybeSingle: async () => ({ data: { ...stateCurrent, ...patch }, error: null }) }; return chain; },
    }),
    rpc: () => ({ then: (r: (v: unknown) => unknown) => r({ error: null }) }),
  };
}

async function patch(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
  await patchContactHandler(
    customerFalse() as never,
    { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" },
    CONTACT,
    input as never,
  );
  return auditSpy.mock.calls.at(-1)?.[0]?.metadata ?? {};
}

beforeEach(() => {
  auditSpy.mockClear();
  stateCurrent = {
    id: CONTACT,
    organization_id: ORG,
    is_anonymized: false,
    tags: [],
    email: "velho@exemplo.com",
    phone_number: "+5531988887777",
    name: "Nome Velho",
    display_name: "Velho",
    consent: {},
  };
});

describe("the handler HAS to audit the pair before/after", () => {
  it("the spy is on — without it, every case below reads `{}` and passes measuring nothing", async () => {
    await patch({ email: "novo@exemplo.com" });
    expect(auditSpy, "audit() precisa ter sido chamado").toHaveBeenCalled();
  });

  it("email exchange takes the PREVIOUS and NEW value", async () => {
    const m = await patch({ email: "novo@exemplo.com" });
    expect(m.old_email, "sem o `from`, ninguém sabe o que foi substituído").toBe("velho@exemplo.com");
    expect(m.new_email).toBe("novo@exemplo.com");
  });

  it("phone and name too — these are the fields that L-06 names", async () => {
    const m = await patch({ phone_number: "+5531900001111", name: "Nome Novo" });
    expect(m.old_phone_number).toBe("+5531988887777");
    expect(m.new_phone_number).toBe("+5531900001111");
    expect(m.old_name).toBe("Nome Velho");
    expect(m.new_name).toBe("Nome Novo");
  });

  it("field sent with the SAME value does not enter — audit is read by human", async () => {


    const m = await patch({ email: "velho@exemplo.com", name: "Nome Novo" });
    expect(m).not.toHaveProperty("old_email");
    expect(m.new_name).toBe("Nome Novo");
  });

  it("field NOT sent does not enter", async () => {
    const m = await patch({ name: "Só o Nome" });
    expect(m).not.toHaveProperty("old_email");
    expect(m).not.toHaveProperty("old_phone_number");
  });

  it("consent records WHAT purpose changed, not the raw jsonb", async () => {


    const m = await patch({
      consent: { transactional: { granted: true, granted_at: "2026-08-06T00:00:00Z" } },
    });
    expect(m.consent_scopes).toEqual(["transactional"]);
  });

  it("the list of changed fields is still there — the new one does not replace what existed", async () => {
    const m = await patch({ email: "novo@exemplo.com" });
    expect(m.fields).toContain("email");
  });
});
