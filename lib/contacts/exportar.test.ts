import { describe, expect, it } from "vitest";

import { mapHeader, mapLinha, parseCsv } from "@/lib/contacts/csv";
import {
  CABECALHO_DO_CSV,
  COLUNAS_DO_CSV,
  csvDosContatos,
  linhaDoCsv,
  nomeDoArquivo,
  queryDaExportacao,
  vcardDoContato,
  vcardsDosContatos,
  type ContatoParaExportar,
} from "@/lib/contacts/exportar";
import { parseVcard } from "@/lib/messaging/contact-card";

const CPF_VALID = "52998224725";

const BASE: ContatoParaExportar[] = [
  {
    name: "Maria da Silva",
    display_name: "Maria",
    email: "maria@exemplo.com.br",
    phone_number: "+5511999998888",
    cpf: CPF_VALID,
    tags: ["vip", "budget"],
  },
  {
    name: "João Comércio",
    display_name: null,
    email: null,
    phone_number: "+5521988887777",
    cpf: null,
    tags: [],
  },
  {
    name: null,
    display_name: "Ateliê da Praça",
    email: "atelie@exemplo.com.br",
    phone_number: null,
    cpf: null,
    tags: ["cliente"],
  },
];

function reimports(csv: string): {
  indices: Record<string, number>;
  linhas: Array<Record<string, string | string[] | undefined>>;
} {
  const rows = parseCsv(csv);
  const mapped = mapHeader(rows[0]!);
  expect(mapped.motivo, "o cabeçalho exportado tem de ser aceito pelo import").toBeNull();
  const rowsLocal = rows.slice(1).map((cells) => {
    const { contato: contact, motivo: reason } = mapLinha(cells, mapped.indices);
    expect(reason, `linha recusada pelo import: ${reason}`).toBeNull();
    return contact as Record<string, string | string[] | undefined>;
  });
  return { indices: mapped.indices, linhas: rowsLocal };
}

describe("CSV mirrors columns accepted by the importer", () => {
  it("⭐ Header mirrors all accepted import fields, including birthdate", () => {
    expect(CABECALHO_DO_CSV).toBe("name,display_name,email,phone_number,cpf,birthdate,tags");
    expect(COLUNAS_DO_CSV).toEqual([
      "name",
      "display_name",
      "email",
      "phone_number",
      "cpf",
      "birthdate",
      "tags",
    ]);

    const mappedLocal = mapHeader(CABECALHO_DO_CSV.split(","));
    expect(mappedLocal.motivo).toBeNull();
    expect(Object.keys(mappedLocal.indices).sort()).toEqual([...COLUNAS_DO_CSV].sort());
  });

  it("⭐ Round-trip export/import returns the same people with the same tags", () => {
    const { linhas: rowsLocal2 } = reimports(csvDosContatos(BASE));

    expect(rowsLocal2).toHaveLength(3);
    expect(rowsLocal2[0]).toEqual({
      name: "Maria da Silva",
      display_name: "Maria",
      email: "maria@exemplo.com.br",
      phone_number: "+5511999998888",
      cpf: CPF_VALID,
      tags: ["vip", "budget"],
    });
    expect(rowsLocal2[1]).toMatchObject({
      name: "João Comércio",
      phone_number: "+5521988887777",
    });
    expect(rowsLocal2[1]!.email).toBeUndefined();
    expect(rowsLocal2[1]!.tags).toBeUndefined();
    expect(rowsLocal2[2]).toMatchObject({
      display_name: "Ateliê da Praça",
      email: "atelie@exemplo.com.br",
    });
  });

  it.each(["1990-05-23", "2000-02-29"])(
    "Preserves birthdate %s as a calendar date during export and reimport",
    (birthdate) => {
      const contactLocal = { ...BASE[0]!, birthdate };

      const { linhas: rowsLocal3 } = reimports(csvDosContatos([contactLocal]));

      expect(rowsLocal3[0]!.birthdate).toBe(birthdate);
    },
  );

  it("Keeps the birthdate column empty when the record lacks a date", () => {
    const contactLocal2 = { ...BASE[0]!, birthdate: null };

    const { indices, linhas: rowsLocal4 } = reimports(csvDosContatos([contactLocal2]));

    expect(indices.birthdate).toBeDefined();
    expect(rowsLocal4[0]!.birthdate).toBeUndefined();
  });

  it("Tags use `;`, the separator split by `mapLinha`", () => {
    const csv = csvDosContatos([{ name: "Ana", phone_number: "+5511912345678", tags: ["vip", "frio"] }]);
    expect(linhaDoCsv({ phone_number: "+5511912345678", tags: ["vip", "frio"] })).toContain(
      "vip;frio",
    );
    const { linhas: rowsLocal5 } = reimports(csv);
    expect(rowsLocal5[0]!.tags).toEqual(["vip", "frio"]);
  });

  it("Names retain commas and quotes intact using RFC 4180 audit escaping", () => {
    const csv = csvDosContatos([
      { name: 'Silva, Maria "Da"', phone_number: "+5511912345678", tags: [] },
    ]);
    expect(csv).toContain('"Silva, Maria ""Da"""');
    const { linhas: rowsLocal6 } = reimports(csv);
    expect(rowsLocal6[0]!.name).toBe('Silva, Maria "Da"');
  });

  it("Formula-leading cells export as text, but E.164 phones do not", () => {
    const row = linhaDoCsv({ name: "=SOMA(1;2)", display_name: "@x", phone_number: "+5511999998888" });
    expect(row.startsWith("'=SOMA(1;2),'@x,,+5511999998888,")).toBe(true);
  });

  it("A formula-leading segment after `;` also exports as text because pt-BR Excel splits on `;`", () => {
    const rowLocal = linhaDoCsv({ name: "Ana;=1+1", phone_number: "+5511999998888", tags: ["vip", "=HYPERLINK(\"x\")", "+5511"] });
    expect(rowLocal).toContain("Ana;'=1+1");
    expect(rowLocal.endsWith(`"vip;'=HYPERLINK(""x"");+5511"`)).toBe(true);
    for (const excerpt of rowLocal.split(/[;,]/)) expect(excerpt.replace(/^"/, "")).not.toMatch(/^[=@]/);
  });

  it("A formula-leading segment after newline or comma also exports as text for quote-ignoring readers", () => {
    const rowLocal2 = linhaDoCsv({ name: "Ana\n=1+1", display_name: "a,@x", phone_number: "+5511999998888" });
    expect(rowLocal2).toContain("Ana\n'=1+1");
    expect(rowLocal2).toContain("a,'@x");
    for (const excerptLocal of rowLocal2.split(/[;,\n\r]/)) expect(excerptLocal.replace(/^"/, "")).not.toMatch(/^[=@]/);
  });

  it("BOM leads the output for pt-BR Excel accents and is removed on import", () => {
    const csv = csvDosContatos(BASE);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(parseCsv(csv)[0]![0]).toBe("name");
  });

  it("An empty row does not become an empty contact: import rejects missing phone and email", () => {
    const csv = csvDosContatos([{ name: "Sem Contato", phone_number: null, email: null }]);
    const rows = parseCsv(csv);
    const mappedLocal2 = mapHeader(rows[0]!);
    const { motivo: reasonLocal } = mapLinha(rows[1]!, mappedLocal2.indices);
    expect(reasonLocal).toContain("no phone");
  });
});

describe("vCard is readable by the product's own reader (#2712)", () => {
  it("⭐ `parseVcard` returns each written card's name and phone", () => {
    for (const contactLocal3 of BASE) {
      const card = vcardDoContato(contactLocal3);
      expect(card).not.toBeNull();
      const read = parseVcard(card!);

      const expectedName = contactLocal3.name ?? contactLocal3.display_name;
      const expectedTel = contactLocal3.phone_number ?? "";
      expect(read, `reader não leu: ${card}`).not.toBeNull();
      if (expectedName) expect(read!.name).toBe(expectedName);
      expect(read!.phone_number ?? "").toBe(expectedTel);
    }
  });

  it("⭐ One file contains N cards, one per contact, each readable independently", () => {
    const file = vcardsDosContatos(BASE);
    const cards = file.split("BEGIN:VCARD").filter((c) => c.trim() !== "");

    expect(cards).toHaveLength(3);
    for (const cardLocal of cards) {
      const readLocal = parseVcard(`BEGIN:VCARD${cardLocal}`);
      expect(readLocal).not.toBeNull();
      expect(readLocal!.name.length).toBeGreaterThan(0);
    }
    expect(file.match(/BEGIN:VCARD/g)).toHaveLength(3);
    expect(file.match(/END:VCARD/g)).toHaveLength(3);
  });

  it("Has FN, TEL and EMAIL with TEL in Android/iOS format", () => {
    const cardLocal2 = vcardDoContato(BASE[0]!)!;
    expect(cardLocal2).toContain("BEGIN:VCARD");
    expect(cardLocal2).toContain("VERSION:3.0");
    expect(cardLocal2).toContain("FN:Maria da Silva");
    expect(cardLocal2).toContain("TEL;TYPE=CELL,VOICE:+5511999998888");
    expect(cardLocal2).toContain("EMAIL;TYPE=INTERNET:maria@exemplo.com.br");
    expect(cardLocal2).toContain("END:VCARD");
  });

  it("A contact without a phone still exports FN + EMAIL; without presentable data, it is omitted", () => {
    const onlyEmail = vcardDoContato({ email: "sadez@exemplo.com.br" })!;
    expect(onlyEmail).toContain("FN:sadez@exemplo.com.br");
    expect(onlyEmail).not.toContain("TEL");
    expect(parseVcard(onlyEmail)!.name).toBe("sadez@exemplo.com.br");

    expect(vcardDoContato({ name: "", display_name: null, tags: ["x"] })).toBeNull();
    expect(vcardsDosContatos([{ name: "" }, BASE[0]!]).match(/BEGIN:VCARD/g)).toHaveLength(1);
  });

  it("A newline in the name does not split the card", () => {
    const cardLocal3 = vcardDoContato({ name: "Maria\nSilva", phone_number: "+5511912345678" })!;
    expect(cardLocal3.split("\n")).toHaveLength(6);
    expect(parseVcard(cardLocal3)!.name).toBe("Maria Silva");
  });
});

describe("Filename", () => {
  it("contatos-YYYY-MM-DD.ext uses the audit-export format", () => {
    const today = new Date("2026-10-11T13:00:00.000Z");
    expect(nomeDoArquivo("csv", today)).toBe("contatos-2026-10-11.csv");
    expect(nomeDoArquivo("vcf", today)).toBe("contatos-2026-10-11.vcf");
  });
});

describe("Export query matches the screen query", () => {
  it("⭐ Carries active filters without cursor or limit", () => {
    const qs = new URLSearchParams(
      queryDaExportacao("csv", {
        search: "maria silva",
        tags: ["vip", "budget"],
        tagMode: "ou",
        source: "whatsapp",
        pessoais: true,
        order_by: "display_name",
        order_dir: "asc",
      }),
    );

    expect(qs.get("formato")).toBe("csv");
    expect(qs.get("search")).toBe("maria silva");
    expect(qs.getAll("tag")).toEqual(["vip", "budget"]);
    expect(qs.get("modo")).toBe("ou");
    expect(qs.get("source")).toBe("whatsapp");
    expect(qs.get("pessoais")).toBe("true");
    expect(qs.get("order_by")).toBe("display_name");
    expect(qs.get("order_dir")).toBe("asc");
    expect(qs.has("cursor")).toBe(false);
    expect(qs.has("limit")).toBe(false);
  });

  it("Defaults do not travel: no filter means no parameter and `e` never becomes `modo=e`", () => {
    const qs = new URLSearchParams(queryDaExportacao("vcf", {}));
    expect([...qs.keys()].sort()).toEqual(["formato"]);
    expect(qs.get("formato")).toBe("vcf");

    const withOne = new URLSearchParams(queryDaExportacao("csv", { tags: ["vip"] }));
    expect(withOne.getAll("tag")).toEqual(["vip"]);
    expect(withOne.has("modo")).toBe(false);
    expect(withOne.has("pessoais")).toBe(false);
  });
});
