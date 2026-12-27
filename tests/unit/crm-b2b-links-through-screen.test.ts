import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ modulo: true }));

vi.mock("@/lib/installation/modules", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  isModuleEnabled: vi.fn(async () => state.modulo),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { NextRequest } from "next/server";

import { DELETE as deleteVinculo } from "@/app/api/v1/company-people/[id]/route";
import { GET as getPessoaDoContato } from "@/app/api/v1/contacts/[id]/person/route";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { requireRole } from "@/lib/auth/require-role";
import {
  getContactPersonHandler,
  unlinkCompanyPersonHandler,
} from "@/lib/crm-b2b/people-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const BOND = "22222222-2222-4222-8222-222222222222";
const COMPANY = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";

const CTX: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "u-1", role: "manager" },
  requestId: "req-test",
  idioma: "en",
};

type Answer = { data: unknown; error: unknown };

function databaseFalse(responses: Record<string, Answer | Answer[]>) {
  const calls: Array<{
    tabela: string;
    op: string;
    eq: Array<[string, unknown]>;
    is?: Array<[string, unknown]>;
    order?: string[];
  }> = [];
  const queues = Object.fromEntries(
    Object.entries(responses).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]),
  );
  const from = (table: string) => {
    const record: (typeof calls)[number] = { tabela: table, op: "select", eq: [] };
    calls.push(record);
    const next = (): Answer => {
      const queue = queues[table];
      if (!queue || queue.length === 0) throw new Error(`tabela inesperada: ${table}`);
      return queue.length > 1 ? queue.shift()! : queue[0]!;
    };
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.delete = () => {
      record.op = "delete";
      return q;
    };
    q.eq = (col: string, val: unknown) => {
      record.eq.push([col, val]);
      return q;
    };
    q.is = (col: string, val: unknown) => {
      (record.is ??= []).push([col, val]);
      return q;
    };
    q.order = (col: string) => {
      (record.order ??= []).push(col);
      return q;
    };
    q.maybeSingle = async () => next();

    q.then = (resolve: (r: Answer) => unknown) => resolve(next());
    return q;
  };
  return { cliente: { from } as never, chamadas: calls };
}

async function codeError(p: Promise<unknown>): Promise<number> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e.status;
    throw e;
  }
  throw new Error("esperava ApiError");
}

beforeEach(() => {
  state.modulo = true;
  vi.mocked(audit).mockClear();
  vi.mocked(requireRole).mockReset();
  vi.mocked(logger.error).mockClear();
});

describe("unlinkCompanyPersonHandler — unlink person ↔ company", () => {
  it("⭐ delete the junction line of this organization and audit with both ids", async () => {
    const { cliente: customer, chamadas: calls } = databaseFalse({
      company_people: { data: { id: BOND, company_id: COMPANY, person_id: PERSON }, error: null },
    });

    const r = await unlinkCompanyPersonHandler(customer, CTX, "u-1", BOND);

    expect(r).toEqual({ id: BOND, company_id: COMPANY, person_id: PERSON });
    expect(calls).toEqual([
      {
        tabela: "company_people",
        op: "delete",
        eq: [
          ["organization_id", ORG],
          ["id", BOND],
        ],
      },
    ]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "company_people.unlinked",
        resourceId: BOND,
        metadata: { company_id: COMPANY, person_id: PERSON },
      }),
    );
  });

  it("404 when the link is not from this organization (nothing deleted, nothing audited)", async () => {
    const { cliente: customer } = databaseFalse({ company_people: { data: null, error: null } });
    expect(await codeError(unlinkCompanyPersonHandler(customer, CTX, "u-1", BOND))).toBe(404);
    expect(audit).not.toHaveBeenCalled();
  });

  it("500 when the bank refuses", async () => {
    const { cliente: customer } = databaseFalse({
      company_people: { data: null, error: { message: "boom" } },
    });
    expect(await codeError(unlinkCompanyPersonHandler(customer, CTX, "u-1", BOND))).toBe(500);
  });
});

describe("getContactPersonHandler — whose phone is this", () => {
  it("⭐ contact without a person (the WhatsApp lead) returns null without consulting people", async () => {
    const { cliente: customer, chamadas: calls } = databaseFalse({
      contacts: { data: { id: CONTACT, person_id: null }, error: null },
    });
    const r = await getContactPersonHandler(customer, CTX, CONTACT);
    expect(r).toEqual({ person: null, companies: [] });
    expect(calls.map((c) => c.tabela)).toEqual(["contacts"]);
    expect(calls[0]!.eq).toContainEqual(["organization_id", ORG]);
  });

  it("linked contact returns the person and their companies", async () => {
    const person = { id: PERSON, full_name: "Ana Diretora", email: null };
    const links = [
      {
        id: BOND,
        job_title: "Diretora financeira",
        is_decision_maker: true,
        companies: { id: COMPANY, trade_name: "Família S.A.", legal_name: null },
      },
    ];
    const { cliente: customer } = databaseFalse({
      contacts: { data: { id: CONTACT, person_id: PERSON }, error: null },
      people: { data: person, error: null },
      company_people: { data: links, error: null },
    });
    const r = await getContactPersonHandler(customer, CTX, CONTACT);
    expect(r).toEqual({ person: person, companies: links });
  });

  it("⭐ reads only live contact: merge tombstone does not show the person of the loser", async () => {
    const { cliente: customer, chamadas: calls } = databaseFalse({ contacts: { data: null, error: null } });
    expect(await codeError(getContactPersonHandler(customer, CTX, CONTACT))).toBe(404);
    expect(calls[0]!.is).toContainEqual(["is_merged_into", null]);
  });

  it("⭐ card companies come in stable order (creation, then id)", async () => {
    const { cliente: customer, chamadas: calls } = databaseFalse({
      contacts: { data: { id: CONTACT, person_id: PERSON }, error: null },
      people: { data: { id: PERSON, full_name: "Ana", email: null }, error: null },
      company_people: { data: [], error: null },
    });
    await getContactPersonHandler(customer, CTX, CONTACT);
    const links = calls.find((c) => c.tabela === "company_people")!;
    expect(links.order).toEqual(["created_at", "id"]);
  });

  it("404 when the contact is not from this organization", async () => {
    const { cliente: customer } = databaseFalse({ contacts: { data: null, error: null } });
    expect(await codeError(getContactPersonHandler(customer, CTX, CONTACT))).toBe(404);
  });
});

describe("module port on new routes", () => {
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  it("⭐ module turned off: DELETE company-people/:id responds 404 without checking role", async () => {
    state.modulo = false;
    const response = await deleteVinculo(
      new NextRequest(`http://localhost/api/v1/company-people/${BOND}`, { method: "DELETE" }),
      params(BOND),
    );
    expect(response.status).toBe(404);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("⭐ module off: GET contacts/:id/person responds 404 without checking role", async () => {
    state.modulo = false;
    const response = await getPessoaDoContato(
      new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/person`),
      params(CONTACT),
    );
    expect(response.status).toBe(404);
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("module connected: DELETE asks for `manager`, the same floor as POST and RLS", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const response = await deleteVinculo(
      new NextRequest(`http://localhost/api/v1/company-people/${BOND}`, { method: "DELETE" }),
      params(BOND),
    );
    expect(response.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "company_people" }));
  });
});

describe("createPersonHandler — created person already linked to the company", () => {
  it("⭐ rejected bond undoes the person: 'trying again' does not double", async () => {
    const { createPersonHandler } = await import("@/lib/crm-b2b/people-handler");
    const operations: string[] = [];
    const customer = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        q.insert = () => {
          operations.push(`${table}.insert`);
          if (table === "company_people") {
            return Promise.resolve({ error: { code: "P0001", message: "empresa de outra organização" } });
          }
          return q;
        };
        q.select = () => q;
        q.single = async () => ({ data: { id: PERSON }, error: null });
        q.delete = () => {
          operations.push(`${table}.delete`);
          return q;
        };
        q.eq = () => q;
        q.then = (resolve: (r: Answer) => unknown) => resolve({ data: null, error: null });
        return q;
      },
    } as never;

    expect(
      await codeError(
        createPersonHandler(customer, CTX, "u-1", { full_name: "Ana", company_id: COMPANY }),
      ),
    ).toBe(422);
    expect(operations).toEqual(["people.insert", "company_people.insert", "people.delete"]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("⭐ if the undo also fails, the log records the id of the person left", async () => {
    const { createPersonHandler } = await import("@/lib/crm-b2b/people-handler");
    const customer = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        q.insert = () =>
          table === "company_people"
            ? Promise.resolve({ error: { code: "P0001", message: "empresa de outra organização" } })
            : q;
        q.select = () => q;
        q.single = async () => ({ data: { id: PERSON }, error: null });
        q.delete = () => q;
        q.eq = () => q;
        q.then = (resolve: (r: Answer) => unknown) =>
          resolve({ data: null, error: { code: "57014", message: "timeout" } });
        return q;
      },
    } as never;

    expect(
      await codeError(
        createPersonHandler(customer, CTX, "u-1", { full_name: "Ana", company_id: COMPANY }),
      ),
    ).toBe(422);
    expect(logger.error).toHaveBeenCalledWith(
      "people.create_rollback_failed",
      expect.objectContaining({ organization_id: ORG, person_id: PERSON, code: "57014" }),
    );
  });
});

describe("listPeopleHandler — list shows contacts' emails", () => {
  it("⭐ combine the email address in the form with those of the linked contacts, without repeating", async () => {
    const { listPeopleHandler } = await import("@/lib/crm-b2b/people-handler");
    const filtersOfContacts: Array<[string, ...unknown[]]> = [];
    const customer = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        for (const m of ["select", "order", "limit"]) q[m] = () => q;
        for (const m of ["eq", "in", "not", "is"]) {
          q[m] = (...args: unknown[]) => {
            if (table === "contacts") filtersOfContacts.push([m, ...args]);
            return q;
          };
        }
        q.then = (resolve: (r: Answer) => unknown) =>
          resolve(
            table === "people"
              ? {
                  data: [
                    { id: "p-w", email: null },
                    { id: "p-a", email: "Ana@Familia.test" },
                  ],
                  error: null,
                }
              : {
                  data: [
                    { person_id: "p-w", email: "william@a.test" },
                    { person_id: "p-w", email: "william@b.test" },
                    { person_id: "p-a", email: "ana@familia.test" },
                  ],
                  error: null,
                },
          );
        return q;
      },
    } as never;

    const r = await listPeopleHandler(customer, CTX);
    expect(r.people.map((p) => (p as { emails: string[] }).emails)).toEqual([
      ["william@a.test", "william@b.test"],
      ["Ana@Familia.test"],
    ]);

    expect(filtersOfContacts).toContainEqual(["eq", "organization_id", ORG]);
    expect(filtersOfContacts).toContainEqual(["in", "person_id", ["p-w", "p-a"]]);
    expect(filtersOfContacts).toContainEqual(["is", "is_merged_into", null]);
  });
});
