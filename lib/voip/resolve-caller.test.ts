import { describe, expect, it } from "vitest";

import { resolveOrCreateCallerContact } from "./resolve-caller";

function fakeSupabase(opts: {
  existente?: { id: string; phone_number: string; is_blocked?: boolean | null; is_personal?: boolean | null } | null;
  insertResult?: { data?: Record<string, unknown> | null; error?: { code: string; message: string } | null };
  extra?: { contact_id: string } | null;
  dona?: { id: string; phone_number?: string | null; is_blocked?: boolean | null; is_personal?: boolean | null } | null;
}) {
  const chainContacts = {
    eq: () => chainContacts,
    in: () => chainContacts,
    is: () => chainContacts,
    limit: () => Promise.resolve({ data: opts.existente ? [opts.existente] : [] }),
    maybeSingle: () => Promise.resolve({ data: opts.dona ?? null, error: null }),
  };
  const chainExtras = {
    eq: () => chainExtras,
    maybeSingle: () => Promise.resolve({ data: opts.extra ?? null, error: null }),
  };
  const insertChain = {
    select: () => ({
      single: () => Promise.resolve(opts.insertResult ?? { data: { id: "novo-id" }, error: null }),
    }),
  };
  return {
    from: (table: string) => ({
      select: () => (table === "contact_phones" ? chainExtras : chainContacts),
      insert: () => insertChain,
    }),
  };
}

describe("resolveOrCreateCallerContact", () => {
  it("Invalid or empty numbers neither match contacts nor create anything", async () => {
    const supabase = fakeSupabase({});
    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "");
    expect(result).toBeNull();
  });

  it("Finds existing contacts by number without creating duplicates", async () => {
    const supabase = fakeSupabase({ existente: { id: "contato-1", phone_number: "+5532984793302" } });
    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "+5532984793302");
    expect(result).toEqual({ id: "contato-1", is_blocked: false, is_personal: false });
  });

  it("Existing blocked contacts retain is_blocked true", async () => {
    const supabase = fakeSupabase({
      existente: { id: "contato-bloq", phone_number: "+5532984793302", is_blocked: true },
    });
    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "+5532984793302");
    expect(result).toEqual({ id: "contato-bloq", is_blocked: true, is_personal: false });
  });

  it("Existing personal contacts retain is_personal true (spec 21, stage 14)", async () => {
    const supabase = fakeSupabase({
      existente: { id: "contato-pessoal", phone_number: "+5532984793302", is_personal: true },
    });
    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "+5532984793302");
    expect(result).toEqual({ id: "contato-pessoal", is_blocked: false, is_personal: true });
  });

  it("Unmatched numbers create unblocked contacts with voip source", async () => {
    const supabase = fakeSupabase({ existente: null, insertResult: { data: { id: "contato-novo" }, error: null } });
    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "+5532984793302");
    expect(result).toEqual({ id: "contato-novo", is_blocked: false, is_personal: false });
  });

  it("23505 races fall back to lookup instead of propagating", async () => {
    let lookups = 0;
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            in: () => ({
              is: () => ({
                limit: () => {
                  lookups++;
                  return Promise.resolve(
                    lookups === 1 ? { data: [] } : { data: [{ id: "contato-da-corrida", phone_number: "+5532984793302" }] },
                  );
                },
              }),
            }),
            eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
          }),
        }),
        insert: () => ({
          select: () => ({
            single: () => Promise.resolve({ data: null, error: { code: "23505", message: "duplicate" } }),
          }),
        }),
      }),
    };

    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "+5532984793302");
    expect(result).toEqual({ id: "contato-da-corrida", is_blocked: false, is_personal: false });
    expect(lookups).toBe(2);
  });

  it("An EXTRA record phone resolves to its owner without creating a contact", async () => {
    const supabase = fakeSupabase({
      existente: null,
      extra: { contact_id: "dona-1" },
      dona: { id: "dona-1", phone_number: "+5531991112222", is_blocked: true, is_personal: false },
    });
    const result = await resolveOrCreateCallerContact(supabase as never, "org-1", "+5532984793302");
    expect(result).toEqual({ id: "dona-1", is_blocked: true, is_personal: false });
  });
});
