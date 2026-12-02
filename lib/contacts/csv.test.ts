import { describe, expect, it } from "vitest";

import {
  CSV_MAX_DATA_ROWS,
  CSV_MAX_BYTES,
  mapHeader,
  mapLinha,
  normalizaData,
  normalizaTelefone,
  parseCsv,
} from "./csv";

describe("parseCsv", () => {
  it("Parses simple comma-delimited rows", () => {
    expect(parseCsv("a,b,c\n1,2,3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("Removes Excel UTF-8 BOM", () => {
    expect(parseCsv("\uFEFFnome,tel\nana,+5511")).toEqual([["nome", "tel"], ["ana", "+5511"]]);
  });

  it("Accepts semicolons from pt-BR Excel export", () => {
    expect(parseCsv("nome;telefone\nAna;+5511999998888")).toEqual([
      ["nome", "telefone"],
      ["Ana", "+5511999998888"],
    ]);
  });

  it("Accepts tabs", () => {
    expect(parseCsv("nome\ttelefone\nAna\t+5511")).toEqual([
      ["nome", "telefone"],
      ["Ana", "+5511"],
    ]);
  });

  it("A quoted field supports embedded commas and newlines", () => {
    const csv = 'nome,obs\n"Silva, Maria","linha1\nlinha2"';
    expect(parseCsv(csv)).toEqual([
      ["nome", "obs"],
      ["Silva, Maria", "linha1\nlinha2"],
    ]);
  });

  it("Escaped double quotes become a literal quote", () => {
    expect(parseCsv('a,b\n"Ele disse ""oi""",x')).toEqual([
      ["a", "b"],
      ['Ele disse "oi"', "x"],
    ]);
  });

  it("Accepts CRLF and standalone CR from Excel or legacy Mac", () => {
    expect(parseCsv("a,b\r\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a,b\r1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("Discards a trailing empty row", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("Quotes open a field only at its beginning without swallowing the remainder", () => {
    expect(parseCsv('a\nab"c')).toEqual([["a"], ['ab"c']]);
  });
});

describe("mapHeader", () => {
  it("Maps pt-BR aliases with accents and case", () => {
    const { indices, motivo: reason } = mapHeader(["Nome", "WhatsApp", "E-Mail", "Data de Nascimento"]);
    expect(reason).toBeNull();
    expect(indices.name).toBe(0);
    expect(indices.phone_number).toBe(1);
    expect(indices.email).toBe(2);
    expect(indices.birthdate).toBe(3);
  });

  it("Without a phone/email identifier, fails open with a reason", () => {
    const { motivo: reasonLocal } = mapHeader(["Nome", "Idade"]);
    expect(reasonLocal).toMatch(/no phone or email column/);
  });
});

describe("mapHeader — every recognized alias maps to its field", () => {
  it.each([
    ["name", "name"],
    ["nome", "name"],
    ["cliente", "name"],
    ["display_name", "display_name"],
    ["apelido", "display_name"],
    ["nome_de_exibicao", "display_name"],
    ["email", "email"],
    ["e_mail", "email"],
    ["phone_number", "phone_number"],
    ["telefone", "phone_number"],
    ["whatsapp", "phone_number"],
    ["celular", "phone_number"],
    ["fone", "phone_number"],
    ["cpf", "cpf"],
    ["birthdate", "birthdate"],
    ["nascimento", "birthdate"],
    ["data_de_nascimento", "birthdate"],
    ["aniversario", "birthdate"],
    ["tags", "tags"],
    ["etiquetas", "tags"],
    ["grupos", "tags"],
    // es
    ["nombre", "name"],
    ["apodo", "display_name"],
    ["nombre_para_mostrar", "display_name"],
    ["correo", "email"],
    ["correo_electronico", "email"],
    ["telefono", "phone_number"],
    ["movil", "phone_number"],
    ["nacimiento", "birthdate"],
    ["fecha_de_nacimiento", "birthdate"],
    ["cumpleanos", "birthdate"],
  ])("%s → %s", (alias, field) => {
    expect(mapHeader([alias]).indices).toEqual({ [field]: 0 });
  });
});

describe("mapHeader — Spanish headers as Excel writes them", () => {
  it("Accents, case and spaces: Nombre, Teléfono, Correo electrónico…", () => {
    const { indices, motivo: reasonLocal2 } = mapHeader([
      "Nombre",
      "Nombre para mostrar",
      "Correo electrónico",
      "Teléfono",
      "Fecha de nacimiento",
      "Tags",
    ]);
    expect(reasonLocal2).toBeNull();
    expect(indices).toEqual({
      name: 0,
      display_name: 1,
      email: 2,
      phone_number: 3,
      birthdate: 4,
      tags: 5,
    });
  });

  it("Móvil and Cumpleaños normalize ñ and accents", () => {
    const { indices, motivo: reasonLocal3 } = mapHeader(["Móvil", "Cumpleaños"]);
    expect(reasonLocal3).toBeNull();
    expect(indices).toEqual({ phone_number: 0, birthdate: 1 });
  });

  it("A mixed pt + es header maps every column", () => {
    const { indices, motivo: reasonLocal4 } = mapHeader(["Nome", "Teléfono", "Correo", "Nascimento"]);
    expect(reasonLocal4).toBeNull();
    expect(indices).toEqual({ name: 0, phone_number: 1, email: 2, birthdate: 3 });
  });

  it("Spanish input without phone or correo fails open with the same reason", () => {
    const { motivo: reasonLocal5 } = mapHeader(["Nombre", "Apodo", "Nacimiento"]);
    expect(reasonLocal5).toMatch(/no phone or email column/);
  });
});

describe("End-to-end Spanish CSV: parseCsv → mapHeader → mapLinha", () => {
  function imports(csv: string) {
    const [header, row] = parseCsv(csv);
    const { indices, motivo: reasonHeader } = mapHeader(header!);
    expect(reasonHeader).toBeNull();
    return mapLinha(row!, indices);
  }

  it("Semicolon-delimited with quoted tags containing ';'", () => {
    const { contato: contact, motivo: reasonLocal6 } = imports(
      [
        "nombre;teléfono;correo electrónico;nacimiento;etiquetas",
        'Ana García;+34 612 345 678;ana@ejemplo.com;15/03/1990;"vip; newsletter"',
      ].join("\n"),
    );
    expect(reasonLocal6).toBeNull();
    expect(contact.name).toBe("Ana García");
    expect(contact.phone_number).toBe("+34612345678");
    expect(contact.email).toBe("ana@ejemplo.com");
    expect(contact.birthdate).toBe("1990-03-15");
    expect(contact.tags).toEqual(["vip", "newsletter"]);
  });

  it("Comma-delimited with apodo and móvil", () => {
    const { contato: contactLocal, motivo: reasonLocal7 } = imports(
      [
        "Nombre,Apodo,Móvil,Correo,Fecha de nacimiento,Etiquetas",
        "Luis Pérez,Lucho,+34 699 111 222,luis@ejemplo.com,02/11/1985,vip; newsletter",
      ].join("\n"),
    );
    expect(reasonLocal7).toBeNull();
    expect(contactLocal.name).toBe("Luis Pérez");
    expect(contactLocal.display_name).toBe("Lucho");
    expect(contactLocal.phone_number).toBe("+34699111222");
    expect(contactLocal.email).toBe("luis@ejemplo.com");
    expect(contactLocal.birthdate).toBe("1985-11-02");
    expect(contactLocal.tags).toEqual(["vip", "newsletter"]);
  });
});

describe("Normalize phone", () => {
  it.each([
    ["+5511999998888", "+5511999998888"],
    ["+55 11 99999-8888", "+5511999998888"],
    ["(11) 99999-8888", "+5511999998888"],
    ["11999998888", "+5511999998888"],
    ["(11) 3333-4444", "+551133334444"],
    ["5511999998888", "+5511999998888"],
    ["3284793302", "+5532984793302"],
    ["+553284793302", "+5532984793302"],
  ])("%s → %s", (raw, expected) => {
    expect(normalizaTelefone(raw)).toBe(expected);
  });

  it.each(["123", "abc", "+5511", "999998888"])("Rejects %s", (raw) => {
    expect(normalizaTelefone(raw)).toBeNull();
  });

  it("Empty → null for an optional field", () => {
    expect(normalizaTelefone("")).toBeNull();
  });
});

describe("Normalize date", () => {
  it("Accepts ISO and BR", () => {
    expect(normalizaData("1990-05-12")).toBe("1990-05-12");
    expect(normalizaData("12/05/1990")).toBe("1990-05-12");
  });

  it("Rejects loose formatting", () => {
    expect(normalizaData("12-05-90")).toBeNull();
  });
});

describe("The error phone example uses the organization country", () => {
  it("Another country calling code does not receive the Brazilian example", () => {
    const { indices } = mapHeader(["Nome", "Telefone", "Email", "Tags"]);
    const { motivo: reasonLocal8 } = mapLinha(["Ana", "912", "", ""], indices, undefined, undefined, "+351912345678");
    expect(reasonLocal8).toContain("+351912345678");
    expect(reasonLocal8).not.toContain("+5511999998888");
  });
});

describe("Map row", () => {
  const indices = mapHeader(["Nome", "Telefone", "Email", "Tags"]).indices;

  it("Maps a complete row", () => {
    const { contato: contactLocal2, motivo: reasonLocal9 } = mapLinha(
      ["Ana Silva", "+55 11 99999-8888", "ana@exemplo.com", "vip; newsletter"],
      indices,
    );
    expect(reasonLocal9).toBeNull();
    expect(contactLocal2.name).toBe("Ana Silva");
    expect(contactLocal2.phone_number).toBe("+5511999998888");
    expect(contactLocal2.email).toBe("ana@exemplo.com");
    expect(contactLocal2.tags).toEqual(["vip", "newsletter"]);
  });

  it("A row without phone or email is skipped with a reason", () => {
    const { motivo: reasonLocal10 } = mapLinha(["Só Nome", "", "", ""], indices);
    expect(reasonLocal10).toMatch(/no phone or email/);
  });

  it("Malformed phone produces a named row error", () => {
    const { motivo: reasonLocal11 } = mapLinha(["Ana", "123", "", ""], indices);
    expect(reasonLocal11).toMatch(/invalid phone number/);
  });

  it("Malformed email produces a named row error", () => {
    const { motivo: reasonLocal12 } = mapLinha(["Ana", "", "nao-e-email", ""], indices);
    expect(reasonLocal12).toMatch(/invalid email/);
  });

  it("Missing trailing cells do not crash mapping", () => {
    const { contato: contactLocal3, motivo: reasonLocal13 } = mapLinha(["Ana", "+5511999998888"], indices);
    expect(reasonLocal13).toBeNull();
    expect(contactLocal3.email).toBeUndefined();
  });
});

describe("mapHeader / mapLinha — error messages pass through t()", () => {
  const indices = mapHeader(["Nome", "Telefone", "Email", "Tags"]).indices;
  const DICTIONARY_FAKE: Record<string, string> = {
    "header has no phone or email column": "CABECERA SIN COLUMNA DE TELÉFONO NI E-MAIL",
    "invalid email: ": "E-MAIL INVÁLIDO: ",
    "invalid phone number: ": "TELÉFONO INVÁLIDO: ",
    " (use the number with the country code, for example ":
      " (USA EL NÚMERO CON EL CÓDIGO DEL PAÍS, POR EJEMPLO ",
    "row with no phone or email": "LÍNEA SIN TELÉFONO NI E-MAIL",
  };
  const shout = (text: string): string => DICTIONARY_FAKE[text] ?? text;

  it("mapHeader without an identifier translates fully", () => {
    const { motivo: reasonLocal14 } = mapHeader(["Nome", "Idade"], shout);
    expect(reasonLocal14).toBe("CABECERA SIN COLUMNA DE TELÉFONO NI E-MAIL");
  });

  it("mapHeader without t behaves identically to before", () => {
    const { motivo: reasonLocal15 } = mapHeader(["Nome", "Idade"]);
    expect(reasonLocal15).toBe("header has no phone or email column");
  });

  it("mapLinha without phone/email translates fully", () => {
    const { motivo: reasonLocal16 } = mapLinha(["Só Nome", "", "", ""], indices, shout);
    expect(reasonLocal16).toBe("LÍNEA SIN TELÉFONO NI E-MAIL");
  });

  it("mapLinha with an invalid phone translates fully, including text after the raw value", () => {
    const { motivo: reasonLocal17 } = mapLinha(["Ana", "123", "", ""], indices, shout);
    expect(reasonLocal17).toBe(
      'TELÉFONO INVÁLIDO: "123" (USA EL NÚMERO CON EL CÓDIGO DEL PAÍS, POR EJEMPLO +5511999998888)',
    );
  });

  it("mapLinha with an invalid email translates fully", () => {
    const { motivo: reasonLocal18 } = mapLinha(["Ana", "", "nao-e-email", ""], indices, shout);
    expect(reasonLocal18).toBe('E-MAIL INVÁLIDO: "nao-e-email"');
  });

  it("mapLinha without t behaves as before, degrading to original wording", () => {
    const { motivo: reasonLocal19 } = mapLinha(["Ana", "123", "", ""], indices);
    expect(reasonLocal19).toBe(
      'invalid phone number: "123" (use the number with the country code, for example +5511999998888)',
    );
  });
});

describe("Declared limits", () => {
  it("Row and size caps match route enforcement", () => {
    expect(CSV_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(CSV_MAX_DATA_ROWS).toBe(500);
  });
});

describe("normalizaData rejects correctly shaped but nonexistent dates", () => {
  it.each(["31/02/1990", "30/02/2020", "31/04/2021", "1990-02-31", "2021-13-01"])(
    "Rejects %s",
    (raw) => {
      expect(normalizaData(raw)).toBeNull();
    },
  );

  it("29/02 in a LEAP year remains valid — the guard must not be too broad", () => {
    expect(normalizaData("29/02/2024")).toBe("2024-02-29");
    expect(normalizaData("29/02/2023")).toBeNull();
  });
});
