import { describe, expect, it } from "vitest";

import {
  findDuplicateContacts,
  findSimilarByName,
  strongIdentityConflicts,
  type ContactForDeduplication,
} from "@/lib/contacts/duplicados";
import { isDuplicateDetectionByNameEnabled } from "@/lib/schemas/settings";

function contact(id: string, fields: Partial<ContactForDeduplication> = {}): ContactForDeduplication {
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

describe("#4138 · the company option", () => {
  it("1. missing, false, the string \"true\" and garbage are OFF; only the boolean true turns on", () => {


    expect(isDuplicateDetectionByNameEnabled(undefined)).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({})).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({ crm: {} })).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({ crm: { duplicados_por_nome: false } })).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({ crm: { duplicados_por_nome: "true" } })).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({ crm: { duplicados_por_nome: 1 } })).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({ crm: [] })).toBe(false);
    expect(isDuplicateDetectionByNameEnabled({ crm: { duplicados_por_nome: true } })).toBe(true);
  });

  it("2. the option coexists with other CRM rules without deleting any", () => {


    const settings = {
      crm: { cliente_pela_agenda: true, duplicados_por_nome: true, pos_venda_dias: 7 },
    };
    expect(isDuplicateDetectionByNameEnabled(settings)).toBe(true);
    expect(isDuplicateDetectionByNameEnabled({ crm: { ...settings.crm, duplicados_por_nome: false } })).toBe(false);
  });
});

describe("#4138 · strong identity that contradicts itself", () => {
  it("3. ⭐ different phone number on both sides: the name STILL forms a pair (landline and cell phone)", () => {
    const pairs = findSimilarByName([
      contact("a", { name: "Clínica Santos Odontologia", phone_number: "+553****0010" }),
      contact("b", { name: "Santos Odontologia Clínica", phone_number: "+553****0020" }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(
      strongIdentityConflicts(
        { phone_number: "+553****0010", cpf_hash: null },
        { phone_number: "+553****0020", cpf_hash: null },
      ),
    ).toBe(false);
  });

  it("4. ⭐ Different CPF on both sides: two documents, two registrations — does not suggest", () => {


    const pairs = findSimilarByName([
      contact("a", { name: "Clínica Santos Odontologia", cpf_hash: "hash-do-cpf-de-a" }),
      contact("b", { name: "Santos Odontologia Clínica", cpf_hash: "hash-do-cpf-de-b" }),
    ]);
    expect(pairs).toEqual([]);
  });

  it("5. the USEFUL pair continues: similar name and only one side with a phone number (WhatsApp record)", () => {


    const pairs = findSimilarByName([
      contact("a", { name: "Guarnieri Materiais", phone_number: "+5531911110010" }),
      contact("b", { name: "Comercial - Guarnieri Materiais" }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.contatos.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("6. the USEFUL pair continues with CPF on one side", () => {
    const pairs = findSimilarByName([
      contact("a", { name: "Guarnieri Materiais", cpf_hash: "hash-de-a" }),
      contact("b", { name: "Comercial - Guarnieri Materiais" }),
    ]);
    expect(pairs).toHaveLength(1);
  });

  it("7. does not loosen the STRONG motif: the same phone remains in the strong group, and does not become a name pair", () => {
    const a = contact("a", { name: "Clínica Santos Odontologia", phone_number: "+5531911116398" });
    const b = contact("b", { name: "Santos Odontologia Clínica", phone_number: "+5531911116398" });
    expect(strongIdentityConflicts(a, b)).toBe(false);
    expect(findSimilarByName([a, b])).toEqual([]);
    const strong = findDuplicateContacts([a, b]);
    expect(strong).toHaveLength(1);
    expect(strong[0]!.motivos).toEqual(["telefone"]);
  });
});

describe("#4138 · name normalization", () => {
  it("8. accent, box and spare space do not impede the pair", () => {


    const pairs = findSimilarByName([
      contact("a", { name: "  JOSÉ   Confeitaria Doce " }),
      contact("b", { name: "jose confeitaria doce lar" }),
    ]);
    expect(pairs).toHaveLength(1);
  });

  it("9. extra space in the middle and at the end does not create a false word", () => {


    expect(
      findSimilarByName([
        contact("a", { name: "Padaria   Central    Norte" }),
        contact("b", { name: "Padaria Central Norte " }),
      ]),
    ).toHaveLength(1);
  });
});
