import { describe, expect, it, vi } from "vitest";


vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { fichaDoCrmParaOChat, telefonesDoChatParaFicha } from "@/lib/channels/historico/fichas-do-crm";

type Record = {
  id: string;
  organization_id: string;
  phone_number: string | null;
  wa_lid: string | null;
  is_merged_into: string | null;
  is_anonymized: boolean;
};

const ORG = "org-1";
const live = (over: Partial<Record> & Pick<Record, "id">): Record => ({
  organization_id: ORG,
  phone_number: null,
  wa_lid: null,
  is_merged_into: null,
  is_anonymized: false,
  ...over,
});


function databaseOfRecords(rows: Record[], error: string | null = null) {
  const queries: Array<{ cols: string; filtros: number }> = [];
  const admin = {
    from(table: string) {
      if (table !== "contacts") throw new Error(`tabela inesperada: ${table}`);
      return {
        select(cols: string) {
          const filters: Array<(l: Record) => boolean> = [];
          let limit = Number.POSITIVE_INFINITY;
          const q = {
            eq: (c: keyof Record, v: unknown) => (filters.push((l) => l[c] === v), q),
            is: (c: keyof Record, v: unknown) => (filters.push((l) => l[c] === v), q),
            in: (c: keyof Record, vs: unknown[]) => (filters.push((l) => vs.includes(l[c])), q),
            limit: (n: number) => ((limit = n), q),
            then: (ok: (v: unknown) => unknown) => {
              queries.push({ cols, filtros: filters.length });
              if (error) return Promise.resolve(ok({ data: null, error: { message: error } }));
              const achadas = rows.filter((l) => filters.every((f) => f(l))).slice(0, limit);
              return Promise.resolve(ok({ data: achadas, error: null }));
            },
          };
          return q;
        },
      };
    },
  };
  return { admin, consultas: queries };
}

describe("chipDoCrmParaOChat (Spec 32 §1, scope only CRM)", () => {
  it("find the file using the exact phone number", async () => {
    const { admin } = databaseOfRecords([live({ id: "ct-1", phone_number: "+5511987654321" })]);
    const found = await fichaDoCrmParaOChat(admin as never, {
      organizationId: ORG,
      telefones: ["+5511987654321"],
      lid: null,
    });
    expect(found).toEqual({ contactId: "ct-1" });

  });

  it("the plug's @lid beats the phones: the plug by the lid is chosen, even with another phone beating", async () => {
    const { admin } = databaseOfRecords([
      live({ id: "ct-por-telefone", phone_number: "+5511987654321" }),
      live({ id: "ct-por-lid", wa_lid: "111111111111111" }),
    ]);
    const found = await fichaDoCrmParaOChat(admin as never, {
      organizationId: ORG,
      telefones: ["+5511987654321"],
      lid: "111111111111111",
    });
    expect(found).toEqual({ contactId: "ct-por-lid" });

  });

  it("between spellings of the same number (ninth digit), the canonical one wins, whatever the order", async () => {
    const withoutNono = live({ id: "ct-sem-nono", phone_number: "+551187654321" });
    const withNono = live({ id: "ct-com-nono", phone_number: "+5511987654321" });
    const { admin: a } = databaseOfRecords([withoutNono, withNono]);
    const { admin: b } = databaseOfRecords([withNono, withoutNono]);
    const args = { organizationId: ORG, telefones: ["+5511987654321"], lid: null };
    expect(await fichaDoCrmParaOChat(a as never, args)).toEqual({ contactId: "ct-com-nono" });
    expect(await fichaDoCrmParaOChat(b as never, args)).toEqual({ contactId: "ct-com-nono" });

  });

  it("Can't find a merged, anonymized or ANOTHER organization's record", async () => {
    const { admin } = databaseOfRecords([
      live({ id: "fundida", phone_number: "+5511987654321", is_merged_into: "outra" }),
      live({ id: "anon", phone_number: "+5511987654321", is_anonymized: true }),
      live({ id: "outra-org", phone_number: "+5511987654321", organization_id: "org-2" }),
    ]);
    const found = await fichaDoCrmParaOChat(admin as never, {
      organizationId: ORG,
      telefones: ["+5511987654321"],
      lid: null,
    });
    expect(found).toBeNull();

  });

  it("no phone or lid, or nothing ringing: null, without consulting", async () => {
    const { admin, consultas: queries } = databaseOfRecords([live({ id: "x", phone_number: "+5511987654321" })]);
    expect(await fichaDoCrmParaOChat(admin as never, { organizationId: ORG, telefones: [], lid: null })).toBeNull();
    expect(queries).toHaveLength(0);
    expect(await fichaDoCrmParaOChat(admin as never, { organizationId: ORG, telefones: ["+5521999990000"], lid: null })).toBeNull();
  });

  it("error in a query that THROWS (closed failure, C16): never becomes 'no record'", async () => {
    const { admin } = databaseOfRecords([live({ id: "x", phone_number: "+5511987654321" })], "conexao caiu");
    await expect(
      fichaDoCrmParaOChat(admin as never, { organizationId: ORG, telefones: ["+5511987654321"], lid: null }),
    ).rejects.toThrow("fichas_do_crm: conexao caiu");

  });

  it("the organization enters into every consultation (lid and telephone)", async () => {
    const { admin, consultas: queries } = databaseOfRecords([]);
    await fichaDoCrmParaOChat(admin as never, { organizationId: ORG, telefones: ["+5511987654321"], lid: "111" });

    expect(queries).toHaveLength(2);
    expect(queries.every((c) => c.filtros >= 3)).toBe(true);
  });
});

describe("telefonesDoChatParaFicha", () => {
  it("add the chat phone number, what the channel resolved for the lid and the remoteJidAlt of the messages, without repeating", () => {
    const phones = telefonesDoChatParaFicha(
      "111111111111111@lid",
      "5511987654321",
      [{ id: "false_111111111111111@lid_X", from: "111111111111111@lid", fromMe: false, _data: { key: { remoteJidAlt: "5511987654321@s.whatsapp.net" } } } as never],
    );
    expect(phones).toEqual(["5511987654321"]);

  });

  it("phone chat uses own number", () => {
    expect(telefonesDoChatParaFicha("5511900000001@s.whatsapp.net", null, [])).toEqual(["5511900000001"]);
  });
});

