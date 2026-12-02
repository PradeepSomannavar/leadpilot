import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  MAX_VETOS_DE_FALSO_VAZIO,
  buildOpeningMessage,
  claimsCurrentInboundIsEmpty,
} from "@/lib/agent-engine/agent/inbound-turn";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

describe("current customer message", () => {
  it("stays after the previous memory and wins a contaminated summary", () => {
    const context: LeadContext = {
      lead_id: "11111111-1111-4111-8111-111111111111",
      contact: { name: "Cristiano", phone: null, email: null, tags: [], is_blocked: false },
      conversation_id: "22222222-2222-4222-8222-222222222222",
      last_human_decision: null,
      messages: [
        {
          direction: "outbound",
          body: "Como posso ajudar?",
          sent_at: "2026-09-06T09:01:00-04:00",
        },
        {
          direction: "inbound",
          body: "Quero marcar um horário com a Drª Mara.",
          sent_at: "2026-09-06T09:03:00-04:00",
        },
      ],
    };

    const opening = buildOpeningMessage(
      {
        commitments: [],
        objections: [],
        next_action: "aguardar a mensagem do cliente",
        rolling_summary: "A última mensagem do cliente veio em branco.",
      } as never,
      null,
      context,
      "sem notas",
    );

    expect(opening).toContain("## The customer's current message — priority source");
    expect(opening).toContain('"texto":"Quero marcar um horário com a Drª Mara."');
    expect(opening).toContain("Since it contains text, NEVER say it came empty, blank or wasn't received.");
    expect(opening.indexOf("A última mensagem do cliente veio em branco.")).toBeLessThan(
      opening.indexOf("## The customer's current message — priority source"),
    );
  });

  it("prefers the message pointed out by the job to another inbound message in the history", () => {
    const context: LeadContext = {
      lead_id: "11111111-1111-4111-8111-111111111111",
      contact: { name: "Cristiano", phone: null, email: null, tags: [], is_blocked: false },
      conversation_id: "22222222-2222-4222-8222-222222222222",
      last_human_decision: null,
      messages: [
        { direction: "inbound", body: "registro concorrente sem conteúdo", sent_at: "2026-09-06T18:10:00-04:00" },
      ],
    };

    const opening = buildOpeningMessage(null, null, context, "sem notas", false, [], "", "Quero agendar com a Drª Mara.");

    expect(opening).toContain('"texto":"Quero agendar com a Drª Mara."');
    expect(opening).not.toContain('"texto":"registro concorrente sem conteúdo"');
  });
});

describe("barrier against false empty message warning", () => {
  const inbound = "Eu quero agendar uma consulta com a Drª Mara, já tinha dito antes.";

  it.each([
    "Recebi uma mensagem em branco.",
    "Sua última mensagem veio sem texto.",
    "Notei que a mensagem chegou vazia.",
  ])("reject the false sentence: %s", (candidate) => {
    expect(claimsCurrentInboundIsEmpty(candidate, inbound)).toBe(true);
  });

  it.each([

    "Consegui uma vaga com a Drª Mara — ela ficou com a tarde vazia na quinta.",
    "A agenda dela está vazia na quinta, posso te encaixar às 15h?",
    "Vi aqui e a lista de espera está vazia, então dá pra marcar hoje mesmo.",
    "Sua ficha está sem texto no campo de observações — quer que eu preencha?",
    "Claro. Qual dia e período você prefere para a consulta?",
    "Perfeito, marquei para terça às 9h com a Drª Mara.",
  ])("lets the legitimate phrase pass: %s", (candidate) => {
    expect(claimsCurrentInboundIsEmpty(candidate, inbound)).toBe(false);
  });

  it("does not arm when the message actually has no text", () => {
    expect(claimsCurrentInboundIsEmpty("Recebi uma mensagem em branco.", "   ")).toBe(false);
  });
});

describe("the barrier is in the sending path, not in anyone's function", () => {
  const SOURCE = readFileSync(
    join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );
  const bodySend = (() => {
    const i = SOURCE.indexOf("send_message: tool({");
    const j = SOURCE.indexOf("update_lead_state: tool({", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    return SOURCE.slice(i, j);
  })();

  it("veto runs inside send_message.execute", () => {
    expect(bodySend).toMatch(/claimsCurrentInboundIsEmpty\(body, mensagemDoJob\)/);
    expect(bodySend).toContain("'false_empty_inbound'");
  });

  it("the veto has a CEILING — persisting releases the sending, with registration", () => {
    expect(bodySend).toMatch(/falseEmptyInboundVetoCount \+= 1/);
    expect(bodySend).toMatch(/falseEmptyInboundVetoCount < MAX_VETOS_DE_FALSO_VAZIO/);
    expect(bodySend).toMatch(
      /runLog\.warn\(\s*'fail-safe do gate de falso-vazio[\s\S]{0,160}?vetos: falseEmptyInboundVetoCount/,
    );
  });

  it("the ceiling leaves at least ONE chance for a rewrite before letting go", () => {


    expect(MAX_VETOS_DE_FALSO_VAZIO).toBeGreaterThanOrEqual(2);
  });

  it("he vetoes BEFORE the submission cap — refusing content does not use up the shift quota", () => {
    const veto = bodySend.indexOf("claimsCurrentInboundIsEmpty");
    const ceiling = bodySend.indexOf("max_sends_per_turn");
    expect(veto).toBeGreaterThan(-1);
    expect(ceiling).toBeGreaterThan(-1);
    expect(veto).toBeLessThan(ceiling);
  });
});
