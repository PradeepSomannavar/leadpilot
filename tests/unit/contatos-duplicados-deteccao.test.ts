import { describe, expect, it } from "vitest";

import {
  chaveDeTelefone,
  encontrarContatosDuplicados,
  ligadosPorMotivoForte,
  principalSugerido,
  type ContatoParaDeduplicar,
} from "@/lib/contacts/duplicados";

function contact(
  id: string,
  fields: Partial<ContatoParaDeduplicar> = {},
): ContatoParaDeduplicar {
  return {
    id,
    name: null,
    display_name: null,
    email: null,
    email_normalized: null,
    phone_number: null,
    cpf_hash: null,
    wa_identity: null,
    wa_lid: null,
    is_merged_into: null,
    is_anonymized: false,
    source_metadata: null,
    created_at: "2026-01-01T00:00:00.000Z",
    last_activity_at: null,
    ...fields,
  };
}

describe("encontrarContatosDuplicados", () => {
  it("groups the SAME cell phone written with and without the ninth digit", () => {


    const groups = encontrarContatosDuplicados([
      contact("a", { phone_number: "+553198966398" }),
      contact("b", { phone_number: "+5531998966398" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(groups[0]!.motivos).toContain("telefone");
  });

  it("groups the phone WhatsApp ingestion parked in conflict", () => {
    const groups = encontrarContatosDuplicados([
      contact("dono-do-numero", { phone_number: "+5531998966398" }),
      contact("lid", {
        phone_number: null,
        source_metadata: { telefone_em_conflito: "+5531998966398" },
      }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.motivos).toContain("telefone_em_conflito");
  });

  it("joins A-B-C in a group only when the criteria are linked", () => {


    const groups = encontrarContatosDuplicados([
      contact("a", { phone_number: "+5531998966398" }),
      contact("b", { phone_number: "+5531998966398", email: "j@ex.com" }),
      contact("c", { email: "J@Ex.com" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b", "c"]);
    expect(groups[0]!.motivos).toEqual(["email", "telefone"]);
  });

  it("does not offer anonymized contact or already merged contact", () => {


    const groups = encontrarContatosDuplicados([
      contact("vivo", { phone_number: "+5531998966398" }),
      contact("anon", { phone_number: "+5531998966398", is_anonymized: true }),
      contact("lapide", { phone_number: "+5531998966398", is_merged_into: "vivo" }),
    ]);
    expect(groups).toHaveLength(0);
  });

  it("does not create a group based on an empty field", () => {
    const groups = encontrarContatosDuplicados([
      contact("a"),
      contact("b"),
      contact("c", { email: "" }),
    ]);
    expect(groups).toEqual([]);
  });
});

describe("encontrarContatosDuplicados: CPF", () => {
  const HASH = "3f7a1c0d9b2e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e";

  it("Equal and non-empty CPF unites the pair with the reason `cpf` — even with different names", () => {
    const groups = encontrarContatosDuplicados([
      contact("a", { name: "Maria Souza Lima", cpf_hash: HASH, phone_number: "+553198881111" }),
      contact("b", { name: "M. S. Lima", cpf_hash: HASH, phone_number: "+553198882222" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(groups[0]!.motivos).toEqual(["cpf"]);
  });

  it("Empty or null CPF in BOTH does not combine - empty is not a document", () => {
    const nulos = encontrarContatosDuplicados([contact("a"), contact("b")]);
    const emptyLocal = encontrarContatosDuplicados([
      contact("a", { cpf_hash: "" }),
      contact("b", { cpf_hash: "" }),
    ]);
    expect(nulos).toEqual([]);
    expect(emptyLocal).toEqual([]);
  });

  it("CPF equals chain with telephone number: A-B by CPF and B-C by telephone = ONE group", () => {
    const groups = encontrarContatosDuplicados([
      contact("a", { cpf_hash: HASH }),
      contact("b", { cpf_hash: HASH, phone_number: "+553198966398" }),
      contact("c", { phone_number: "+553198966398" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b", "c"]);
    expect(groups[0]!.motivos).toEqual(["cpf", "telefone"]);
  });

  it("Different CPF DOES NOT unite, and the name pair does not enter through the CPF door", () => {
    const groups = encontrarContatosDuplicados([
      contact("a", { name: "Ana Paula Silva", cpf_hash: HASH }),
      contact("b", { name: "Ana Paula Silva", cpf_hash: `${HASH.slice(0, -1)}f` }),
    ]);
    expect(groups).toEqual([]);
  });

  it("anonymized or already merged form is left out even with the same CPF", () => {
    const groups = encontrarContatosDuplicados([
      contact("vivo", { cpf_hash: HASH }),
      contact("anon", { cpf_hash: HASH, is_anonymized: true }),
      contact("lapide", { cpf_hash: HASH, is_merged_into: "vivo" }),
    ]);
    expect(groups).toEqual([]);
  });
});

describe("encontrarContatosDuplicados: WhatsApp", () => {
  const LID = "100000000000001";

  it("the same `wa_identity` of lid unites the pair with the reason `whatsapp` — even with different names", () => {


    const groups = encontrarContatosDuplicados([
      contact("a", { name: "Maria Souza", wa_identity: `lid:${LID}`, wa_lid: LID }),
      contact("b", { name: "M. Souza", wa_identity: `lid:${LID}`, wa_lid: LID }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(groups[0]!.motivos).toEqual(["whatsapp"]);
  });

  it("`wa_lid` meets the pair again when the identity changes from id to phone", () => {


    const groups = encontrarContatosDuplicados([
      contact("com-telefone", {
        phone_number: "+553****1111",
        wa_identity: "phone:+553****1111",
        wa_lid: LID,
      }),
      contact("so-lid", { wa_identity: `lid:${LID}`, wa_lid: LID }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.motivos).toEqual(["whatsapp"]);
  });

  it("`wa_identity`/`wa_lid` empty in BOTH do not combine — empty is not a WhatsApp account", () => {


    const groups = encontrarContatosDuplicados([
      contact("a"),
      contact("b", { wa_identity: "", wa_lid: "" }),
      contact("c", { wa_identity: "  ", wa_lid: "  " }),
    ]);
    expect(groups).toEqual([]);
  });

  it("WhatsApp chains with the CPF: A-B for the account and B-C for the document = ONE group", () => {
    const HASH = "aa11bb22cc33dd44ee55ff6600112233445566778899aabbccddeeff00112233";
    const groups = encontrarContatosDuplicados([
      contact("a", { wa_identity: `lid:${LID}`, wa_lid: LID }),
      contact("b", { wa_identity: `lid:${LID}`, wa_lid: LID, cpf_hash: HASH }),
      contact("c", { cpf_hash: HASH }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b", "c"]);
    expect(groups[0]!.motivos).toEqual(["cpf", "whatsapp"]);
  });

  it("the reason `whatsapp` DOES NOT appear when only the home phone", () => {
    const groups = encontrarContatosDuplicados([
      contact("a", { phone_number: "+553****6398", wa_identity: "phone:+553****6398" }),
      contact("b", { phone_number: "+553****6398", wa_identity: "phone:+553****6398" }),
    ]);
    expect(groups[0]!.motivos).toEqual(["telefone"]);
  });
});

describe("ligadosPorMotivoForte", () => {
  const HASH = "aa11bb22cc33dd44ee55ff6600112233445566778899aabbccddeeff00112233";

  it("the same CPF connects the pair — this is what makes `dispensar-par` refuse the exemption", () => {
    const a = contact("a", { cpf_hash: HASH, phone_number: "+553198881111" });
    const b = contact("b", { cpf_hash: HASH, phone_number: "+553198882222" });
    expect(ligadosPorMotivoForte(a, b)).toBe(true);
  });

  it("Empty or missing CPF doesn't connect at all", () => {
    const empty = contact("a", { cpf_hash: "" });
    const emptyB = contact("b", { cpf_hash: "" });
    expect(ligadosPorMotivoForte(empty, emptyB)).toBe(false);
    expect(ligadosPorMotivoForte(contact("a"), contact("b"))).toBe(false);
  });

  it("Different CPF with different phone does not call", () => {
    expect(ligadosPorMotivoForte(contact("a", { cpf_hash: HASH }), contact("b", { cpf_hash: `${HASH}b` }))).toBe(
      false,
    );
  });
});

describe("principalSugerido", () => {
  it("suggests who has the most recent activity, and in a tie the oldest", () => {
    const group = encontrarContatosDuplicados([
      contact("velho", {
        phone_number: "+5531998966398",
        created_at: "2025-01-01T00:00:00.000Z",
        last_activity_at: "2026-01-01T00:00:00.000Z",
      }),
      contact("ativo", {
        phone_number: "+5531998966398",
        created_at: "2026-06-01T00:00:00.000Z",
        last_activity_at: "2026-08-01T00:00:00.000Z",
      }),
    ])[0]!;
    expect(principalSugerido(group)).toBe("ativo");
  });

  it("with no activity in either of them, suggests the oldest — he never draws", () => {
    const group = encontrarContatosDuplicados([
      contact("novo", { phone_number: "+5531998966398", created_at: "2026-06-01T00:00:00.000Z" }),
      contact("antigo", { phone_number: "+5531998966398", created_at: "2025-01-01T00:00:00.000Z" }),
    ])[0]!;
    expect(principalSugerido(group)).toBe("antigo");
  });
});

describe("chaveDeTelefone", () => {
  it("returns empty for absence, and only digits for a number", () => {
    expect(chaveDeTelefone(null)).toBe("");
    expect(chaveDeTelefone("   ")).toBe("");
    expect(chaveDeTelefone("+55 (31) 99896-6398")).toMatch(/^\d+$/);
  });
});

describe("the type of activity that SQL writes is what the timeline knows", () => {
  const files = [
    "supabase/migrations/20260904190000_0215_juntar_contatos_duplicados.sql",
    "supabase/baseline.sql",
  ];

  it("the migration AND the baseline appendix write exactly 'contacts_merged'", async () => {
    const { readFile } = await import("node:fs/promises");
    for (const path of files) {
      const sql = await readFile(path, "utf-8");

      expect(sql, path).toContain("fn_mesclar_contatos");
      expect(sql, path).toContain("'contacts_merged'");
    }
  });

  it("the timeline has its own label for 'contacts_merged' — no fallback", async () => {
    const { ACTIVITY_LABELS, ACTIVITY_LABEL_FALLBACK } = await import(
      "@/lib/leads/activity-vocabulary"
    );
    expect(Object.keys(ACTIVITY_LABELS)).toContain("contacts_merged");
    expect(ACTIVITY_LABELS.contacts_merged).not.toBe(ACTIVITY_LABEL_FALLBACK);
  });
});
