import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

const createPerson = vi.fn();
const callContact = vi.fn();
const createContact = vi.fn();
vi.mock("@/lib/crm-b2b/people-handler", () => ({
  createPersonHandler: (...a: unknown[]) => createPerson(...a),
  linkContactToPersonHandler: (...a: unknown[]) => callContact(...a),
}));
vi.mock("@/app/api/v1/contacts/_handler", () => ({
  createContactHandler: (...a: unknown[]) => createContact(...a),
}));


const deleted: Array<{ tabela: string; id: string }> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      delete: () => ({
        eq: () => ({
          eq: async (col: string, id: string) => {
            deleted.push({ tabela: table, id });
            return { error: null };
          },
        }),
      }),
    }),
  }),
}));

import { audit } from "@/lib/audit";
import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { createCompanyContactHandler } from "@/lib/crm-b2b/company-contact-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";
const CTX: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "u-1", role: "agent" },
  requestId: "req-test",
  idioma: "en",
};


function supabaseWithCompany(there: boolean) {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: there ? { id: COMPANY } : null, error: null }),
  };
  return { from: () => query } as never;
}

const ENTRY = { full_name: "Ana Souza", job_title: "Diretora", phone_number: "+5511999998888" };

beforeEach(() => {
  vi.clearAllMocks();
  deleted.length = 0;
  createPerson.mockResolvedValue({ id: "p-1", full_name: "Ana Souza" });
  createContact.mockResolvedValue({ contact: { id: "c-1" }, action: "created" });
  callContact.mockResolvedValue({ id: "c-1", person_id: "p-1" });
});

describe("createCompanyContactHandler", () => {
  it("creates the person linked to the company, the contact and connects the two", async () => {
    const r = await createCompanyContactHandler(supabaseWithCompany(true), CTX, "u-1", COMPANY, ENTRY);

    expect(createPerson).toHaveBeenCalledWith(
      expect.anything(),
      CTX,
      "u-1",
      expect.objectContaining({ full_name: "Ana Souza", company_id: COMPANY, job_title: "Diretora" }),
    );
    expect(createContact).toHaveBeenCalledWith(
      expect.anything(),
      CTX,
      expect.objectContaining({ name: "Ana Souza", phone_number: "+5511999998888" }),
    );
    expect(callContact).toHaveBeenCalledWith(expect.anything(), CTX, "u-1", "c-1", "p-1");
    expect(r).toMatchObject({ company_id: COMPANY, contact: { id: "c-1" } });
    expect(deleted).toEqual([]);
  });

  it("without phone or email, only record the person", async () => {
    const r = await createCompanyContactHandler(supabaseWithCompany(true), CTX, "u-1", COMPANY, {
      full_name: "Ana Souza",
    });
    expect(createContact).not.toHaveBeenCalled();
    expect(callContact).not.toHaveBeenCalled();
    expect(r.contact).toBeNull();
  });

  it("non-existent company: 404 and nothing is created", async () => {
    await expect(
      createCompanyContactHandler(supabaseWithCompany(false), CTX, "u-1", COMPANY, ENTRY),
    ).rejects.toMatchObject({ status: 404 });
    expect(createPerson).not.toHaveBeenCalled();
    expect(createContact).not.toHaveBeenCalled();
  });

  it("contact refused (repeated phone number): cancel the person and pass on the error", async () => {
    const conflict = new ApiError(409, "conflict", undefined, "req-test", "Telefone já cadastrado.");
    createContact.mockRejectedValue(conflict);

    await expect(
      createCompanyContactHandler(supabaseWithCompany(true), CTX, "u-1", COMPANY, ENTRY),
    ).rejects.toBe(conflict);

    expect(deleted).toEqual([{ tabela: "people", id: "p-1" }]);
    expect(callContact).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "people.deleted",
        resourceId: "p-1",
        metadata: expect.objectContaining({ reason: "rollback" }),
      }),
    );
  });

  it("contact↔person link fails: breaks the contact and the person", async () => {
    callContact.mockRejectedValue(new ApiError(422, "validation_failed", undefined, "req-test", "falhou"));

    await expect(
      createCompanyContactHandler(supabaseWithCompany(true), CTX, "u-1", COMPANY, ENTRY),
    ).rejects.toMatchObject({ status: 422 });

    expect(deleted).toEqual([
      { tabela: "contacts", id: "c-1" },
      { tabela: "people", id: "p-1" },
    ]);
    const actions = vi.mocked(audit).mock.calls.map(([e]) => [e.action, e.resourceId, e.metadata?.reason]);
    expect(actions).toEqual([
      ["contact.deleted", "c-1", "rollback"],
      ["people.deleted", "p-1", "rollback"],
    ]);
  });
});
