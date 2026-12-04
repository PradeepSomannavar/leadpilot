import { describe, expect, it } from "vitest";

import type { Lead } from "@/lib/types/leads";

import { anexarDadosDoContato, type LinhaDoContatoNoQuadro } from "./dados-do-contato";

const lead = (id: string, contact_id: string | null): Lead => ({ id, contact_id }) as Lead;

const contact = (
  id: string,
  rest: Partial<LinhaDoContatoNoQuadro> = {},
): LinhaDoContatoNoQuadro => ({
  id,
  phone_number: null,
  email: null,
  custom_fields: null,
  is_anonymized: false,
  ...rest,
});

describe("anexarDadosDoContato — contact data received by pipeline cards", () => {
  it("⭐ attaches phone, email and only valid links", () => {
    const leads = anexarDadosDoContato(
      [lead("l1", "c1")],
      [
        contact("c1", {
          phone_number: "+5511999998888",
          email: "ana@exemplo.com",
          custom_fields: {
            link_instagram: "instagram.com/loja",
            link_site: "exemplo.com.br",
            link_facebook: "javascript:alert(1)",
            cor_favorita: "azul",
          },
        }),
      ],
    );

    expect(leads[0]).toMatchObject({
      id: "l1",
      contact_phone: "+5511999998888",
      contact_email: "ana@exemplo.com",
      contact_links: [
        { tipo: "instagram", href: "https://instagram.com/loja" },
        { tipo: "site", href: "https://exemplo.com.br/" },
      ],
    });
    // o link perigoso e o campo que não é link não vazam para o card
    const json = JSON.stringify(leads[0]);
    expect(json).not.toContain("javascript");
    expect(json).not.toContain("cor_favorita");
  });

  it("⭐ anonymized contact (LGPD) returns nothing even with populated row", () => {
    const leads = anexarDadosDoContato(
      [lead("l1", "c1")],
      [contact("c1", { phone_number: "+5511999998888", email: "ana@exemplo.com", is_anonymized: true })],
    );

    expect(leads[0]).not.toHaveProperty("contact_phone");
    expect(leads[0]).not.toHaveProperty("contact_email");
    expect(leads[0]).not.toHaveProperty("contact_links");
  });

  it("empty values do not become fields: board payload stays lean", () => {
    const leads = anexarDadosDoContato([lead("l1", "c1")], [contact("c1", { email: "ana@exemplo.com" })]);

    expect(Object.keys(leads[0]!).sort()).toEqual(["contact_email", "contact_id", "id"]);
  });

  it("deal without contact remains the same object alongside an enriched one", () => {
    const withoutContact = lead("l1", null);
    const withContact = lead("l2", "c1");

    const leads = anexarDadosDoContato(
      [withoutContact, withContact],
      [contact("c1", { email: "ana@exemplo.com" })],
    );

    expect(leads[0]).toBe(withoutContact);
    expect(leads[1]).toMatchObject({ id: "l2", contact_email: "ana@exemplo.com" });
  });

  it("contact without displayable data does not change the list", () => {
    const original = [lead("l1", "c1")];

    expect(anexarDadosDoContato(original, [contact("c1")])).toBe(original);
  });

  it("each deal gets ITS contact data; two deals with same contact get the same data", () => {
    const leads = anexarDadosDoContato(
      [lead("l1", "c1"), lead("l2", "c2"), lead("l3", "c1")],
      [
        contact("c1", { email: "um@exemplo.com" }),
        contact("c2", { email: "dois@exemplo.com" }),
      ],
    );

    expect(leads.map((l) => l.contact_email)).toEqual([
      "um@exemplo.com",
      "dois@exemplo.com",
      "um@exemplo.com",
    ]);
  });
});
