import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  org: null as Record<string, unknown> | null,
  erroDaOrg: null as { message: string } | null,

  erroDoInsertDaOrg: null as { code?: string; message: string } | null,
  membro: null as Record<string, unknown> | null,

  vinculoDaConta: null as Record<string, unknown> | null,

  vinculoDoDonoNaOrg: null as Record<string, unknown> | null,
  erroDoVinculo: null as { message: string } | null,

  erroDoInsertDoVinculo: null as { code?: string; message: string } | null,
  filtrosDoMembro: [] as unknown[][],
  auditadas: [] as Record<string, unknown>[],
  inseridas: [] as Record<string, unknown>[],
  createUser: vi.fn(),
  listUsers: vi.fn(),
}));

vi.mock("@/lib/audit", () => ({
  audit: (row: Record<string, unknown>) => {
    h.auditadas.push(row);
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { createUser: h.createUser, listUsers: h.listUsers } },
    from: (table: string) => {
      const filters: unknown[][] = [];
      const chain = {
        select: () => chain,
        eq: (...args: unknown[]) => {
          filters.push(args);
          if (table === "user_organizations") h.filtrosDoMembro.push(args);
          return chain;
        },
        is: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "organizations") return { data: h.org, error: h.erroDaOrg };
          const byUser = filters.some((f) => f[0] === "user_id");
          const byOrganization = filters.some((f) => f[0] === "organization_id");
          if (byUser && byOrganization) {
            return { data: h.vinculoDoDonoNaOrg, error: h.erroDoVinculo };
          }
          if (byUser) return { data: h.vinculoDaConta, error: h.erroDoVinculo };
          return { data: h.membro, error: null };
        },
        insert: (row: Record<string, unknown>) => {
          h.inseridas.push({ tabela: table, ...row });
          return {
            select: () => ({
              single: async () =>
                h.erroDoInsertDaOrg
                  ? { data: null, error: h.erroDoInsertDaOrg }
                  : { data: { id: "org-nova" }, error: null },
            }),
            then: (ok: (v: unknown) => unknown) =>
              ok({ error: table === "user_organizations" ? h.erroDoInsertDoVinculo : null }),
          };
        },
      };
      return chain;
    },
  }),
}));

const { provisionExternalTenant, provisioningSlug: provisioningSlug, ProvisionConflictError, EmailAlreadyHasAccountError: EmailAlreadyHasAccountError } =
  await import(
  "./provision"
);

const INPUT = {
  integration: "clinicfx",
  externalId: "clinica-42",
  organizationName: "Clínica Sorriso",
  ownerEmail: "Dona@Clinica.test",
  ownerName: "Dona",
};


const MARKER = { integration: "clinicfx", external_id: "clinica-42" };
const EMAIL_ALREADY_EXISTS = {
  data: { user: null },
  error: { code: "email_exists", status: 422, message: "email exists" },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.org = null;
  h.erroDaOrg = null;
  h.erroDoInsertDaOrg = null;
  h.membro = null;
  h.vinculoDaConta = null;


  h.vinculoDoDonoNaOrg = { organization_id: "org-1", role: "admin" };
  h.erroDoVinculo = null;
  h.erroDoInsertDoVinculo = null;
  h.filtrosDoMembro = [];
  h.auditadas = [];
  h.inseridas = [];
  h.createUser.mockResolvedValue({ data: { user: { id: "user-novo" } }, error: null });
  h.listUsers.mockResolvedValue({ data: { users: [] }, error: null });
});

describe("rediscovery requires the marker", () => {
  it("organization with the slug and correct marker is replay", async () => {
    h.org = {
      id: "org-1",
      created_by: "user-1",
      settings: { provisioning: { integration: "clinicfx", external_id: "clinica-42" } },
    };
    expect(await provisionExternalTenant(INPUT)).toEqual({
      organizationId: "org-1",
      ownerId: "user-1",
      replay: true,
    });
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it("organization with the slug WITHOUT marker is conflict, not replay", async () => {
    h.org = { id: "org-alheia", created_by: "user-x", settings: {} };
    await expect(provisionExternalTenant(INPUT)).rejects.toBeInstanceOf(ProvisionConflictError);
  });

  it("a marker for another external id is also conflict", async () => {
    h.org = {
      id: "org-1",
      created_by: "user-1",
      settings: { provisioning: { integration: "clinicfx", external_id: "outra" } },
    };
    await expect(provisionExternalTenant(INPUT)).rejects.toBeInstanceOf(ProvisionConflictError);
  });

  it("a new organization records the marker rediscovery checks", async () => {
    await provisionExternalTenant(INPUT);
    const org = h.inseridas.find((l) => l.tabela === "organizations");
    expect(org?.slug).toBe(provisioningSlug("clinicfx", "clinica-42"));
    expect(org?.settings).toEqual({
      provisioning: { integration: "clinicfx", external_id: "clinica-42" },
    });
  });

  it("different external ids never share a slug, even with long matching prefixes", () => {
    const long = "x".repeat(40);
    expect(provisioningSlug("clinicfx", `${long}-1`)).not.toBe(
      provisioningSlug("clinicfx", `${long}-2`),
    );
  });
});

describe("what the security review requested", () => {
  it("organization lookup failure does not mean nonexistent", async () => {
    h.erroDaOrg = { message: "PostgREST fora" };
    await expect(provisionExternalTenant(INPUT)).rejects.toThrow(/looking up the organization failed/);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it("replay without created_by seeks an ADMIN, not any first membership", async () => {
    h.org = {
      id: "org-1",
      created_by: null,
      settings: { provisioning: { integration: "clinicfx", external_id: "clinica-42" } },
    };
    h.membro = { user_id: "admin-1" };
    const r = await provisionExternalTenant(INPUT);
    expect(r.ownerId).toBe("admin-1");
    expect(h.filtrosDoMembro).toContainEqual(["role", "admin"]);
  });

  it("creation audit credits the machine and includes requestId", async () => {
    await provisionExternalTenant({ ...INPUT, requestId: "req-9" });
    const created = h.auditadas.find((a) => a.action === "tenant.created_by_provisioning");
    expect(created?.actorUserId).toBeNull();
    expect(created?.requestId).toBe("req-9");
    expect((created?.metadata as { owner_user_id: string }).owner_user_id).toBe("user-novo");
  });
});

describe("the owner", () => {
  it("new email: creates an account without scanning the directory", async () => {
    const r = await provisionExternalTenant(INPUT);
    expect(r.ownerId).toBe("user-novo");
    expect(h.createUser).toHaveBeenCalledWith(expect.objectContaining({ email: "dona@clinica.test" }));
    expect(h.listUsers).not.toHaveBeenCalled();
  });

  it("an existing REAL PERSON email is REJECTED and nothing created (owner decision, 19/09)", async () => {


    h.createUser.mockResolvedValue(EMAIL_ALREADY_EXISTS);


    h.listUsers.mockResolvedValue({
      data: { users: [{ id: "pessoa-1", email: "dona@clinica.test", app_metadata: {} }] },
      error: null,
    });

    await expect(provisionExternalTenant(INPUT)).rejects.toBeInstanceOf(EmailAlreadyHasAccountError);
    expect(h.inseridas).toEqual([]);
  });

  it("the old GoTrue form (422 already registered) also refuses", async () => {
    h.createUser.mockResolvedValue({
      data: { user: null },
      error: { status: 422, message: "A user with this email address has already been registered" },
    });
    await expect(provisionExternalTenant(INPUT)).rejects.toBeInstanceOf(EmailAlreadyHasAccountError);
    expect(h.inseridas).toEqual([]);
  });

  it("errors other than existing email are failures, not refusals", async () => {
    h.createUser.mockResolvedValue({
      data: { user: null },
      error: { code: "unexpected_failure", status: 500, message: "boom" },
    });
    await expect(provisionExternalTenant(INPUT)).rejects.toThrow(/creating the owner failed/);
    expect(h.listUsers).not.toHaveBeenCalled();
  });

  it("the created account includes an app_metadata marker proving retry identity", async () => {
    await provisionExternalTenant(INPUT);
    expect(h.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ app_metadata: { provisioning: MARKER } }),
    );
  });
});

describe("retry after a transient failure PROVISIONS", () => {
  it("pooler timeout on organization INSERT: retry provisions the same account", async () => {

    h.erroDoInsertDaOrg = { code: "57014", message: "canceling statement due to statement timeout" };
    await expect(provisionExternalTenant(INPUT)).rejects.toThrow(/org insert failed/);
    const createdAccount = h.createUser.mock.calls[0]![0] as { app_metadata: unknown };
    expect(createdAccount.app_metadata).toEqual({ provisioning: MARKER });

    h.erroDoInsertDaOrg = null;
    h.inseridas = [];
    h.createUser.mockResolvedValue(EMAIL_ALREADY_EXISTS);
    h.listUsers.mockResolvedValue({
      data: {
        users: [
          { id: "outra-pessoa", email: "alguem@outra.test", app_metadata: {} },
          {
            id: "user-orfao",
            email: "dona@clinica.test",
            app_metadata: { provisioning: MARKER },
          },
        ],
      },
      error: null,
    });
    h.vinculoDaConta = null;

    const r = await provisionExternalTenant(INPUT);

    expect(r).toEqual({ organizationId: "org-nova", ownerId: "user-orfao", replay: false });
    expect(h.inseridas.find((l) => l.tabela === "organizations")?.created_by).toBe("user-orfao");
    expect(h.inseridas.find((l) => l.tabela === "user_organizations")).toMatchObject({
      user_id: "user-orfao",
      role: "admin",
    });
  });

  it("ANOTHER provisioning marker is not this provisioning orphan: refuses", async () => {
    h.createUser.mockResolvedValue(EMAIL_ALREADY_EXISTS);
    h.listUsers.mockResolvedValue({
      data: {
        users: [
          {
            id: "user-de-outra",
            email: "dona@clinica.test",
            app_metadata: { provisioning: { integration: "clinicfx", external_id: "outra" } },
          },
        ],
      },
      error: null,
    });
    await expect(provisionExternalTenant(INPUT)).rejects.toBeInstanceOf(EmailAlreadyHasAccountError);
    expect(h.inseridas).toEqual([]);
  });

  it("an account with a marker AND live membership is not orphaned: refuses", async () => {
    h.createUser.mockResolvedValue(EMAIL_ALREADY_EXISTS);
    h.listUsers.mockResolvedValue({
      data: { users: [{ id: "user-com-org", email: "dona@clinica.test", app_metadata: { provisioning: MARKER } }] },
      error: null,
    });
    h.vinculoDaConta = { organization_id: "org-de-alguem" };

    await expect(provisionExternalTenant(INPUT)).rejects.toBeInstanceOf(EmailAlreadyHasAccountError);
    expect(h.inseridas).toEqual([]);
  });

  it("directory-scan errors do NOT become terminal 409 refusals", async () => {
    h.createUser.mockResolvedValue(EMAIL_ALREADY_EXISTS);
    h.listUsers.mockResolvedValue({ data: { users: [] }, error: { message: "GoTrue 504" } });

    const error = await provisionExternalTenant(INPUT).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(EmailAlreadyHasAccountError);
    expect(error).toMatchObject({ message: expect.stringMatching(/looking up the owner's account failed/) });
  });

  it("membership-lookup errors do NOT become terminal 409 refusals", async () => {
    h.createUser.mockResolvedValue(EMAIL_ALREADY_EXISTS);
    h.listUsers.mockResolvedValue({
      data: { users: [{ id: "user-orfao", email: "dona@clinica.test", app_metadata: { provisioning: MARKER } }] },
      error: null,
    });
    h.erroDoVinculo = { message: "PostgREST fora" };

    const error = await provisionExternalTenant(INPUT).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(EmailAlreadyHasAccountError);
    expect(error).toMatchObject({ message: expect.stringMatching(/looking up the owner's membership failed/) });
  });
});

describe("replay concludes only with COMPLETE state", () => {
  const FOUND_ORG = {
    id: "org-1",
    created_by: "user-1",
    settings: { provisioning: MARKER },
  };

  it("membership failed on first attempt: retry COMPLETES and org receives its admin", async () => {

    h.erroDoInsertDoVinculo = { code: "57014", message: "canceling statement due to statement timeout" };
    await expect(provisionExternalTenant(INPUT)).rejects.toThrow(/membership insert failed/);


    h.erroDoInsertDoVinculo = null;
    h.inseridas = [];
    h.auditadas = [];
    h.org = FOUND_ORG;
    h.vinculoDoDonoNaOrg = null;

    const r = await provisionExternalTenant(INPUT);

    expect(r).toEqual({ organizationId: "org-1", ownerId: "user-1", replay: true });

    expect(h.inseridas).toContainEqual(
      expect.objectContaining({
        tabela: "user_organizations",
        user_id: "user-1",
        organization_id: "org-1",
        role: "admin",
      }),
    );

    const row = h.auditadas.find((a) => a.action === "tenant.provisioning_completed");
    expect(row?.actorUserId).toBeNull();
    expect((row?.metadata as { owner_user_id: string }).owner_user_id).toBe("user-1");
  });



  it("COMPLETE replay returns replay without redoing anything", async () => {
    h.org = FOUND_ORG;
    h.vinculoDoDonoNaOrg = { organization_id: "org-1", role: "admin" };

    const r = await provisionExternalTenant(INPUT);

    expect(r).toEqual({ organizationId: "org-1", ownerId: "user-1", replay: true });
    expect(h.inseridas).toEqual([]);
    expect(h.auditadas).toEqual([]);
  });

  it("a person-revoked membership is not resurrected by an external system", async () => {
    h.org = FOUND_ORG;
    h.vinculoDoDonoNaOrg = null;
    h.erroDoInsertDoVinculo = { code: "23505", message: "duplicate key value" };

    const r = await provisionExternalTenant(INPUT);

    expect(r.replay).toBe(true);

    expect(h.auditadas).toEqual([]);
  });

  it("membership-completion failure does NOT become successful replay", async () => {
    h.org = FOUND_ORG;
    h.vinculoDoDonoNaOrg = null;
    h.erroDoInsertDoVinculo = { code: "57014", message: "timeout do pooler" };

    await expect(provisionExternalTenant(INPUT)).rejects.toThrow(
      /completing the owner's membership failed/,
    );
    expect(h.auditadas).toEqual([]);
  });

  it("membership-read errors mean neither complete nor missing membership", async () => {
    h.org = FOUND_ORG;
    h.erroDoVinculo = { message: "PostgREST fora" };

    await expect(provisionExternalTenant(INPUT)).rejects.toThrow(
      /looking up the owner's membership failed/,
    );
    expect(h.inseridas).toEqual([]);
  });
});
