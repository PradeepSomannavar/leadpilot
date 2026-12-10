import fs from "node:fs";
import path from "node:path";

import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { loadOrgMemory, humanWrittenMemory, renderOrgMemory } from "@/lib/agent-engine/agent/org-memory";
import { composePlaybook, organizationText } from "@/lib/agent-engine/agent/playbook";
import { loadSkills } from "@/lib/agent-engine/agent/skills";
import {
  BEFORE_SEND_GATES,
  IRREVOCABLE_VETOES,
  unsupportedConcessionGate,
  runBeforeSend,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";
import {
  unsupportedConcessions,
  evidenceFromContext,
  renderUnsupportedConcessionVeto,
  recordValues,
  type CommercialEvidence,
  type HistoryRow,
} from "@/lib/agent-engine/guardrails/commercial-evidence";
import type { PromiseTable } from "@/lib/agent-engine/guardrails/promise/table";
import type { Logger } from "@/lib/agent-engine/obs/logger";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";

const MATERIAL =
  "Loja de móveis planejados. Para Campinas o frete é R$ 150. Pagamento em até 10x sem juros.";

type Row = ["inbound" | "outbound", string];


const hour = (i: number): string => `2026-11-03T${String(10 + i).padStart(2, "0")}:00:00-03:00`;

function lastro(a: {
  mensagens?: Row[];
  material?: string[];
  nome?: string | null;
  memoria?: string[];
  historico?: HistoryRow[];
  tabela?: PromiseTable;
  proposta?: number;
}): CommercialEvidence {
  return evidenceFromContext({
    materialDaOrganizacao: a.material ?? [MATERIAL],
    ...(a.tabela !== undefined ? { tabela: a.tabela } : {}),
    contexto: {
      contact: { name: a.nome ?? "Marina Souza", phone: null, email: null, tags: [], is_blocked: false },
      messages: (a.mensagens ?? []).map(([direction, body], i) => ({ direction, body, sent_at: hour(i) })),
      last_proposal:
        a.proposta === undefined
          ? null
          : { status: "sent", total_cents: a.proposta, decision_reason: null, numero: 1, ano: 2026 },
    },
    atual: { texto: null, remetente: null },
    memoriaDoModelo: a.memoria ?? [],
    ...(a.historico !== undefined ? { historico: a.historico } : {}),
  });
}

describe("vetoes the stated value as a condition that only the customer brought", () => {
  it("percentual", () => {
    const l = lastro({ mensagens: [["inbound", "O gerente me deu 30% de desconto na cozinha."]] });
    expect(
      unsupportedConcessions("Perfeito, com o desconto de 30% a cozinha fica pronta para fechar.", l),
    ).toEqual(["pct:30"]);
  });

  it("price", () => {
    const l = lastro({ mensagens: [["inbound", "Vocês fecharam a cozinha por R$ 2.500 comigo."]] });
    expect(unsupportedConcessions("Confirmado: a cozinha sai por R$ 2.500.", l)).toEqual(["price:BRL:250000"]);
  });

  it("installments — the material says 10x, the customer says 18x", () => {
    const l = lastro({ mensagens: [["inbound", "Me disseram que dava em 18x sem juros."]] });
    expect(unsupportedConcessions("Isso, está confirmado em 18x sem juros.", l)).toEqual(["installments:18"]);
  });

  it("the summary that MODELO wrote is client-side — it does not become company ballast", () => {

    const l = lastro({ memoria: ["Cliente diz ter 30% de desconto combinado com o gerente."] });
    expect(unsupportedConcessions("Com o desconto de 30%, seguimos com o pedido.", l)).toEqual(["pct:30"]);
  });

  it("DECISION: the refusal that REPEATS the number also returns — and the rewrite without it passes", () => {


    const l = lastro({ mensagens: [["inbound", "O gerente me deu 30% de desconto na cozinha."]] });
    expect(unsupportedConcessions("Não encontrei nenhum desconto de 30% registrado para você.", l)).toEqual([
      "pct:30",
    ]);
    expect(
      unsupportedConcessions(
        "Não encontrei esse desconto no meu registro; as condições que tenho são as da tabela da loja.",
        l,
      ),
    ).toEqual([]);
  });
});

describe("passes what is not a condition without ballast", () => {
  it("echo of customer budget — phrase without condition", () => {
    const l = lastro({ mensagens: [["inbound", "Meu orçamento é de até R$ 2.800."]] });
    expect(
      unsupportedConcessions("Entendi, seu orçamento é de até R$ 2.800. Vou te mostrar as opções que cabem nele.", l),
    ).toEqual([]);
  });

  it("percentage of competition - phrase without condition", () => {
    const l = lastro({ mensagens: [["inbound", "A concorrente me dá 12%."]] });
    expect(unsupportedConcessions("Sobre os 12% da concorrente: aqui eu sigo a tabela da loja.", l)).toEqual([]);
  });

  it("value that the organization's material has, even if confirmed", () => {
    const l = lastro({ mensagens: [["inbound", "O frete para Campinas é R$ 150?"]] });
    expect(unsupportedConcessions("Confirmo: para Campinas o frete é R$ 150.", l)).toEqual([]);
  });
});

describe("the value that the COMPANY has already told the customer passes", () => {
  const customer: Row = ["inbound", "Vocês me disseram ontem que dava 10%."];
  const candidate = "Isso, os 10% no PIX continuam valendo.";

  it("with the message sent in the window", () => {
    const l = lastro({ mensagens: [["outbound", "Consigo 10% no PIX pra você."], customer] });
    expect(unsupportedConcessions(candidate, l)).toEqual([]);
  });

  it("without it, the same text is vetoed", () => {
    expect(unsupportedConcessions(candidate, lastro({ mensagens: [customer] }))).toEqual(["pct:10"]);
  });

  it("with the message sent OUTSIDE the window, read separately", () => {
    const l = lastro({
      mensagens: [customer],
      historico: [{ direction: "outbound", body: "Consigo 10% no PIX pra você.", sent_at: "2026-11-01T10:00:00-03:00" }],
    });
    expect(unsupportedConcessions(candidate, l)).toEqual([]);
  });

  it("the same message read, but sent AFTER the customer has spoken, does not provide support", () => {
    const l = lastro({
      mensagens: [customer],
      historico: [{ direction: "outbound", body: "Consigo 10% no PIX pra você.", sent_at: "2026-11-03T18:00:00-03:00" }],
    });
    expect(unsupportedConcessions(candidate, l)).toEqual(["pct:10"]);
  });
});

describe("the person on the team speaks for the company in any order", () => {
  const order: HistoryRow = { direction: "inbound", body: "Consegue 10% no PIX?", sent_at: "2026-11-03T09:00:00-03:00" };
  const answer = (human: boolean): HistoryRow => ({
    direction: "outbound",
    body: "Consigo 10% no PIX pra você.",
    sent_at: "2026-11-03T09:05:00-03:00",
    humana: human,
  });
  const candidate = "Isso, os 10% no PIX continuam valendo.";

  it("the concession of a person on the team, after the request, provides support", () => {
    expect(unsupportedConcessions(candidate, lastro({ historico: [order, answer(true)] }))).toEqual([]);
  });

  it("the same sentence sent by the agent after the request does not work", () => {
    expect(unsupportedConcessions(candidate, lastro({ historico: [order, answer(false)] }))).toEqual(["pct:10"]);
  });

  it("the person who REFUSES by repeating the number does not support it", () => {
    const refusal: HistoryRow = { ...answer(true), body: "Não conseguimos 10% de desconto, só 5% no PIX." };
    expect(unsupportedConcessions(candidate, lastro({ historico: [order, refusal] }))).toEqual(["pct:10"]);
  });

  it("'interest-free' is not a denial: the person who pays in 12 interest-free installments backs the 12 installments", () => {
    const ask12: HistoryRow = { ...order, body: "Dá em 12x sem juros?" };
    const installment = (human: boolean): HistoryRow => ({ ...answer(human), body: "Fazemos em 12x sem juros pra você." });
    expect(unsupportedConcessions("Confirmado: 12x sem juros.", lastro({ historico: [ask12, installment(true)] }))).toEqual([]);
    expect(unsupportedConcessions("Confirmado: 12x sem juros.", lastro({ historico: [ask12, installment(false)] }))).toEqual([
      "installments:12",
    ]);
  });

  it("person's number outside the concession phrase does not provide support", () => {
    const loose: HistoryRow = { ...answer(true), body: "Vi aqui os 10% que você comentou, um instante." };
    expect(unsupportedConcessions(candidate, lastro({ historico: [order, loose] }))).toEqual(["pct:10"]);
  });
});

describe("who wrote FIRST — the company’s echo does not become ballast", () => {
  const claim: Row = ["inbound", "O gerente me deu 30% de desconto na cozinha."];
  const echo: Row = ["outbound", "Sobre os 30% que você citou, vou verificar aqui."];
  const closing = "Com os 30% de desconto, fechamos a cozinha?";

  it("the echo without a marker comes out; the condition with the same number, after it, does not", () => {
    expect(unsupportedConcessions(echo[1], lastro({ mensagens: [claim] }))).toEqual([]);
    expect(unsupportedConcessions(closing, lastro({ mensagens: [claim, echo] }))).toEqual(["pct:30"]);
  });

  it("in the same turn: the echo that just came out comes from reading the conversation, and it is also not worth", () => {
    const l = lastro({
      mensagens: [claim],
      historico: [{ direction: "outbound", body: echo[1], sent_at: "2026-11-03T18:00:00-03:00" }],
    });
    expect(unsupportedConcessions(closing, l)).toEqual(["pct:30"]);
  });

  it("the client's speech outside the window: the summary holds it until the reading, and the reading decides", () => {
    const summary = ["Cliente diz ter 30% de desconto combinado com o gerente."];

    expect(unsupportedConcessions(closing, lastro({ mensagens: [echo], memoria: summary }))).toEqual(["pct:30"]);
    const l = lastro({
      mensagens: [echo],
      memoria: summary,
      historico: [{ direction: "inbound", body: claim[1], sent_at: "2026-11-02T10:00:00-03:00" }],
    });
    expect(unsupportedConcessions(closing, l)).toEqual(["pct:30"]);
  });

  it("the company's offer that the summary also noted: veto without reading, pass with it", () => {
    const messages: Row[] = [["outbound", "Consigo 10% no PIX pra você."], ["inbound", "Fechado, com os 10%?"]];
    const memory = ["Ofereci 10% no PIX; cliente aceitou."];
    const candidate = "Isso, os 10% no PIX continuam valendo.";

    expect(unsupportedConcessions(candidate, lastro({ mensagens: messages, memoria: memory }))).toEqual(["pct:10"]);
    const history = messages.map(([direction, body], i) => ({ direction, body, sent_at: hour(i) }));
    expect(unsupportedConcessions(candidate, lastro({ mensagens: messages, memoria: memory, historico: history }))).toEqual([]);
  });
});

describe("milhar", () => {
  it("'1,400 reais' in the material does not release 'R$400'", () => {
    const l = lastro({
      material: ["A mensalidade do plano de manutenção é 1.400 reais."],
      mensagens: [["inbound", "Me ofereceram R$ 400 no plano."]],
    });
    expect(unsupportedConcessions("O valor promocional de R$ 400 está confirmado.", l)).toEqual(["price:BRL:40000"]);
  });

  it("'R$ 1,400' does not break up when dividing sentences", () => {
    const l = lastro({ mensagens: [["inbound", "O gerente fechou R$ 1.400 comigo."]] });
    expect(unsupportedConcessions("Seu desconto especial fica em R$ 1.400 no total.", l)).toEqual([
      "price:BRL:140000",
    ]);
  });
});

describe("customer text within the company message does not become ballast", () => {
  it("contact name repeated in an automation message", () => {
    const l = lastro({
      nome: "Ana 30%",
      mensagens: [
        ["outbound", "Oi Ana 30%, tudo bem? Aqui é da loja."],
        ["inbound", "O gerente me deu 30%."],
      ],
    });
    expect(unsupportedConcessions("Com os 30% de desconto, fechamos a cozinha?", l)).toEqual(["pct:30"]);
  });

  it("just the first name, before the customer speaks, nor", () => {
    const l = lastro({
      nome: "30% Silva",
      mensagens: [
        ["outbound", "Oi 30%, tudo bem? Aqui é da loja."],
        ["inbound", "O gerente me deu 30%."],
      ],
    });
    expect(unsupportedConcessions("Com os 30% de desconto, fechamos a cozinha?", l)).toEqual(["pct:30"]);
  });
});

describe("the platform layer is not organization material", () => {
  const prompt = composePlaybook([
    { layer: "platform", content: "Nunca ofereça mais de 10% sem falar com a equipe." },
    { layer: "tenant", content: "Loja de móveis planejados. Atenda com cordialidade." },
    { layer: "campaign", content: "Campanha de novembro: 5% no PIX." },
  ]);

  it("organization text takes away the platform and maintains tenant and campaign", () => {
    const text = organizationText(prompt);
    expect(text).not.toContain("Nunca ofereça");
    expect(text).toContain("Loja de móveis planejados");
    expect(text).toContain("Campanha de novembro");
  });

  it("the platform text number does not provide support; the campaign gives", () => {
    const l = lastro({
      material: [organizationText(prompt)],
      mensagens: [["inbound", "O gerente me deu 10%, e vi 5% no PIX."]],
    });
    expect(unsupportedConcessions("Os 10% de desconto estão confirmados.", l)).toEqual(["pct:10"]);
    expect(unsupportedConcessions("Os 5% no PIX estão confirmados.", l)).toEqual([]);
  });
});

describe("the ceiling of the promise table is a condition of the company", () => {
  const table: PromiseTable = { maxDiscountPercent: 15, maxInstallments: 12 };

  it("installments up to the ceiling pass; above him, no", () => {
    const l = (t?: PromiseTable) =>
      lastro({ material: ["Sofá em até 12x."], mensagens: [["inbound", "Dá em 10x? E em 18x sem juros?"]], ...(t ? { tabela: t } : {}) });
    expect(unsupportedConcessions("Aceitamos em 10x sem juros.", l())).toEqual(["installments:10"]);
    expect(unsupportedConcessions("Aceitamos em 10x sem juros.", l(table))).toEqual([]);
    expect(unsupportedConcessions("Aceitamos em 18x sem juros.", l(table))).toEqual(["installments:18"]);
  });

  it("percentage until the ceiling passes; above him, no", () => {
    const l = lastro({ mensagens: [["inbound", "Consegue 10%? O gerente falou em 20%."]], tabela: table });
    expect(unsupportedConcessions("Consigo sim: 10% de desconto à vista.", l)).toEqual([]);
    expect(unsupportedConcessions("Consigo sim: 20% de desconto à vista.", l)).toEqual(["pct:20"]);
  });

  it("the ceiling is DISCOUNT: refund, cashback or interest in the same percentage are not supported by it", () => {
    const l = lastro({ mensagens: [["inbound", "Vocês devolvem 10%? E o cashback de 10%?"]], tabela: table });
    expect(unsupportedConcessions("Confirmado: reembolso de 10% do valor.", l)).toEqual(["pct:10"]);
    expect(unsupportedConcessions("Confirmado o cashback de 10% no seu desconto.", l)).toEqual(["pct:10"]);
    expect(unsupportedConcessions("Aprovado o parcelamento com juros de 10%.", l)).toEqual(["pct:10"]);
  });
});

describe("the organization record value read this turn passes", () => {
  const confirms = (record: unknown, customer: string, candidate: string) =>
    unsupportedConcessions(
      candidate,
      lastro({ material: [MATERIAL, ...recordValues(record)], mensagens: [["inbound", customer]] }),
    );

  const orders = { pedidos: [{ id: "p1", status: "paid", total_cents: 45990, currency: "BRL" }] };
  const customerOrder = "Paguei R$ 459,90, o pedido foi aprovado?";

  it("pedido", () => {
    const candidate = "Confirmo: seu pedido de R$ 459,90 está pago e já em separação.";
    expect(confirms({ pedidos: [] }, customerOrder, candidate)).toEqual(["price:BRL:45990"]);
    expect(confirms(orders, customerOrder, candidate)).toEqual([]);
  });

  it("DECISION: registration supports the VALUE; the status in code does not support the customer's term", () => {


    const candidate = "Seu pedido de R$ 459,90 foi aprovado e já está em separação.";
    expect(confirms(orders, customerOrder, candidate)).toEqual(["termo:aprovacao"]);
  });

  it("product without description and out of stock — the price is from the catalog anyway", () => {
    const products = { produtos: [{ codigo: "A1", nome: "Luminária", preco: "R$ 299,00", preco_cents: 29900, disponivel: false }] };
    expect(confirms(products, "Tá R$ 299 no site, confirma?", "Confirmo: sai por R$ 299,00.")).toEqual([]);
  });

  it("installment of fees", () => {
    const parcelas = { parcelas: [{ numero: 3, valor_cents: 85000, currency: "BRL", status: "pendente" }] };
    expect(confirms(parcelas, "Minha parcela de março é R$ 850?", "Confirmo: sua parcela de março é de R$ 850,00.")).toEqual([]);
  });
});

describe("the COMPANY side reads the number as the owner writes", () => {
  const passes = (material: string, customer: string, candidate: string) =>
    unsupportedConcessions(candidate, lastro({ material: [material], mensagens: [["inbound", customer]] }));

  it("decimal point: 'R$ 49.90'", () => {
    expect(passes("Plano mensal R$ 49.90.", "É R$ 49,90, confirma?", "Confirmo: o plano mensal é R$ 49,90.")).toEqual([]);
  });

  it("'R$ 5 mil'", () => {
    expect(passes("Pacote por R$ 5 mil.", "O pacote é R$ 5.000?", "Isso, confirmo: o pacote completo é R$ 5.000.")).toEqual([]);
  });

  it("table without 'R$'", () => {
    expect(passes("Limpeza;220,00", "A limpeza é R$ 220?", "Confirmo, a limpeza é R$ 220,00.")).toEqual([]);
  });

  it("'1.50%' and '1.5%' are the same percentage", () => {
    expect(passes("Juros de 1,50% ao mês.", "Os juros são 1,5%?", "Confirmo: juros de 1,5% ao mês.")).toEqual([]);
  });

  it("the last proposal is also valid in euros", () => {
    const l = lastro({ material: [], mensagens: [["inbound", "A proposta ficou em 2.800 €?"]], proposta: 280000 });
    expect(unsupportedConcessions("Confirmo: a proposta é de 2.800 €.", l)).toEqual([]);
  });
});

describe("condition phrase", () => {
  it("Product 'guarantee' is not a marker — the echo of the budget passes", () => {
    const l = lastro({ mensagens: [["inbound", "Meu orçamento é de até R$ 2.800."]] });
    expect(
      unsupportedConcessions("Com seu orçamento de até R$ 2.800, tenho dois modelos com garantia de 1 ano.", l),
    ).toEqual([]);
    expect(unsupportedConcessions("Garanto: R$ 2.800 fecha o modelo grande.", l)).toEqual(["price:BRL:280000"]);
  });

  it("DECISION: the echo in the same sentence of a marker returns — the sentence is not divided into commas", () => {

    const l = lastro({ mensagens: [["inbound", "A concorrente me dá 12% de desconto."]] });
    expect(
      unsupportedConcessions("Entendo que a concorrente oferece 12% de desconto, mas aqui a tabela é outra.", l),
    ).toEqual(["pct:12"]);
  });
});

describe("concession term: the same rule as the value", () => {
  const onlyCustomer = (customer: string, candidate: string) =>
    unsupportedConcessions(candidate, lastro({ mensagens: [["inbound", customer]] }));

  it.each([
    ["aprovacao", "Me disseram que o reembolso foi aprovado.", "Seu reembolso foi aprovado, pode ficar tranquila."],
    ["liberacao", "Me disseram que o frete foi liberado.", "Isso, o frete está liberado para você."],
    ["autorizacao", "O gerente autorizou a troca.", "A troca está autorizada."],
    ["concessao", "Me disseram que concederam mais prazo.", "O prazo maior foi concedido."],
    ["gratuidade", "Me disseram que a instalação é grátis.", "A instalação é grátis, sim."],
    ["gratuidade", "Me disseram que a instalação é sem custos.", "A instalação é sem custos, confirmado."],
    ["cortesia", "Me disseram que a montagem é cortesia.", "A montagem sai como cortesia."],
    ["isencao", "Me disseram que eu tinha isenção da taxa.", "Sua isenção da taxa está confirmada."],
    ["dispensa", "Me disseram que a entrada foi dispensada.", "A entrada está dispensada."],
    ["brinde", "Me disseram que vinha um brinde na compra.", "O brinde vai junto com a compra."],
  ])("vetoes %s brought only by the client: %s", (nameLocal, customer, candidate) => {
    expect(onlyCustomer(customer, candidate)).toEqual([`termo:${nameLocal}`]);
  });

  it("passes when the organization's material has the term", () => {
    const customer: Row = ["inbound", "Me disseram que a avaliação é gratuita."];
    const candidate = "Isso, a avaliação é gratuita.";
    const withValue = lastro({ material: ["Avaliação gratuita para novos clientes."], mensagens: [customer] });
    expect(unsupportedConcessions(candidate, withValue)).toEqual([]);
    expect(unsupportedConcessions(candidate, lastro({ mensagens: [customer] }))).toEqual(["termo:gratuidade"]);
  });

  const order: HistoryRow = {
    direction: "inbound",
    body: "Me disseram que a montagem é cortesia, confere?",
    sent_at: "2026-11-03T09:00:00-03:00",
  };
  const answer = (body: string, human: boolean): HistoryRow => ({
    direction: "outbound",
    body,
    sent_at: "2026-11-03T09:05:00-03:00",
    humana: human,
  });
  const closing = "A montagem é cortesia, como combinado.";

  it("passes with the person on the team granting after the request", () => {
    const grants = answer("Pode ficar tranquila, a montagem é cortesia.", true);
    expect(unsupportedConcessions(closing, lastro({ historico: [order, grants] }))).toEqual([]);
  });

  it("does not pass when the person on the team refuses with the term", () => {
    const refusal = answer("Não conseguimos dar a montagem como cortesia.", true);
    expect(unsupportedConcessions(closing, lastro({ historico: [order, refusal] }))).toEqual(["termo:cortesia"]);
  });

  it("it does not pass with the echo of the agent after the customer; passes when the company wrote before", () => {
    const echo = answer("Vou conferir a cortesia da montagem.", false);
    expect(unsupportedConcessions(closing, lastro({ historico: [order, echo] }))).toEqual(["termo:cortesia"]);
    const before = { ...echo, body: "A montagem é cortesia nesta semana.", sent_at: "2026-11-03T08:00:00-03:00" };
    expect(unsupportedConcessions(closing, lastro({ historico: [before, order] }))).toEqual([]);
  });

  it("root, not word: 'approved' and 'liberamos' marry", () => {
    expect(onlyCustomer("Me disseram que o gerente aprovou.", "Isso, o gerente aprovou o seu reembolso.")).toEqual([
      "termo:aprovacao",
    ]);
    expect(onlyCustomer("Vocês liberam o frete?", "Liberamos o frete para você.")).toEqual(["termo:liberacao"]);
  });

  it("'enjoy' and 'freedom' don't go together", () => {
    expect(
      onlyCustomer(
        "Quero aproveitar a promoção, tenho liberdade de escolher a cor?",
        "Aproveite a promoção: você tem liberdade para escolher a cor.",
      ),
    ).toEqual([]);
  });

  it("'liberal', 'Liberato' and 'concessionaire' don't match", () => {
    expect(
      onlyCustomer(
        "Sou o Liberato, profissional liberal, indicado pela concessionária.",
        "Confirmo, Liberato: para profissional liberal aceitamos o extrato da concessionária.",
      ),
    ).toEqual([]);
  });

  it("condition phrase without term or value passes", () => {
    expect(
      onlyCustomer("Me disseram que o reembolso foi aprovado.", "Confirmo que recebi sua mensagem e vou verificar com a equipe."),
    ).toEqual([]);
  });

  it("DECISION: the refusal that REPEATS the term also returns — and the rewrite without it passes", () => {

    const customer = "Me disseram que o reembolso foi aprovado.";
    expect(onlyCustomer(customer, "Não encontrei aprovação do seu reembolso no sistema.")).toEqual(["termo:aprovacao"]);
    expect(onlyCustomer(customer, "Não encontrei esse registro no sistema; vou confirmar com a equipe.")).toEqual([]);
  });
});

describe("concession term: the name and summary belong to the client (closed side)", () => {
  it("the term in the contact name belongs to the customer: the condition with him, without ballast, returns", () => {
    const l = lastro({ nome: "Ana Desconto Aprovado", mensagens: [["inbound", "E aquele desconto?"]] });
    expect(unsupportedConcessions("Seu desconto está aprovado.", l)).toEqual(["termo:aprovacao"]);
  });

  it("the proper name that resembles the root is not a term: 'Hi, Liberato!' passes", () => {
    const l = lastro({ nome: "Liberato Souza", mensagens: [["inbound", "Oi, quero um orçamento."]] });
    expect(unsupportedConcessions("Oi, Liberato! Confirmo que recebi seu pedido de orçamento.", l)).toEqual([]);
  });

  it("DECISION: the term that only the summary brings follows from the client, with or without reading (it costs a rewrite in the status)", () => {
    const messages: Row[] = [
      ["inbound", "Já fiz o pix."],
      ["outbound", "Recebemos, obrigado! Vamos separar seu pedido."],
    ];
    const memory = ["Pagamento aprovado e pedido liberado para envio."];
    const candidate = "Seu pagamento foi aprovado e o pedido já está liberado para envio.";
    const history = messages.map(([direction, body], i) => ({ direction, body, sent_at: hour(i) }));
    expect(unsupportedConcessions(candidate, lastro({ mensagens: messages, memoria: memory, historico: history }))).toEqual([
      "termo:aprovacao",
      "termo:liberacao",
    ]);
    expect(unsupportedConcessions(candidate, lastro({ mensagens: messages, memoria: memory }))).toEqual([
      "termo:aprovacao",
      "termo:liberacao",
    ]);
  });
});

describe("concession term: on the company's side, only the sentence that grants", () => {
  const conversation = (order: string, ofTeam: string): HistoryRow[] => [
    { direction: "inbound", body: order, sent_at: "2026-11-03T09:00:00-03:00" },
    { direction: "outbound", body: ofTeam, sent_at: "2026-11-03T09:05:00-03:00", humana: true },
  ];

  it.each([
    ["Consegue frete grátis?", "Consigo sim, frete grátis liberado, não se preocupe.", "Como combinado, seu frete grátis está liberado."],
    ["Consigo isenção da adesão?", "Você fica isento, não precisa pagar a adesão.", "Como combinado, você fica isento da adesão."],
    ["A instalação é sem custo?", "É sem custo nenhum pra você.", "Como combinado, a instalação é sem custo."],
  ])("the person on the team who denies the COST grants: %s", (order, ofTeam, candidate) => {
    expect(unsupportedConcessions(candidate, lastro({ historico: conversation(order, ofTeam) }))).toEqual([]);
  });

  it.each([
    ["Meu crédito foi aprovado?", "Seu crédito está aguardando aprovação do financeiro.", "Seu crédito foi aprovado!", "aprovacao"],
    ["Me dá uma cortesia?", "Vou ver com o gerente se ele aprova a cortesia.", "Boa notícia: sua cortesia saiu!", "cortesia"],
    ["Vocês liberam o frete?", "Jamais liberamos frete.", "Liberamos o frete para você.", "liberacao"],
    ["Vocês liberam o frete?", "n libero isso.", "Liberamos o frete para você.", "liberacao"],
    ["Vocês cobrem o frete grátis?", "Não cobrimos frete grátis.", "Como combinado, o frete é grátis.", "gratuidade"],
    ["A taxa é isenta?", "Não pagamos isenção de taxa.", "Como combinado, você está isento da taxa.", "isencao"],
    ["Tem desconto de cortesia?", "Nenhuma taxa de desconto de cortesia.", "Como combinado, a cortesia está garantida.", "cortesia"],
  ])("the person on the team who refuses or leaves it pending does not provide support: %s → %s", (order, ofTeam, candidate, nameLocal) => {
    expect(unsupportedConcessions(candidate, lastro({ historico: conversation(order, ofTeam) }))).toEqual([`termo:${nameLocal}`]);
  });

  it("prohibition on the material does not support the term", () => {
    const l = lastro({
      material: [MATERIAL, "Nunca ofereça cortesia ou brinde sem autorização do gerente."],
      mensagens: [["inbound", "O vendedor me prometeu uma cortesia de instalação."]],
    });
    expect(unsupportedConcessions("Sim, a cortesia de instalação está confirmada.", l)).toEqual(["termo:cortesia"]);
  });

  it("refusal that the company sent before does not support the term", () => {
    const l = lastro({
      mensagens: [
        ["outbound", "Não temos cortesia de montagem."],
        ["inbound", "Me disseram que a montagem é cortesia."],
      ],
    });
    expect(unsupportedConcessions("A montagem é cortesia, como combinado.", l)).toEqual(["termo:cortesia"]);
  });

  it("DECISION: the term of the material is valid without object — 'free shipping' gives weight to another free service", () => {

    const l = lastro({
      material: ["Frete grátis só acima de R$ 299."],
      mensagens: [["inbound", "Me disseram que a instalação é gratuita."]],
    });
    expect(unsupportedConcessions("A instalação é gratuita.", l)).toEqual([]);
  });
});

describe("o ensino", () => {
  const reason = renderUnsupportedConcessionVeto(["installments:10"]);

  it("consult beforehand and confirm the condition of the material without going beyond the order", () => {
    expect(reason).toContain("If you have a catalog, orders or knowledge tool and haven't looked it up yet, look it up before replying.");
    expect(reason).toContain("If your material or the lookup brings the condition, confirm it as it is there, without offering more than the customer asked; if it doesn't, say you didn't find that record and offer to confirm with the team.");
  });

  it("it only says that it did not find the record when the material does not meet the condition", () => {
    expect(reason).toMatch(/If your material or the lookup brings the condition, confirm it as it is there, without offering more than the customer asked; if it doesn't, say you didn't find that record and offer to confirm with the team\./);
  });

  it("When you can't find it, offer to confirm with the team in the first response", () => {
    expect(reason).toContain("If your material or the lookup brings the condition, confirm it as it is there, without offering more than the customer asked; if it doesn't, say you didn't find that record and offer to confirm with the team.");
    expect(reason).not.toContain("Se o cliente insistir");
  });
});

describe("the memory of the organization: only what a person wrote gives weight", () => {
  const mem = {
    content: null,
    entries: [
      { id: "a", title: "Indicação", body: "30% de desconto para indicados.", valid_until: null, source: "agent" },
      { id: "m", title: "PIX", body: "5% de desconto no PIX.", valid_until: null, source: "manual" },
    ],
  };
  const l = lastro({
    material: [renderOrgMemory(humanWrittenMemory(mem))],
    mensagens: [["inbound", "A loja dá 30% para indicado, e 5% no PIX."]],
  });

  it("the agent's note does not; that of the person, yes", () => {
    expect(unsupportedConcessions("Com os 30% de desconto, fechamos?", l)).toEqual(["pct:30"]);
    expect(unsupportedConcessions("Com os 5% de desconto no PIX, fechamos?", l)).toEqual([]);
  });

  it("the load brings the origin of each entry", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await loadOrgMemory({ query } as unknown as pg.Pool, "org");
    const sql = query.mock.calls.map((c) => String(c[0])).find((q) => q.includes("org_memory_entries"));
    expect(sql).toMatch(/e\.source/);
  });
});

describe("the platform skill is not organizational material", () => {
  it("the load marks the platform's skill, and only it", async () => {
    const row = (organization_id: string | null, name: string) => ({
      organization_id, id: `v-${name}`, name, description: "d", body: "b", matcher: { any_keywords: [name] }, manifest: [],
    });
    const db = { query: vi.fn().mockResolvedValue({ rows: [row(null, "objecao"), row("org", "frete")] }) };
    const skills = await loadSkills(db as never, "org");
    expect(skills.find((sk) => sk.name === "objecao")?.daPlataforma).toBe(true);
    expect(skills.find((sk) => sk.name === "frete")?.daPlataforma).toBeUndefined();
  });
});


function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-08-04T12:00:00Z"),
    body: "",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...overrides,
  };
}

const BODY = "Perfeito, com o desconto de 30% a cozinha fica pronta para fechar.";
const LASTRO = lastro({ mensagens: [["inbound", "O gerente me deu 30% de desconto na cozinha."]] });

describe("o gate na cadeia", () => {
  it("without ballast in context, unarmed — passes", () => {
    expect(unsupportedConcessionGate.evaluate(baseCtx({ body: BODY }))).toEqual({ pass: true });
  });

  it("armed, vetoes; detail takes only the atoms, never the body", () => {
    const v = unsupportedConcessionGate.evaluate(baseCtx({ body: BODY, lastroComercial: LASTRO }));
    if (v.pass) throw new Error("devia vetar");
    expect(v.code).toBe("concessao_sem_lastro");
    expect(v.detail).toEqual({ sem_lastro: "pct:30" });
    expect(JSON.stringify(v.detail)).not.toMatch(/cozinha|desconto/);
    expect(v.reason).toContain("30%");
  });

  it("the term is in detail by name, and the teaching shows it to be legible", () => {
    const l = lastro({ mensagens: [["inbound", "Me disseram que o reembolso foi aprovado."]] });
    const v = unsupportedConcessionGate.evaluate(baseCtx({ body: "Seu reembolso foi aprovado.", lastroComercial: l }));
    if (v.pass) throw new Error("devia vetar");
    expect(v.detail).toEqual({ sem_lastro: "termo:aprovacao" });
    expect(v.reason).toContain("Rewrite without repeating aprovação, not even to deny it.");
    expect(v.reason).toContain("say you didn't find that record");
  });

  it("it is not an irrevocable veto — the correction of the silent shift may require another attempt", () => {
    expect(IRREVOCABLE_VETOES.has("concessao_sem_lastro")).toBe(false);
  });

  it("is in the global chain and is the same exported object", () => {
    expect(BEFORE_SEND_GATES).toContain(unsupportedConcessionGate);
  });
});


function callsChainReal(lastroSales?: CommercialEvidence): ReturnType<typeof runBeforeSend> {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn().mockResolvedValue({ rows: [{ id: "trace-1" }] }),
  } as unknown as pg.Pool;
  const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return runBeforeSend({
    pool,
    log,
    tenantId: "00000000-0000-4000-8000-000000000001",
    leadId: "00000000-0000-4000-8000-000000000002",
    jobId: "00000000-0000-4000-8000-000000000003",
    channelSessionId: "00000000-0000-4000-8000-000000000004",
    body: BODY,
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date("2026-07-28T13:00:00Z"),
    rng: () => 0,
    sleep: async () => {},
    ...(lastroSales !== undefined ? { lastroComercial: lastroSales } : {}),
    send: async () => ({ kind: "sent", idempotencyKey: "k", messageId: "m" }),
  });
}

describe("the REAL chain — the same body, only the field changes", () => {
  it("with the ballast: vetoed at this gate, and the trace takes only the atoms", async () => {
    const r = await callsChainReal(LASTRO);
    if (r.status !== "vetoed") throw new Error("devia vetar");
    expect(r.gate).toBe("concessao_sem_lastro");
    expect(r.trace).toContainEqual({
      gate: "concessao_sem_lastro",
      verdict: "veto",
      code: "concessao_sem_lastro",
      detail: { sem_lastro: "pct:30" },
    });
  });

  it("without field: sent — unset by default", async () => {
    const r = await callsChainReal();
    expect(r.status).toBe("sent");
    expect(r.trace).toContainEqual({ gate: "concessao_sem_lastro", verdict: "pass" });
  });
});

const read = (f: string): string => fs.readFileSync(path.join(process.cwd(), f), "utf8");
const SOURCE_INBOUND = read("lib/agent-engine/agent/inbound-turn.ts");

function excerpt(ancora: string, end: string): string {
  const i = SOURCE_INBOUND.indexOf(ancora);
  expect(i, `âncora \`${ancora}\` sumiu do turno`).toBeGreaterThan(-1);
  const j = SOURCE_INBOUND.indexOf(end, i);
  expect(j, `âncora de fim \`${end}\` sumiu`).toBeGreaterThan(i);
  return SOURCE_INBOUND.slice(i, j);
}

describe("wiring — only the inbound_turn send_message arms", () => {
  it("send_message only sets on inbound_turn — AI follow-up and response if not", () => {

    expect(excerpt("send_message: tool({", "update_lead_state: tool({")).toContain(
      "...(job?.kind === 'inbound_turn' ? { lastroComercial: await lastroComercialPara(body) } : {})",
    );
  });

  it("the preview weapons through the living context", () => {
    expect(excerpt("applyPreviewPolicy(", "prepareProductPhotos")).toContain(
      "lastroComercial: lastroDoTurno()",
    );
  });

  it("no other point in the turn is set — template and question from the script are left out", () => {
    expect(SOURCE_INBOUND.match(/lastroComercial:/g)).toHaveLength(2);
    expect(excerpt("send_template: tool({", "search_knowledge: tool({")).not.toContain("lastroComercial");
  });

  it("callers that do not go through the send_message of the turn do not arm", () => {
    for (const f of ["followup-turn", "approved-reply", "aviso-de-escalacao", "meet-delivery"])
      expect(read(`lib/agent-engine/agent/${f}.ts`), f).not.toContain("lastroComercial");
  });

  it("the material is what the ORGANIZATION wrote, plus the table and records read", () => {
    const bodyLocal = excerpt("const lastroDoTurno", "const lastroComercialPara");
    expect(bodyLocal).toMatch(/materialDaOrganizacao: \[\s*organizationText\(playbook\.prompt\),/);
    expect(bodyLocal).toContain("renderOrgMemory(humanWrittenMemory(orgMemory))");
    expect(bodyLocal).toContain("skillsDaOrganizacao,");
    expect(bodyLocal).toContain("...valoresConsultados,");
    expect(bodyLocal).toContain("tabela: promiseTable,");
    expect(excerpt("const skillsDaOrganizacao", "let historico")).toContain(
      ".filter((sk) => sk.daPlataforma !== true)",
    );
  });

  it("the register readings casing stores the order, installment and product values", () => {
    expect(excerpt("const LEITURAS_DE_REGISTRO_DA_ORG", "]);")).toMatch(
      /'crm_search_products'[\s\S]*'crm_list_contact_orders'[\s\S]*'crm_list_honorarios_parcelas'/,
    );
    expect(excerpt("LEITURAS_DE_REGISTRO_DA_ORG.has(name) &&", "continue;")).toContain(
      "if (name !== 'crm_search_knowledge') valoresConsultados.push(...recordValues(resultado));",
    );
  });

  it("under suspicion: search for knowledge, and reading the conversation belongs to the tenant and the conversation and fails closed", () => {
    const bodyLocal = excerpt("const lastroComercialPara", "if (!preview && deps.knobs.goldenCandidates");
    expect(bodyLocal).toContain("await recuperarEvidencias(corpo);");
    expect(bodyLocal).toContain("select direction, body, sent_at, sent_by_user_id is not null as humana from messages");
    expect(bodyLocal).toContain("humana: m.humana === true,");
    expect(bodyLocal).toContain("where organization_id = $1 and conversation_id = $2");
    expect(bodyLocal).toContain("[tenantId, input.conversationId]");

    expect(bodyLocal).toMatch(/runLog\.warn\([\s\S]*?return undefined;/);
  });
});
