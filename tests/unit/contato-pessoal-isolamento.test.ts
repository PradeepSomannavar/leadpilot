import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { idsDeContatosPessoais } from "@/app/api/v1/conversations/_handler";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PHONE = "+5511999999999";

function contact(org: string, id: string, personal: boolean) {
  return {
    id,
    organization_id: org,
    kind: "person",
    name: null,
    display_name: id,
    email: null,
    email_normalized: null,
    phone_number: PHONE,
    cpf_hash: null,
    birthdate: null,
    is_blocked: false,
    blocked_reason: null,
    is_personal: personal,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    source_metadata: {},
    custom_fields: {},
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    last_activity_at: "2026-10-02T00:00:00.000Z",
    first_service_at: null,
  };
}

const ROWS = [
  contact(ORG, "a-pessoal", true),
  contact(ORG, "a-livre", false),
  contact(ORG_B, "b-pessoal", true),
  contact(ORG_B, "b-livre", false),
];


function database() {
  return {
    from: (table: string) => ({
      select: () => {
        if (table === "conversations") {
          const q: {
            eq: () => unknown;
            in: () => unknown;
            order: () => Promise<{ data: unknown[]; error: null }>;
          } = {
            eq: () => q,
            in: () => q,
            order: () => Promise.resolve({ data: [], error: null }),
          };
          return q;
        }
        const filters: Array<(r: Record<string, unknown>) => boolean> = [];
        const q: {
          eq: (column: string, value: unknown) => unknown;
          is: () => unknown;
          or: () => unknown;
          contains: () => unknown;
          order: () => unknown;
          limit: () => unknown;
          then: (ok: (v: unknown) => unknown) => unknown;
        } = {
          eq: (column, value) => {
            filters.push((r) => r[column] === value);
            return q;
          },
          is: () => q,
          or: () => q,
          contains: () => q,
          order: () => q,
          limit: () => q,
          then: (ok) =>
            Promise.resolve({
              data: ROWS.filter((r) =>
                filters.every((f) => f(r as unknown as Record<string, unknown>)),
              ),
              error: null,
            }).then(ok),
        };
        return q;
      },
    }),
  } as never;
}

function ctx(org: string) {
  return {
    organization_id: org,
    actor: { type: "user", id: "u-1" },
    requestId: "req-1",
  } as never;
}

describe("org The brand; org B with the same phone nothing changes", () => {
  it("A's standard list: only A's free one", async () => {
    const r = await listContactsHandler(database(), ctx(ORG), {});
    expect(r.contacts.map((c) => c.id)).toEqual(["a-livre"]);
  });

  it("B's standard list: only the free one from B (nothing from A leaks here)", async () => {
    const r = await listContactsHandler(database(), ctx(ORG_B), {});
    expect(r.contacts.map((c) => c.id).sort()).toEqual(["b-livre"]);
  });

  it("A's personal filter: only A's staff", async () => {
    const r = await listContactsHandler(database(), ctx(ORG), { pessoais: true });
    expect(r.contacts.map((c) => c.id)).toEqual(["a-pessoal"]);
  });

  it("A's personal ids do not carry B's", async () => {
    const ids = await idsDeContatosPessoais(database(), ORG);
    expect(ids).toEqual(["a-pessoal"]);
  });
});
