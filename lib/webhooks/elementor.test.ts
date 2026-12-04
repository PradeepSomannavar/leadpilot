import { describe, it, expect } from "vitest";

import { isElementorPayload, mapElementorPayload } from "@/lib/webhooks/elementor";
import { isRdStationPayload } from "@/lib/webhooks/rdstation";
import { isRespondiPayload } from "@/lib/webhooks/respondi";
import { extrairAtribuicaoDoInbound, mapInboundPayload } from "@/lib/webhooks/inbound";

function sending(over: Record<string, string> = {}): Record<string, string> {
  return {
    "form[id]": "57e8a20",
    "form[name]": "form conversao",
    "fields[name][id]": "name",
    "fields[name][type]": "text",
    "fields[name][title]": "Name",
    "fields[name][value]": "Maria Teste",
    "fields[name][required]": "1",
    "fields[email][id]": "email",
    "fields[email][type]": "email",
    "fields[email][title]": "Email",
    "fields[email][value]": "maria.teste@example.com",
    "fields[email][required]": "1",
    "fields[Telefone][id]": "Phone",
    "fields[Telefone][type]": "tel",
    "fields[Telefone][title]": "Phone",
    "fields[Telefone][value]": "11988887777",
    "fields[servico][id]": "servico",
    "fields[servico][type]": "select",
    "fields[servico][title]": "Selecione o serviço você precisa",
    "fields[servico][value]": "projeto_customizado",
    "fields[idv][id]": "idv",
    "fields[idv][type]": "select",
    "fields[idv][title]": "Sobre a Identidade Visual",
    "fields[idv][value]": "idv_atualizar",
    "fields[idv][raw_value]": "idv_atualizar",
    "fields[idv][required]": "1",
    "fields[message][id]": "message",
    "fields[message][type]": "textarea",
    "fields[message][title]": "Message",
    "fields[message][value]": "Quero um orçamento",
    ...over,
  };
}

describe("isElementorPayload", () => {
  it("Recognizes Elementor submissions", () => expect(isElementorPayload(sending())).toBe(true));

  it("Recognizes the equivalent nested shape", () => {
    expect(
      isElementorPayload({
        form: { id: "57e8a20", name: "form conversao" },
        fields: { name: { id: "name", type: "text", title: "Name", value: "Maria Teste" } },
      }),
    ).toBe(true);
  });

  it("Does not capture other-source payloads", () => {
    expect(isElementorPayload({ nome: "Ana", telefone: "11998765432" })).toBe(false);
    expect(isElementorPayload({ fields: { foo: "bar" } })).toBe(false);
    expect(isElementorPayload({ "fields[x][value]": "solto, sem id nem type" })).toBe(false);
    expect(isElementorPayload({ leads: [{ id: "1", name: "A" }] })).toBe(false);
    expect(isElementorPayload(null)).toBe(false);
    expect(isElementorPayload("texto")).toBe(false);
  });

  it("Elementor submissions do not match other sources", () => {
    expect(isRespondiPayload(sending())).toBe(false);
    expect(isRdStationPayload(sending())).toBe(false);
  });
});

describe("mapElementorPayload", () => {
  it("Finds name, phone and email", () => {
    const m = mapElementorPayload(sending());
    expect(m).toMatchObject({
      name: "Maria Teste",
      phone: "+5511988887777",
      email: "maria.teste@example.com",
    });
  });

  it("Finds phones by tel type rather than case-sensitive IDs", () => {
    const m = mapElementorPayload(
      sending({ "fields[Telefone][id]": "campo_xyz_9", "fields[campo_xyz_9][id]": "campo_xyz_9" }),
    );
    expect(m.phone).toBe("+5511988887777");
  });

  it("Finds emails by email type even with arbitrary IDs", () => {
    const base = sending();
    delete base["fields[email][id]"];
    const m = mapElementorPayload({
      ...base,
      "fields[contato][id]": "contato",
      "fields[contato][type]": "email",
      "fields[contato][value]": "outro@example.com",
      "fields[email][type]": "text",
      "fields[email][value]": "",
    });
    expect(m.email).toBe("outro@example.com");
  });

  it("Name falls back to label when ID does not identify it", () => {
    const base = sending();
    for (const k of Object.keys(base)) if (k.startsWith("fields[name]")) delete base[k];
    const m = mapElementorPayload({
      ...base,
      "fields[campo_1][id]": "campo_1",
      "fields[campo_1][type]": "text",
      "fields[campo_1][title]": "Seu nome completo",
      "fields[campo_1][value]": "José da Silva",
    });
    expect(m.name).toBe("José da Silva");
  });

  it("Other fields become ID-keyed custom_fields with form name", () => {
    const m = mapElementorPayload(sending());
    expect(m.custom_fields).toEqual({
      servico: "projeto_customizado",
      idv: "idv_atualizar",
      message: "Quero um orçamento",
      elementor_form_id: "57e8a20",
      elementor_form_name: "form conversao",
    });
  });

  it("required and raw_value are not lead data", () => {
    const fieldsLocal = Object.keys(mapElementorPayload(sending()).custom_fields);
    expect(fieldsLocal).not.toContain("required");
    expect(fieldsLocal).not.toContain("raw_value");
    expect(Object.values(mapElementorPayload(sending()).custom_fields)).not.toContain("1");
  });

  it("Empty fields do not become custom_fields", () => {
    const m = mapElementorPayload(sending({ "fields[message][value]": "  " }));
    expect(m.custom_fields).not.toHaveProperty("message");
  });

  it("Hidden utm fields enter source_metadata like the generic path", () => {
    const m = mapElementorPayload(
      sending({
        "fields[utm_source][id]": "utm_source",
        "fields[utm_source][type]": "hidden",
        "fields[utm_source][value]": "instagram",
      }),
    );
    expect(m.source_metadata).toEqual({ utm_source: "instagram" });
    expect(m.custom_fields).not.toHaveProperty("utm_source");
  });

  it("Unnormalizable phones remain raw_phone rather than actual phones", () => {
    const m = mapElementorPayload(sending({ "fields[Telefone][value]": "12345" }));
    expect(m.phone).toBeNull();
    expect(m.source_metadata.raw_phone).toBe("12345");
  });

  it("Nested checkbox lists are joined", () => {
    const m = mapElementorPayload({
      fields: {
        name: { id: "name", type: "text", title: "Name", value: "Ana" },
        interesses: { id: "interesses", type: "checkbox", title: "Interesses", value: ["a", "b"] },
      },
    });
    expect(m.custom_fields.interesses).toBe("a, b");
  });

  it("No unique submission ID is available", () =>
    expect(mapElementorPayload(sending()).externalId).toBeNull());
});

describe("The defect fixed by this file", () => {
  it("Generic mapper finds NOTHING in this submission and the route rejects 400", () => {
    const m = mapInboundPayload(sending());
    expect(m.name).toBeNull();
    expect(m.phone).toBeNull();
    expect(m.email).toBeNull();
  });
});

describe("Elementor ad keys", () => {
  const elementWithAd = (id: string, valueLocal: string) =>
    sending({ [`fields[${id}][id]`]: id, [`fields[${id}][type]`]: "hidden", [`fields[${id}][value]`]: valueLocal });

  it("Click enters attribution source_metadata, not the card", () => {
    const m = mapElementorPayload(elementWithAd("fbclid", "IwAR1abc"));
    expect(m.source_metadata.fbclid).toBe("IwAR1abc");
    expect(m.custom_fields.fbclid).toBeUndefined();
  });

  it("Uses the SAME attribution field and extractor as the generic path", () => {
    const ofElementor = extrairAtribuicaoDoInbound(
      mapElementorPayload(elementWithAd("fbclid", "IwAR1abc")).source_metadata,
    );
    const ofGeneric = extrairAtribuicaoDoInbound(
      mapInboundPayload({ nome: "Maria", fbclid: "IwAR1abc" }).source_metadata,
    );
    expect(ofElementor).not.toBeNull();
    expect(ofElementor!.plataforma).toBe(ofGeneric!.plataforma);
    expect(ofElementor!.sourceId).toBe(ofGeneric!.sourceId);
    expect(ofElementor!.identidadeDoNavegador!.fbc).toMatch(/^fb\.1\.\d+\.IwAR1abc$/);
    expect(ofGeneric!.identidadeDoNavegador!.fbc).toMatch(/^fb\.1\.\d+\.IwAR1abc$/);
  });

  it("CONTROL: no ad key means no invented attribution", () => {
    const m = mapElementorPayload(sending());
    expect(extrairAtribuicaoDoInbound(m.source_metadata)).toBeNull();
    expect(m.custom_fields.servico).toBe("projeto_customizado");
  });
});
