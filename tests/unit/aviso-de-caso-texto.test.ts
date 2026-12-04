import { describe, expect, it } from "vitest";

import {
  TETOS_DO_TEXTO_DO_LEAD,
  sanitizarTextoDoLead,
} from "@/lib/escalacao/sanitizar-texto-do-lead";
import { montarAvisoDeCaso, primeiroNome } from "@/lib/escalacao/texto-do-aviso";

const BASE = {
  marca: "Acme CRM",
  idioma: "en" as const,
  kind: "financeiro",
  source: "agent" as const,
  title: "Desconto acima da política",
  summary: "15% de desconto no plano anual",
  blocker: "a política permite até 10%",
  caseId: "0b1f7a2e-0000-4000-8000-000000000000",
  nomeDoCliente: "Maria Aparecida de Souza",
  link: "https://crm.exemplo.com.br/app/ai/cases?caso=0b1f7a2e-0000-4000-8000-000000000000",
  respostaWhatsappHabilitada: true,
};

describe("sanitizarTextoDoLead", () => {
  it("remove http URL, www and naked domain — the only link in the warning is the one the server set up", () => {
    expect(sanitizarTextoDoLead("veja em https://mal.example/pague agora", 200)).toBe(
      "veja em agora",
    );
    expect(sanitizarTextoDoLead("entre em www.mal.example e pague", 200)).toBe("entre em e pague");
    expect(sanitizarTextoDoLead("acesse mal.example.com hoje", 200)).toBe("acesse hoje");
  });

  it("removes formatting markers from WhatsApp — imitating a line from the system is phishing", () => {
    expect(sanitizarTextoDoLead("*Abrir:* _agora_ ~já~ `cmd`", 200)).toBe("Abrir: agora já cmd");
  });

  it("removes controls, INCLUDING U+2028/U+2029, and collapses line breaks", () => {
    expect(sanitizarTextoDoLead("linha\u2028dois\u2029tres\n\nquatro\u0007", 200)).toBe(
      "linha dois tres quatro",
    );
  });

  it("Truncates with... and never blows the roof", () => {
    const long = "a".repeat(300);
    const cut = sanitizarTextoDoLead(long, TETOS_DO_TEXTO_DO_LEAD.title);
    expect(cut).not.toBeNull();
    expect([...(cut as string)].length).toBe(TETOS_DO_TEXTO_DO_LEAD.title);
    expect(cut?.endsWith("…")).toBe(true);
  });

  it("text that does not survive cleaning becomes null, never an empty string", () => {


    expect(sanitizarTextoDoLead("https://so-link.example", 200)).toBeNull();
    expect(sanitizarTextoDoLead("   ", 200)).toBeNull();
    expect(sanitizarTextoDoLead(null, 200)).toBeNull();
  });
});

describe("primeiroNome", () => {
  it("returns only the first token", () => {
    expect(primeiroNome("Maria Aparecida de Souza")).toBe("Maria");
  });

  it("preserves anonymized contact label without re-identifying anyone", () => {
    expect(primeiroNome("Cliente Anonimizado #0b1f7a2e")).toBe("Cliente Anonimizado #0b1f7a2e");
  });

  it("no name returns null", () => {
    expect(primeiroNome(null)).toBeNull();
    expect(primeiroNome("   ")).toBeNull();
  });
});

describe("montarAvisoDeCaso", () => {
  it("takes type, subject, first name, what you need, why it crashed and the link", () => {
    const text = montarAvisoDeCaso(BASE);
    expect(text).toContain("Acme CRM");
    expect(text).toContain("Type: Payment");
    expect(text).toContain("Subject: Desconto acima da política");
    expect(text).toContain("Client: Maria");
    expect(text).toContain("What the customer needs: 15% de desconto no plano anual");
    expect(text).toContain("Why the AI got stuck: a política permite até 10%");
    expect(text).toContain(BASE.link);
  });

  it("teaches the team to respond with the case id and the AI resumes the customer", () => {
    const text = montarAvisoDeCaso(BASE);
    expect(text).toContain(`RESPONDER ${BASE.caseId} <reply or decision>`);
    expect(text).toContain(`PERGUNTAR ${BASE.caseId} <question for the customer>`);
    expect(text).toContain("The AI uses your guidance and the history to continue the conversation.");
  });

  it("when opt-in is off it keeps the old warning and does not teach commands", () => {
    const text = montarAvisoDeCaso({ ...BASE, respostaWhatsappHabilitada: false });
    expect(text).toContain("Replying here doesn't reach the client — open the link to reply.");
    expect(text).not.toContain("RESPONDER ");
    expect(text).not.toContain("PERGUNTAR ");
  });

  it("DO NOT take the customer's phone number, CPF or message excerpt", () => {
    const text = montarAvisoDeCaso({
      ...BASE,
      title: "Cliente 529.982.247-25 no +55 31 99896-6398 quer desconto",
      summary: "ele disse: 'meu cpf é 529.982.247-25, me liga no 31998966398'",
      blocker: "a política permite até 10%",
    });
    expect(text).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
    expect(text).not.toMatch(/\+?55\s?\d{2}\s?9?\d{4}[-\s]?\d{4}/);
    expect(text).not.toContain("998966398");
  });

  it("the URL written by the lead disappears; the server link is", () => {
    const text = montarAvisoDeCaso({ ...BASE, title: "veja https://mal.example/paga" });
    expect(text).not.toContain("mal.example");
    expect(text).toContain(BASE.link);
  });

  it("line without content does not appear — the warning does not state that there is a subject when there is none", () => {
    const text = montarAvisoDeCaso({ ...BASE, blocker: null, nomeDoCliente: null });
    expect(text).not.toContain("Why the AI got stuck");
    expect(text).not.toContain("Client:");
    expect(text).toContain("Type: Payment");
  });

  it("unknown type falls into the generic instead of leaking the raw identifier", () => {
    expect(montarAvisoDeCaso({ ...BASE, kind: "kind_que_esta_imagem_nao_conhece" })).toContain(
      "Type: Other",
    );
  });

  it("fail-safe case changes the subject and LABELS the abstract as a citation", () => {
    const text = montarAvisoDeCaso({
      ...BASE,
      source: "guardrail_autofallback",
      title: "Promessa não cumprida",
      summary: "eu te mando o boleto em 5 minutos",
    });
    expect(text).toContain("Subject: The AI promised something and got stuck");
    expect(text).not.toContain("Promessa não cumprida");
    expect(text).toContain("(assembled automatically; check the conversation)");
  });


  it("the brand comes from outside — the text does not know any product name", () => {


    expect(montarAvisoDeCaso({ ...BASE, marca: "Zap do João" })).toContain("Zap do João");
  });
});


it("the return shows the sanitized response and cycle commands, preserving the Case", () => {
  const eventId = "88888888-8888-4888-8888-888888888888";
  const text = montarAvisoDeCaso({ ...BASE, atualizacao: { eventId, ask: "Qual opção?", info: "Primeira https://mal.example" } });
  expect(text).toContain("case update waiting for you");
  expect(text).toContain("Team question: Qual opção?");
  expect(text).toContain("New information from the customer: Primeira");
  expect(text).not.toContain("mal.example");
  expect(text).toContain(`RESPONDER ${BASE.caseId} ATUALIZACAO ${eventId}`);
  expect(text).toContain(`PERGUNTAR ${BASE.caseId} ATUALIZACAO ${eventId}`);
  expect(montarAvisoDeCaso({ ...BASE, respostaWhatsappHabilitada: false, atualizacao: { eventId, ask: "Question", info: "Reply" } })).not.toContain("RESPONDER");
});
