import { describe, expect, it } from "vitest";

import { emailDoContato } from "@/lib/agenda/google/sync-executor";

const ORG = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CONTACT = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";

describe("emailDoContato does not drop the publication", () => {
  it("client without .from (the invariant stub) returns null", async () => {
    await expect(emailDoContato({} as never, ORG, CONTACT)).resolves.toBeNull();
  });

  it("explodes when read and still returns null, does not launch", async () => {
    const db = { from: () => { throw new Error("db.from explodiu"); } };
    await expect(emailDoContato(db as never, ORG, CONTACT)).resolves.toBeNull();
  });

  it("no contactId doesn't even ask the bank", async () => {
    const db = { from: () => { throw new Error("não chame"); } };
    await expect(emailDoContato(db as never, ORG, null)).resolves.toBeNull();
  });

  it("PostgREST with error returns null instead of throw", async () => {
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: { message: "boom" } }),
            }),
          }),
        }),
      }),
    };
    await expect(emailDoContato(db as never, ORG, CONTACT)).resolves.toBeNull();
  });

  it("form with email returns clean pair", async () => {
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  email: "  lead@clinica.test ",
                  name: "Ian",
                  display_name: null,
                  is_anonymized: false,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    };
    await expect(emailDoContato(db as never, ORG, CONTACT)).resolves.toEqual({
      email: "lead@clinica.test",
      nome: "Ian",
    });
  });
});
