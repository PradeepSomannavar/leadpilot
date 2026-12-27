import { describe, it, expect } from "vitest";
import { renderTemplate } from "@/lib/automation/template";

const ctx = {
  contact: { name: "Ana" },
  lead: { title: "Pedido X", custom_fields: { cupom: "BF10" } },
};

describe("renderTemplate", () => {
  it("simple variable", () => expect(renderTemplate("Oi {{contact.name}}!", ctx)).toBe("Oi Ana!"));
  it("nested path", () =>
    expect(renderTemplate("Use {{lead.custom_fields.cupom}}", ctx)).toBe("Use BF10"));
  it("alias {{nome}} resolves contact.name", () =>
    expect(renderTemplate("Oi {{nome}}", ctx)).toBe("Oi Ana"));
  it("{{nome}} falls back to WhatsApp profile name when no name is registered", () => {


    const ofWhatsApp = { contact: { name: null, display_name: "Rafael Melgaço" } };
    expect(renderTemplate("Olá {{nome}},", ofWhatsApp)).toBe("Olá Rafael Melgaço,");
    expect(renderTemplate("Olá {{primeiro_nome}},", ofWhatsApp)).toBe("Olá Rafael,");
  });
  it("{{nome}} does not use technical identifiers as human names", () =>
    expect(
      renderTemplate("Oi {{nome}}", { contact: { name: null, display_name: "59782320914646@lid" } }),
    ).toBe("Oi "));
  it("missing variables become empty, not raw '{{...}}'", () =>
    expect(renderTemplate("X{{lead.ghost}}Y", ctx)).toBe("XY"));
  it("spaces inside braces are tolerated", () =>
    expect(renderTemplate("Oi {{ contact.name }}", ctx)).toBe("Oi Ana"));
  describe("short {{campo}} syntax for lead custom fields (issue #1993)", () => {
    const withFields = {
      contact: { name: "Ana" },
      lead: {
        custom_fields: {
          servico: "projeto_customizado",
          interesses: ["a", "b"],
          qtd: 3,
          vazio: "",
        },
      },
    };
    it("resolves field names submitted by the form", () =>
      expect(renderTemplate("Oi {{nome}}, você quer {{servico}}", withFields)).toBe(
        "Oi Ana, você quer projeto_customizado",
      ));
    it("numbers and lists render readably", () => {
      expect(renderTemplate("{{qtd}} itens", withFields)).toBe("3 itens");
      expect(renderTemplate("{{interesses}}", withFields)).toBe("a, b");
    });
    it("nonexistent fields become empty like any missing variable", () =>
      expect(renderTemplate("X{{fantasma}}Y", withFields)).toBe("XY"));
    it("long paths still work", () =>
      expect(renderTemplate("{{lead.custom_fields.servico}}", withFields)).toBe(
        "projeto_customizado",
      ));
    it("aliases and direct paths take precedence over identically named fields without regressions", () => {
      const collision = {
        contact: { name: "Ana" },
        lead: { custom_fields: { nome: "Other", email: "x@y.com" } },
      };
      expect(renderTemplate("{{nome}}", collision)).toBe("Ana");
      expect(renderTemplate("{{nome}}", { contact: { name: null }, lead: collision.lead })).toBe("");
    });
    it("no lead in context does not crash", () =>
      expect(renderTemplate("{{servico}}", { contact: { name: "Ana" } })).toBe(""));
    it("non-object custom_fields are ignored", () =>
      expect(renderTemplate("{{servico}}", { lead: { custom_fields: ["servico"] } })).toBe(""));
  });
  it("{{primeiro_nome}} is the first word of the name, as in Inbox (#1616)", () =>
    expect(
      renderTemplate("Olá, {{primeiro_nome}}!", { contact: { name: "  Maria  Souza " } }),
    ).toBe("Olá, Maria!"));
  it("{{primeiro_nome}} without a contact becomes empty, leaving the gap visible", () => {
    expect(renderTemplate("Olá, {{primeiro_nome}}!", {})).toBe("Olá, !");
    expect(renderTemplate("{{primeiro_nome}}", { contact: { name: null } })).toBe("");
  });
});

describe("renderTemplate: fallback text {{variavel|\"reserva\"}}", () => {
  const withoutName = { contact: { name: null }, lead: { custom_fields: { cupom: "" } } };

  it("missing data uses the fallback", () => {
    expect(renderTemplate('Oi {{primeiro_nome|"aluno"}}!', withoutName)).toBe("Oi aluno!");
    expect(renderTemplate('Oi {{nome|"aluno"}}!', withoutName)).toBe("Oi aluno!");
    expect(renderTemplate('Use {{cupom|"sem cupom"}}', withoutName)).toBe("Use sem cupom");
    expect(renderTemplate('{{lead.ghost|"nada"}}', withoutName)).toBe("nada");
  });

  it("present data ignores the fallback", () => {
    expect(renderTemplate('Oi {{primeiro_nome|"aluno"}}!', ctx)).toBe("Oi Ana!");
    expect(renderTemplate('Use {{cupom|"sem cupom"}}', ctx)).toBe("Use BF10");
  });

  it("accepts typographic quotes and spaces", () => {
    expect(renderTemplate("Oi {{ nome | “aluno” }}", withoutName)).toBe("Oi aluno");
  });

  it("fallback is author-written text and bypasses formatarValor", () => {
    const escape = (v: string) => v.replace(/&/g, "&amp;");
    expect(renderTemplate('{{nome|"R&D"}}', withoutName, escape)).toBe("R&D");
    expect(renderTemplate("{{nome}}", { contact: { name: "R&D" } }, escape)).toBe("R&amp;D");
  });

  it("malformed fallback does not match and remains as written", () => {
    expect(renderTemplate('{{nome|"a{b"}}', withoutName)).toBe('{{nome|"a{b"}}');
    expect(renderTemplate("{{nome|aluno}}", withoutName)).toBe("{{nome|aluno}}");
  });

  it("calendar name remains team-only, even with a fallback", () => {
    expect(renderTemplate('{{contact.address_book_name|"x"}}', { contact: { address_book_name: "Fulano Interno" } })).toBe("");
  });

  it("contact CPF columns are never included in messages", () => {
    expect(renderTemplate("[{{contact.cpf_hash}}]", { contact: { cpf_hash: "valor-interno" } })).toBe("[]");
    expect(renderTemplate("[{{ contact.cpf_encrypted }}]", { contact: { cpf_encrypted: "valor-interno" } })).toBe("[]");
  });
});
