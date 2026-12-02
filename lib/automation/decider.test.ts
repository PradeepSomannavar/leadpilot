import { describe, expect, it } from "vitest";

import { montarMensagemDaDecisao } from "@/lib/automation/decider";
import { phoneForDisplay } from "@/lib/channels/phone-variants";

const OPTIONS = [
  { id: "quente", rotulo: "Marcar como quente", acao: { type: "add_tag", config: { tags: ["quente"] } } },
  { id: "frio", rotulo: "Marcar como frio", acao: { type: "add_tag", config: { tags: ["frio"] } } },
];

const LEAD_ROW = {
  id: "lead-id-interno-1",
  organization_id: "org-id-interno-1",
  contact_id: "contato-id-interno-1",
  owner_user_id: "usuario-id-interno-1",
  pipeline_id: "funil-id-interno-1",
  stage_id: "etapa-id-interno-1",

  title: "Fulana de Tal",
  status: "open",
  value_cents: 120000,
  currency: "BRL",
  tags: ["site"],
  custom_fields: { forma_de_pagamento: "parcelado" },
  source: "whatsapp",
  source_metadata: { ip: "10.0.0.1" },
};

const CONTACT_ROW = {
  id: "contato-id-interno-1",
  organization_id: "org-id-interno-1",
  name: "Fulana de Tal",
  display_name: "Fulana",
  email: "fulana@exemplo.test",
  email_normalized: "fulana@exemplo.test",
  phone_number: "+5511988887777",
  cpf_hash: "hash-de-cpf-interno",
  cpf_encrypted: "cpf-cifrado-interno",
  tags: ["cliente"],
  is_blocked: false,
};

const EVENT = {
  lead_id: "lead-id-interno-1",
  contact_id: "contato-id-interno-1",
  from_phone: "+5511988887777",
  body_preview: "Dá para parcelar em 10x?",
};

describe("montarMensagemDaDecisao: the prompt includes only the fixed list", () => {
  const prompt = montarMensagemDaDecisao({
    instrucao: "Se quer parcelar, quente; senão, frio.",
    opcoes: OPTIONS,
    contexto: { event: EVENT, lead: LEAD_ROW, contact: CONTACT_ROW },
  });

  it.each([
    ["e-mail", "fulana@exemplo.test"],
    ["telefone", "+5511988887777"],
    ["nome", "Fulana"],
    ["id do lead", "lead-id-interno-1"],
    ["id do contato", "contato-id-interno-1"],
    ["id da organização", "org-id-interno-1"],
    ["id do responsável", "usuario-id-interno-1"],
    ["id do funil", "funil-id-interno-1"],
    ["hash do CPF", "hash-de-cpf-interno"],
    ["CPF cifrado", "cpf-cifrado-interno"],
    ["metadado de origem", "10.0.0.1"],
  ])("excludes %s", (_label, value) => {
    expect(prompt).not.toContain(value);
  });

  it("includes what the decision needs: message, deal and tags", () => {
    for (const value of ["Dá para parcelar em 10x?", "parcelado", "120000", "BRL", "cliente"]) {
      expect(prompt).toContain(value);
    }
  });

  it("excludes the phone when it becomes the deal title for an unnamed contact", () => {
    const phone = phoneForDisplay(CONTACT_ROW.phone_number);
    const withoutName = montarMensagemDaDecisao({
      instrucao: "Se quer parcelar, quente; senão, frio.",
      opcoes: OPTIONS,
      contexto: { event: EVENT, lead: { ...LEAD_ROW, title: phone }, contact: CONTACT_ROW },
    });
    expect(withoutName).not.toContain(phone);
  });
});
