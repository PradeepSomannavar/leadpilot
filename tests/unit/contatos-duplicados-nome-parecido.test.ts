import { describe, expect, it } from "vitest";

import {
  encontrarContatosDuplicados,
  encontrarParecidosPorNome,
  nomeDoContatoParaComparar,
  palavrasDoNome,
  parDeContatos,
  type ContatoParaDeduplicar,
} from "@/lib/contacts/duplicados";
import { fichaVivaDe } from "@/lib/contacts/dispensar-par";

function contact(id: string, fields: Partial<ContatoParaDeduplicar> = {}): ContatoParaDeduplicar {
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

describe("similar name: rare words", () => {
  it("1. two names that share 2 rare words form 1 pair", () => {

    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "Clínica Santos Odontologia" }),
      contact("b", { name: "Santos Odontologia Clínica Avançada" }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.motivos).toEqual(["nome_parecido"]);
    expect(pairs[0]!.contatos.map((c) => c.id).sort()).toEqual(["a", "b"]);
  });

  it("2. the niche word, present in 5 cards, does not form a pair", () => {


    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "Alfa Odontologia" }),
      contact("b", { name: "Beta Odontologia" }),
      contact("c", { name: "Gama Odontologia" }),
      contact("d", { name: "Delta Odontologia" }),
      contact("e", { name: "Épsilon Odontologia" }),
    ]);
    expect(pairs).toEqual([]);
  });
});

describe("similar name: full name contained", () => {
  it("3. 'Guarnieri Materials' within 'Commercial - Guarnieri Materials' forms 1 pair", () => {


    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "Guarnieri Materiais" }),
      contact("b", { name: "Comercial - Guarnieri Materiais" }),
    ]);
    expect(pairs).toHaveLength(1);
  });

  it("4. short contained name ('Ana' in 'Ana Paula Doces') does not form a pair", () => {

    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "Ana" }),
      contact("b", { name: "Ana Paula Doces" }),
    ]);
    expect(pairs).toEqual([]);
  });

  it("8. box and accent do not impede the pair: 'JOSÉ CONFEITARIA DOCE' and 'jose confeitaria doce lar'", () => {

    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "JOSÉ CONFEITARIA DOCE" }),
      contact("b", { name: "jose confeitaria doce lar" }),
    ]);
    expect(pairs).toHaveLength(1);
  });
});

describe("similar name: the name that the scan reads", () => {
  it("5. token with null name and the name only in display_name enters the pair", () => {

    const pairs = encontrarParecidosPorNome([
      contact("a", { name: null, display_name: "Confeitaria Doce Lar" }),
      contact("b", { name: "Confeitaria Doce Lar Centro" }),
    ]);
    expect(pairs).toHaveLength(1);
  });

  it("5b. record with just the name of the cell phone book (address_book_name) is also included", () => {

    const pairs = encontrarParecidosPorNome([
      contact("a", { name: null, display_name: null, address_book_name: "Mercado Central Norte" }),
      contact("b", { name: "Mercado Central Norte Filial" }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(nomeDoContatoParaComparar({ name: "  ", display_name: null, address_book_name: "Calendar" })).toBe("Calendar");
  });
});

describe("similar name: does not mix with the strong group", () => {
  it("6. same phone number (with and without the ninth digit) and similar names: it is not a pair of names, and the strong one follows", () => {

    const a = contact("a", { name: "Clínica Santos Odontologia", phone_number: "+553198966398" });
    const b = contact("b", { name: "Santos Odontologia Clínica", phone_number: "+5531998966398" });

    expect(encontrarParecidosPorNome([a, b])).toEqual([]);
    const strong = encontrarContatosDuplicados([a, b]);
    expect(strong).toHaveLength(1);
    expect(strong[0]!.motivos).toEqual(["telefone"]);
  });
});

describe("similar name: dispensation", () => {
  it("7. dismissed pair does not appear, even with the order of the ids reversed", () => {


    const a = contact("aaa", { name: "Clínica Santos Odontologia" });
    const b = contact("bbb", { name: "Santos Odontologia Clínica" });
    expect(parDeContatos("bbb", "aaa")).toBe(parDeContatos("aaa", "bbb"));

    const dispensados = new Set([parDeContatos("bbb", "aaa")]);
    expect(encontrarParecidosPorNome([a, b], { dispensados })).toEqual([]);
    expect(encontrarParecidosPorNome([a, b])).toHaveLength(1);
  });
});

describe("similar name: who is not suggested", () => {
  it("9. anonymized or merged does not enter", () => {

    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "Clínica Santos Odontologia" }),
      contact("b", { name: "Santos Odontologia Clínica", is_anonymized: true }),
      contact("c", { name: "Santos Odontologia Clínica Avançada", is_merged_into: "a" }),
    ]);
    expect(pairs).toEqual([]);
  });
});

describe("palavrasDoNome", () => {
  it("remove accent, punctuation and connecting words, without repeating", () => {
    expect(palavrasDoNome("Clínica - Santos DA Santos, Dr.")).toEqual(["clinica", "santos"]);
  });
});

describe("chipVivaDe (dismissal follows the merger)", () => {
  it("10. follow the chain of mergers until the live record", () => {

    const map = new Map<string, string | null>([
      ["A", "B"],
      ["B", "C"],
      ["C", null],
    ]);
    expect(fichaVivaDe("A", map)).toBe("C");
  });

  it("10b. cycle does not spin forever: returns a seen id", () => {
    const map = new Map<string, string | null>([
      ["X", "Y"],
      ["Y", "X"],
    ]);
    expect(["X", "Y"]).toContain(fichaVivaDe("X", map));
  });

  it("10c. more than 5 jumps to the 5th tile, no loop", () => {
    const map = new Map<string, string | null>();
    for (let i = 1; i <= 8; i++) map.set(String(i), String(i + 1));
    expect(fichaVivaDe("1", map)).toBe("6");
  });
});

describe("similar name: same name", () => {
  it("11. short equal name ('João' and 'João') does not form a pair; equal with 6 letters or more form", () => {

    const short = encontrarParecidosPorNome([
      contact("a", { name: "João" }),
      contact("b", { name: "joao" }),
    ]);
    expect(short).toEqual([]);
    const long = encontrarParecidosPorNome([
      contact("a", { name: "Guarnieri" }),
      contact("b", { name: "GUARNIERI" }),
    ]);
    expect(long).toHaveLength(1);
  });
});

describe("similar name: only the criteria of the name contained", () => {
  it("12. 'Guarnieri' within 'Comercial Guarnieri' forms a pair even with common 'commercial'", () => {
    const pairs = encontrarParecidosPorNome([
      contact("a", { name: "Guarnieri" }),
      contact("b", { name: "Comercial Guarnieri" }),
      contact("c", { name: "Comercial Alfa" }),
      contact("d", { name: "Comercial Beta" }),
      contact("e", { name: "Comercial Gama" }),
      contact("f", { name: "Comercial Delta" }),
    ]);
    expect(pairs.map((p) => p.contatos.map((c) => c.id).sort())).toEqual([["a", "b"]]);
  });
});
