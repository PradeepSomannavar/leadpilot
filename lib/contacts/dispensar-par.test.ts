import { describe, expect, it } from "vitest";

import { dispensarParDeContatos } from "@/lib/contacts/dispensar-par";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HASH = "3f7a1c0d9b2e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e";

interface RowOfPair {
  id: string;
  phone_number: string | null;
  email: string | null;
  email_normalized: string | null;
  cpf_hash: string | null;
  wa_identity: string | null;
  wa_lid: string | null;
  source_metadata: Record<string, unknown> | null;
}

function poolFake(rowsLocal: RowOfPair[]) {
  const queries: string[] = [];
  const insertedItems: unknown[][] = [];

  const db = {
    async query(sql: string, params?: unknown[]) {
      queries.push(sql);
      if (/from public\.contacts/.test(sql)) return { rows: rowsLocal };
      if (/insert into public\.merge_queue/.test(sql)) {
        insertedItems.push(params ?? []);
        return { rows: [] };
      }
      return { rows: [] };
    },
    release() {
    },
  };

  const pool = { connect: async () => db } as never;
  return { pool, consultas: queries, inseridos: insertedItems };
}

function row(id: string, fields: Partial<RowOfPair> = {}): RowOfPair {
  return {
    id,
    phone_number: null,
    email: null,
    email_normalized: null,
    cpf_hash: null,
    wa_identity: null,
    wa_lid: null,
    source_metadata: null,
    ...fields,
  };
}

describe("Dismiss a contact pair: CPF is strong evidence", () => {
  it("The same CPF → par_forte, rollback and NO dismissal row", async () => {
    const { pool, inseridos: insertedItemsLocal } = poolFake([row(A, { cpf_hash: HASH }), row(B, { cpf_hash: HASH })]);

    const r = await dispensarParDeContatos(pool, {
      organizationId: ORG,
      contactIds: [A, B],
      userId: USER,
    });

    expect(r).toEqual({ ok: false, motivo: "par_forte" });
    expect(insertedItemsLocal).toEqual([]);
  });

  it("Pair reading REQUIRES `cpf_hash` because without the column the rule cannot see it", async () => {
    const { pool, consultas: queriesLocal } = poolFake([row(A), row(B)]);

    await dispensarParDeContatos(pool, { organizationId: ORG, contactIds: [A, B], userId: USER });

    const read = queriesLocal.find((sql) => /from public\.contacts/.test(sql))!;
    expect(read).toContain("cpf_hash");
  });

  it("Empty CPF on both sides does NOT make a strong pair; ordinary dismissal works", async () => {
    const { pool, inseridos: insertedItemsLocal2 } = poolFake([
      row(A, { cpf_hash: "" }),
      row(B, { cpf_hash: "" }),
    ]);

    const r = await dispensarParDeContatos(pool, {
      organizationId: ORG,
      contactIds: [A, B],
      userId: USER,
    });

    expect(r).toEqual({ ok: true, criada: true, candidatos: [A, B] });
    expect(insertedItemsLocal2).toHaveLength(1);
  });

  it("Different CPF makes the pair dismissible again", async () => {
    const { pool, inseridos: insertedItemsLocal3 } = poolFake([
      row(A, { cpf_hash: HASH }),
      row(B, { cpf_hash: `${HASH.slice(0, -1)}f` }),
    ]);

    const r = await dispensarParDeContatos(pool, {
      organizationId: ORG,
      contactIds: [A, B],
      userId: USER,
    });

    expect(r.ok).toBe(true);
    expect(insertedItemsLocal3).toHaveLength(1);
  });
});

describe("Dismiss a contact pair: WhatsApp account is strong evidence", () => {
  const LID = "100000000000001";

  it("The same `wa_lid` → par_forte, rollback and NO dismissal row", async () => {
    const { pool, inseridos: insertedItemsLocal4 } = poolFake([
      row(A, { wa_identity: `lid:${LID}`, wa_lid: LID }),
      row(B, { wa_identity: `lid:${LID}`, wa_lid: LID }),
    ]);

    const r = await dispensarParDeContatos(pool, {
      organizationId: ORG,
      contactIds: [A, B],
      userId: USER,
    });

    expect(r).toEqual({ ok: false, motivo: "par_forte" });
    expect(insertedItemsLocal4).toEqual([]);
  });

  it("Pair reading REQUIRES `wa_identity` and `wa_lid`", async () => {
    const { pool, consultas: queriesLocal2 } = poolFake([row(A), row(B)]);

    await dispensarParDeContatos(pool, { organizationId: ORG, contactIds: [A, B], userId: USER });

    const readLocal = queriesLocal2.find((sql) => /from public\.contacts/.test(sql))!;
    expect(readLocal).toContain("wa_identity");
    expect(readLocal).toContain("wa_lid");
  });

  it("Different WhatsApp accounts leave the pair dismissible", async () => {
    const { pool, inseridos: insertedItemsLocal5 } = poolFake([
      row(A, { wa_identity: `lid:${LID}`, wa_lid: LID }),
      row(B, { wa_identity: "lid:70192801579999", wa_lid: "70192801579999" }),
    ]);

    const r = await dispensarParDeContatos(pool, {
      organizationId: ORG,
      contactIds: [A, B],
      userId: USER,
    });

    expect(r.ok).toBe(true);
    expect(insertedItemsLocal5).toHaveLength(1);
  });
});
