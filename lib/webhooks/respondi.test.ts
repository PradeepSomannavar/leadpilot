import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  buildContactConsentGrant,
  buildContactConsentDenial,
  isRespondiPayload,
  mapRespondiPayload,
  respondiLeadTitle,
  type RespondiPayload,
} from "@/lib/webhooks/respondi";
import { extrairAtribuicaoDoInbound, mapInboundPayload } from "@/lib/webhooks/inbound";

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/webhooks/respondi-imobiliario.json", "utf8"),
) as RespondiPayload;

describe("isRespondiPayload", () => {
  it("Recognizes actual Respondi shape", () => {
    expect(isRespondiPayload(FIXTURE)).toBe(true);
  });
  it("Generic HTML/Zapier forms are not confused with Respondi", () => {
    expect(isRespondiPayload({ nome: "Ana", telefone: "11998765432" })).toBe(false);
  });
  it("respondent without answers is not Respondi, avoiding false positives", () => {
    expect(isRespondiPayload({ form: {}, respondent: { status: "completed" } })).toBe(false);
  });
  it("String form/respondent values are not Respondi", () => {
    expect(isRespondiPayload({ form: "x", respondent: { answers: {} } })).toBe(false);
  });
  it("Empty/null payloads do not crash", () => {
    expect(isRespondiPayload({})).toBe(false);
    expect(isRespondiPayload(null)).toBe(false);
    expect(isRespondiPayload("string")).toBe(false);
  });
});

describe("mapRespondiPayload — actual nested-payload bug", () => {
  it("Name/phone/email come from respondent.answers, not top level", () => {
    const m = mapRespondiPayload(FIXTURE);
    expect(m.name).toBe("Maria Exemplo");
    expect(m.phone).toBe("+5515988887777"); // "55 15988887777" normalizado
    expect(m.email).toBe("maria.exemplo@example.com");
  });

  it("The GENERIC mapper finds nothing in the same production-bug payload", () => {
    const generic = mapInboundPayload(FIXTURE as unknown as Record<string, unknown>);
    expect(generic.name).toBeNull();
    expect(generic.phone).toBeNull();
    expect(generic.email).toBeNull();
  });

  it("Maps requested business fields into custom_fields", () => {
    const m = mapRespondiPayload(FIXTURE);
    expect(m.custom_fields).toMatchObject({
      company_name: "Exemplo Incorporadora",
      instagram_or_site: "@exemploincorporadora",
      city_state: "Sorocaba - SP",
      segment: "Incorporadora",
      role: "Diretor(a) ou gestor(a)",
      monthly_revenue_range: "De R$ 30 mil a R$ 50 mil",
      current_marketing_structure: "Fazemos internamente, mas sem processo definido",
      current_marketing_investment: "De R$ 5 mil a R$ 10 mil",
      viable_investment_range: "De R$ 4 mil a R$ 7 mil por mês",
      commercial_challenge: "Aumentar a conversão da equipe comercial",
      start_timeline: "Mais adiante",
      respondi_score: "55",
      respondi_status: "completed",
      respondi_form_id: "9FiY9mrO",
      respondi_form_name: "Imobiliárias e Incorporadoras",
      respondi_respondent_id: "00000000-0000-4000-8000-000000000001",
    });
  });

  it("Submission ID becomes prefixed external_id for idempotency", () => {
    const m = mapRespondiPayload(FIXTURE);
    expect(m.externalId).toBe("respondi:00000000-0000-4000-8000-000000000001");
  });

  it("Granted consent uses structural legaltext, not Portuguese wording", () => {
    const m = mapRespondiPayload(FIXTURE);
    expect(m.consent).toMatchObject({ granted: true, detectedVia: "legaltext" });
    expect(m.custom_fields.consent_marketing_status).toBe("granted");
  });

  it("Card title prefers company plus contact", () => {
    const m = mapRespondiPayload(FIXTURE);
    expect(respondiLeadTitle(m)).toBe("Exemplo Incorporadora — Maria Exemplo");
  });

  it("Recognizes English aliases without losing fields or consent", () => {
    const m = mapRespondiPayload({
      form: { form_id: "english-form" },
      respondent: {
        answers: {
          "What's your name?": "Ana Example",
          "What's your best email?": "ana@example.test",
          "What's your company's name?": "Example Co",
          "Contact authorization": "Yes",
        },
      },
    });
    expect(m).toMatchObject({
      name: "Ana Example",
      email: "ana@example.test",
      companyName: "Example Co",
      consent: { granted: true, detectedVia: "text_label" },
    });
  });
});

describe("mapRespondiPayload — missing fields are allowed", () => {
  const withoutCompanyNeitherUtm: RespondiPayload = {
    form: { form_id: "abc123", form_name: "Form sem empresa" },
    respondent: {
      status: "completed",
      score: 10,
      answers: {
        "Qual é o seu nome?": "João Sozinho",
        "Qual é o melhor WhatsApp para falarmos sobre essa análise?": "55 11988887777",
      },
      raw_answers: [],
      respondent_id: "resp-sem-empresa-1",
    },
  };

  it("Without company name, title uses the person's name, never a fixed generic label", () => {
    const m = mapRespondiPayload(withoutCompanyNeitherUtm);
    expect(m.companyName).toBeNull();
    expect(respondiLeadTitle(m)).toBe("João Sozinho");
  });

  it("No consent signal means default denial, never consent by omission", () => {
    const m = mapRespondiPayload(withoutCompanyNeitherUtm);
    expect(m.consent).toMatchObject({ granted: false, detectedVia: "not_found", rawAnswer: null });
  });

  it("Unknown new questions become derived custom_fields instead of disappearing", () => {
    const payload: RespondiPayload = {
      form: { form_id: "novo", form_name: "Form com pergunta nova" },
      respondent: {
        status: "completed",
        answers: {
          "Qual é o seu nome?": "Ana Nova",
          "Uma pergunta que ainda não existia quando este código foi escrito?": "resposta X",
        },
        respondent_id: "resp-pergunta-nova",
      },
    };
    const m = mapRespondiPayload(payload);
    const derivedKey = Object.keys(m.custom_fields).find((k) => k.startsWith("respondi_q_"));
    expect(derivedKey).toBeDefined();
    expect(derivedKey).toMatch(/^respondi_q_uma_pergunta_que_ainda_nao_existia/);
    expect(m.custom_fields[derivedKey!]).toBe("resposta X");
  });

  it("Missing respondent_id returns null external_id without breaking", () => {
    const payload: RespondiPayload = {
      form: { form_id: "x" },
      respondent: { answers: { "Qual é o seu nome?": "No id" } },
    };
    const m = mapRespondiPayload(payload);
    expect(m.externalId).toBeNull();
  });
});

describe("mapRespondiPayload — refused consent never becomes granted (decision 10)", () => {
  it("Negative legaltext answers set granted=false while retaining raw response", () => {
    const payload: RespondiPayload = {
      form: { form_id: "f1" },
      respondent: {
        answers: { "Qual é o seu nome?": "Recusou Silva" },
        raw_answers: [
          {
            answer: "no",
            question: { question_id: "x1", question_type: "legaltext", question_title: "Contact authorization" },
          },
        ],
        respondent_id: "resp-recusa-1",
      },
    };
    const m = mapRespondiPayload(payload);
    expect(m.consent).toMatchObject({ granted: false, detectedVia: "legaltext", rawAnswer: "no" });
    expect(m.custom_fields.consent_marketing_status).toBe("declined");
  });

  it("Legacy forms without raw_answers fall back to Portuguese text detection", () => {
    const payload: RespondiPayload = {
      form: { form_id: "f1" },
      respondent: {
        answers: {
          "Qual é o seu nome?": "Aceitou Sem Raw",
          "Autorização de contato": "Aceito",
        },
      },
    };
    const m = mapRespondiPayload(payload);
    expect(m.consent).toMatchObject({ granted: true, detectedVia: "text_label" });
  });
});

describe("buildContactConsentGrant", () => {
  it("Fills marketing and leaves transactional/profiling explicitly null", () => {
    const grant = buildContactConsentGrant("form-123");
    expect(grant.marketing.source).toBe("webhook:respondi");
    expect(grant.marketing.version).toBe("form-123");
    expect(grant.marketing.granted_at).toBeTruthy();
    expect(grant.transactional).toEqual({ granted_at: null, source: null, version: null });
    expect(grant.profiling).toEqual({ granted_at: null, source: null, version: null });
  });
});

describe("buildContactConsentDenial", () => {
  it("Stamps declined_at while retaining null granted_at", () => {
    const rejection = buildContactConsentDenial("form-123");
    expect(rejection.marketing.declined_at).toBeTruthy();
    expect(rejection.marketing.granted_at).toBeNull();
    expect(rejection.marketing.source).toBe("webhook:respondi");
    expect(rejection.marketing.version).toBe("form-123");
    expect(rejection.transactional).toEqual({ granted_at: null, source: null, version: null });
    expect(rejection.profiling).toEqual({ granted_at: null, source: null, version: null });
  });

  it("Differs from column DEFAULT used for contacts who never answered", () => {
    const defaultOfColumn = {
      marketing: { granted_at: null, source: null, version: null },
      transactional: { granted_at: null, source: null, version: null },
      profiling: { granted_at: null, source: null, version: null },
    };
    const rejectionLocal = buildContactConsentDenial(null);
    expect(rejectionLocal).not.toEqual(defaultOfColumn);
    const { declined_at, ...marketingWithoutTimestamp } = rejectionLocal.marketing;
    expect(declined_at).toBeTruthy();
    expect({ ...rejectionLocal, marketing: { ...marketingWithoutTimestamp, source: null, version: null } }).toEqual(
      defaultOfColumn,
    );
  });
});

describe("Respondi ad keys", () => {
  const withQuestion = (title: string, value: string): RespondiPayload => ({
    ...FIXTURE,
    respondent: {
      ...FIXTURE.respondent,
      answers: { ...FIXTURE.respondent.answers, [title]: value },
    },
  });

  it("fbclid questions become attribution, not card fields", () => {
    const m = mapRespondiPayload(withQuestion("fbclid", "IwAR1abc"));
    expect(m.source_metadata.fbclid).toBe("IwAR1abc");
    expect(m.custom_fields.respondi_q_fbclid).toBeUndefined();

    const assignment = extrairAtribuicaoDoInbound(m.source_metadata);
    expect(assignment?.plataforma).toBe("meta_ads");
    expect(assignment?.sourceId).toBe("IwAR1abc");
  });

  it("CONTROL: forms without ad questions invent no attribution", () => {
    const m = mapRespondiPayload(FIXTURE);
    expect(extrairAtribuicaoDoInbound(m.source_metadata)).toBeNull();
  });
});
