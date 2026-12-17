import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { contactListQuerySchema } from "@/lib/schemas/contacts";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORG = "11111111-1111-4111-8111-111111111111";

function contact(id: string, personal: boolean) {
  return {
    id,
    organization_id: ORG,
    kind: "person",
    name: null,
    display_name: personal ? "Mãe" : "Client",
    email: null,
    email_normalized: null,
    phone_number: "+5511999999999",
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

function database() {
  const rows = [contact("ct-pessoal", true), contact("ct-livre", false)];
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
              data: rows.filter((r) =>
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

function ctx() {
  return {
    organization_id: ORG,
    actor: { type: "user", id: "u-1" },
    requestId: "req-1",
  } as never;
}

describe("default list excludes; ?personals=true personals-only list", () => {
  it("default: personal does not appear, normal appears", async () => {
    const r = await listContactsHandler(database(), ctx(), {});
    expect(r.contacts.map((c) => c.id)).toEqual(["ct-livre"]);
  });

  it("personal=true: personal ONLY", async () => {
    const r = await listContactsHandler(database(), ctx(), { pessoais: true });
    expect(r.contacts.map((c) => c.id)).toEqual(["ct-pessoal"]);
  });

  it("personal=false explicit behaves like the default", async () => {
    const r = await listContactsHandler(database(), ctx(), { pessoais: false });
    expect(r.contacts.map((c) => c.id)).toEqual(["ct-livre"]);
  });
});

describe("the schema understands both worlds (URL and MCP)", () => {
  it("missing = delete (the default for the list and MCP search)", () => {
    expect(contactListQuerySchema.parse({}).pessoais).toBe(false);
  });

  it('"true"/"false" of the URL really decide', () => {
    expect(contactListQuerySchema.parse({ pessoais: "true" }).pessoais).toBe(true);
    expect(contactListQuerySchema.parse({ pessoais: "false" }).pessoais).toBe(false);
  });

  it("real boolean (direct MCP) is also valid", () => {
    expect(contactListQuerySchema.parse({ pessoais: true }).pessoais).toBe(true);
  });

  it("invented value is 422, not silence", () => {
    expect(contactListQuerySchema.safeParse({ pessoais: "sim" }).success).toBe(false);
  });
});

describe("the parameter traverses the route and the hook", () => {
  it("the GET route passes personal data to the handler", () => {
    const src = withoutComments(source("app", "api", "v1", "contacts", "route.ts"));
    expect(src).toMatch(/pessoais/);
  });

  it("the hook sends ?personals=true only when connected", () => {
    const src = withoutComments(source("hooks", "contacts", "useContactList.ts"));
    expect(src).toMatch(/pessoais/);
    expect(src).toMatch(/qs\.set\("pessoais", "true"\)/);
  });
});
