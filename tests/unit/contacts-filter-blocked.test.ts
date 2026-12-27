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

function contact(id: string, blocked: boolean) {
  return {
    id,
    organization_id: ORG,
    kind: "person",
    name: null,
    display_name: blocked ? "Pediu para sair" : "Client",
    email: null,
    email_normalized: null,
    phone_number: "+5511999999999",
    cpf_hash: null,
    birthdate: null,
    is_blocked: blocked,
    blocked_reason: blocked ? "opt_out" : null,
    is_personal: false,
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
  const rows = [contact("ct-bloqueado", true), contact("ct-livre", false)];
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

const ids = (r: { contacts: Array<{ id: string }> }) => r.contacts.map((c) => c.id).sort();

describe("?blocked filters by opt-out", () => {
  it("blocked=yes: ONLY those who asked not to be disturbed", async () => {
    const r = await listContactsHandler(database(), ctx(), { blocked: "yes" });
    expect(ids(r)).toEqual(["ct-bloqueado"]);
  });

  it("blocked=no: ONLY those who did not request opt-out", async () => {
    const r = await listContactsHandler(database(), ctx(), { blocked: "no" });
    expect(ids(r)).toEqual(["ct-livre"]);
  });

  it("control: without the parameter the list continues with both, as always", async () => {
    const r = await listContactsHandler(database(), ctx(), {});
    expect(ids(r)).toEqual(["ct-bloqueado", "ct-livre"]);
  });
});

describe("the schema and route", () => {
  it("invented value is 422, not silence", () => {
    expect(contactListQuerySchema.safeParse({ blocked: "true" }).success).toBe(false);
    expect(contactListQuerySchema.safeParse({ blocked: "yes" }).success).toBe(true);
  });

  it("the GET route passes ?blocked to the handler", () => {
    const src = withoutComments(source("app", "api", "v1", "contacts", "route.ts"));
    expect(src).toMatch(/blocked: url\.searchParams\.get\("blocked"\)/);
  });

  it("export too: exporting is exporting what the list shows", () => {
    const src = withoutComments(source("app", "api", "v1", "contacts", "export", "route.ts"));
    expect(src).toMatch(/blocked: url\.searchParams\.get\("blocked"\)/);
  });
});
