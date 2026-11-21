import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { CHANNEL_PROVIDER_META, CHANNEL_PROVIDER_WAHA, capabilitiesOf } from "@/lib/channels/capabilities";

const FONTE = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

/** O corpo do `execute` da tool — recortado para as asserções não casarem noutro lugar. */
function corpoDoExecute(): string {
  const i = FONTE.indexOf("send_template: tool({");
  expect(i, "âncora `send_template: tool({` sumiu do turno").toBeGreaterThan(-1);
  const j = FONTE.indexOf("search_knowledge: tool({", i);
  expect(j, "âncora de fim (a tool seguinte) sumiu").toBeGreaterThan(i);
  return FONTE.slice(i, j);
}

describe("send_template — a tool só existe onde o canal a exige", () => {
  it("a decisão vem de capabilitiesOf, não de um literal de provider", () => {
    const gate = FONTE.slice(FONTE.indexOf("delete rawTools.send_template") - 400);
    expect(gate).toMatch(/capabilitiesOf\([^)]*\)\.requiresTemplates/);
    expect(gate.slice(0, 400)).not.toMatch(/===\s*['"]meta_cloud['"]/);
  });

  it("a matriz sustenta a decisão: WAHA não exige template, Cloud API exige", () => {
    // Se esta expectativa inverter, o gate acima continua correto e o comportamento
    // muda junto — que é exatamente o ponto de decidir por capability.
    expect(capabilitiesOf(CHANNEL_PROVIDER_WAHA).requiresTemplates).toBe(false);
    expect(capabilitiesOf(CHANNEL_PROVIDER_META).requiresTemplates).toBe(true);
  });

  it("a remoção acontece de fato — a tool some do objeto, não só do prompt", () => {
    // `delete` sobre o mapa de tools, não uma flag lida adiante: tool que continua no
    // objeto continua chamável pelo modelo, mesmo que o prompt não a descreva.
    expect(FONTE).toMatch(/delete rawTools\.send_template;/);
  });
});

describe("send_template — o execute não pode virar rota de fuga dos guardrails", () => {
  it("o corpo RENDERIZADO passa pela cadeia before_send", () => {
    const corpo = corpoDoExecute();
    expect(corpo).toMatch(/renderTemplateBody\(/);
    expect(corpo).toMatch(/runBeforeSend\(/);
    expect(corpo).toMatch(/body:\s*rendered/);
  });

  it("declara isTemplate: true — senão o próprio gate de janela veta o template", () => {
    expect(corpoDoExecute()).toMatch(/isTemplate:\s*true/);
  });

  it("o veto da cadeia devolve erro ao modelo em vez de enviar assim mesmo", () => {
    const corpo = corpoDoExecute();
    expect(corpo).toMatch(/chain\.status === 'vetoed'/);
    // O `return` do veto vem ANTES de qualquer uso do outcome: um veto que caísse no
    // caminho de sucesso reportaria "enviada" para algo que não saiu.
    expect(corpo.indexOf("chain.status === 'vetoed'")).toBeLessThan(corpo.indexOf("outcomes.push"));
  });

  it("o envio carrega o template como template, não como texto", () => {
    const corpo = corpoDoExecute();
    expect(corpo).toMatch(/template:\s*\{\s*name:\s*template_name,\s*language,\s*values\s*\}/);
  });

  it("'existe' não é 'pode disparar': status não-APPROVED é recusado ANTES da Meta", () => {
    const corpo = corpoDoExecute();
    expect(corpo).toMatch(/isStatusSendable\(/);
    expect(corpo).toMatch(/template_nao_aprovado/);
    // Selecionar `status` é o que torna a checagem possível: sem a coluna, o gate
    // acima compilaria contra `undefined` e aprovaria tudo.
    expect(corpo).toMatch(/definicaoNaConexao<[\s\S]*?\['components', 'parameter_format', 'status'\]/);
    // E a definição é a DESTA conexão (lib/channels/linha-do-espelho.ts): sem o
    // escopo, o agente conferia o modelo de outro número com o mesmo nome.
    expect(corpo).toMatch(/channelSessionId: input\.channelSessionId/);
  });

  it("as duas recusas são códigos DIFERENTES — pedem ações humanas diferentes", () => {
    // Colapsar "não existe" e "não aprovado" no mesmo erro manda o operador criar um
    // template que já existe, em vez de olhar a análise da Meta.
    const corpo = corpoDoExecute();
    expect(corpo).toMatch(/template_desconhecido/);
    expect(corpo).toMatch(/template_nao_aprovado/);
    expect(corpo.indexOf("template_desconhecido")).not.toBe(corpo.indexOf("template_nao_aprovado"));
  });

  it("template inexistente vira erro instrutivo, não exceção", () => {
    // O modelo pode inventar um nome. Estourar aqui mataria o turno inteiro por um
    // palpite errado do LLM, com o lead do outro lado esperando.
    const corpo = corpoDoExecute();
    expect(corpo).toMatch(/template_desconhecido/);
    expect(corpo).toMatch(/End the turn; a human needs to set it up\./);
  });
});

describe("send_template — a definição que o modelo lê", () => {
  const schema = AGENT_TOOL_DEFS.send_template.inputSchema;

  it("aceita a chamada bem-formada", () => {
    const r = schema.safeParse({
      template_name: "pedido_confirmado",
      language: "pt_BR",
      values: { "1": "Ana", "2": "1234" },
    });
    expect(r.success).toBe(true);
  });

  it("recusa idioma vazio — 'pt' e 'pt_BR' são templates DIFERENTES na Meta", () => {
    expect(schema.safeParse({ template_name: "x", language: "", values: {} }).success).toBe(false);
  });

  it("recusa nome vazio", () => {
    expect(schema.safeParse({ template_name: "", language: "pt_BR", values: {} }).success).toBe(false);
  });

  it("a descrição diz QUANDO usar — tool sem gatilho o modelo usa na hora errada", () => {
    const d = AGENT_TOOL_DEFS.send_template.description;
    expect(d).toMatch(/send_message/);
    expect(d).toMatch(/Use it ONLY when send_message was refused because the 24-hour window with the contact closed — the error message says when that's the case\./);
  });
});

describe("a regra de disparabilidade tem UM dono", () => {
  it("isStatusSendable concorda com bindingState — a regra não se bifurcou", async () => {
    const { bindingState, isStatusSendable } = await import("@/lib/channels/meta/template-binding");
    const binding = { name: "t", language: "pt_BR", contractHash: "h", values: {} };
    for (const status of ["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED", "IN_APPEAL"]) {
      const viaBind = bindingState(binding, { name: binding.name, language: binding.language, contractHash: "h", status }) !== "not_approved";
      expect(isStatusSendable(status), `divergiram em ${status}`).toBe(viaBind);
    }
  });
});
