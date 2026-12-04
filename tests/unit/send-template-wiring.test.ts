import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { CHANNEL_PROVIDER_META, CHANNEL_PROVIDER_WAHA, capabilitiesOf } from "@/lib/channels/capabilities";

const SOURCE = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);


function bodyExecute(): string {
  const i = SOURCE.indexOf("send_template: tool({");
  expect(i, "âncora `send_template: tool({` sumiu do turno").toBeGreaterThan(-1);
  const j = SOURCE.indexOf("search_knowledge: tool({", i);
  expect(j, "âncora de fim (a tool seguinte) sumiu").toBeGreaterThan(i);
  return SOURCE.slice(i, j);
}

describe("send_template — the tool only exists where the channel requires it", () => {
  it("the decision comes from capabilitiesOf, not a provider literal", () => {
    const gate = SOURCE.slice(SOURCE.indexOf("delete rawTools.send_template") - 400);
    expect(gate).toMatch(/capabilitiesOf\([^)]*\)\.requiresTemplates/);
    expect(gate.slice(0, 400)).not.toMatch(/===\s*['"]meta_cloud['"]/);
  });

  it("the matrix supports the decision: WAHA does not require a template, Cloud API does", () => {


    expect(capabilitiesOf(CHANNEL_PROVIDER_WAHA).requiresTemplates).toBe(false);
    expect(capabilitiesOf(CHANNEL_PROVIDER_META).requiresTemplates).toBe(true);
  });

  it("the removal actually happens — the tool disappears from the object, not just from the prompt", () => {


    expect(SOURCE).toMatch(/delete rawTools\.send_template;/);
  });
});

describe("send_template — execute cannot become an escape route from guardrails", () => {
  it("the RENDERED body passes through the before_send chain", () => {
    const body = bodyExecute();
    expect(body).toMatch(/renderTemplateBody\(/);
    expect(body).toMatch(/runBeforeSend\(/);
    expect(body).toMatch(/body:\s*rendered/);
  });

  it("declares isTemplate: true — otherwise the window gate itself vetoes the template", () => {
    expect(bodyExecute()).toMatch(/isTemplate:\s*true/);
  });

  it("the chain veto returns error to the model instead of sending it anyway", () => {
    const body = bodyExecute();
    expect(body).toMatch(/chain\.status === 'vetoed'/);


    expect(body.indexOf("chain.status === 'vetoed'")).toBeLessThan(body.indexOf("outcomes.push"));
  });

  it("submission loads the template as a template, not as text", () => {
    const body = bodyExecute();
    expect(body).toMatch(/template:\s*\{\s*name:\s*template_name,\s*language,\s*values\s*\}/);
  });

  it("'exists' is not 'may fire': non-APPROVED status is declined BEFORE Goal", () => {
    const body = bodyExecute();
    expect(body).toMatch(/isStatusSendable\(/);
    expect(body).toMatch(/template_nao_aprovado/);


    expect(body).toMatch(/connectionDefinition<[\s\S]*?\['components', 'parameter_format', 'status'\]/);


    expect(body).toMatch(/channelSessionId: input\.channelSessionId/);
  });

  it("the two refusals are DIFFERENT codes — they call for different human actions", () => {


    const body = bodyExecute();
    expect(body).toMatch(/template_desconhecido/);
    expect(body).toMatch(/template_nao_aprovado/);
    expect(body.indexOf("template_desconhecido")).not.toBe(body.indexOf("template_nao_aprovado"));
  });

  it("Non-existent template becomes an instructional error, not an exception", () => {


    const body = bodyExecute();
    expect(body).toMatch(/template_desconhecido/);
    expect(body).toMatch(/End the turn; a human needs to set it up\./);
  });
});

describe("send_template — the definition that the template reads", () => {
  const schema = AGENT_TOOL_DEFS.send_template.inputSchema;

  it("accept the well-formed call", () => {
    const r = schema.safeParse({
      template_name: "pedido_confirmado",
      language: "pt_BR",
      values: { "1": "Ana", "2": "1234" },
    });
    expect(r.success).toBe(true);
  });

  it("refuses empty language — 'pt' and 'pt_BR' are DIFFERENT templates in Meta", () => {
    expect(schema.safeParse({ template_name: "x", language: "", values: {} }).success).toBe(false);
  });

  it("refuse empty name", () => {
    expect(schema.safeParse({ template_name: "", language: "pt_BR", values: {} }).success).toBe(false);
  });

  it("the description says WHEN to use — tool without trigger the model uses it at the wrong time", () => {
    const d = AGENT_TOOL_DEFS.send_template.description;
    expect(d).toMatch(/send_message/);
    expect(d).toMatch(/Use it ONLY when send_message was refused because the 24-hour window with the contact closed — the error message says when that's the case\./);
  });
});

describe("the triggerability rule has ONE owner", () => {
  it("isStatusSendable agrees with bindingState — rule has not forked", async () => {
    const { bindingState, isStatusSendable } = await import("@/lib/channels/meta/template-binding");
    const binding = { name: "t", language: "pt_BR", contractHash: "h", values: {} };
    for (const status of ["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED", "IN_APPEAL"]) {
      const viaBind = bindingState(binding, { name: binding.name, language: binding.language, contractHash: "h", status }) !== "not_approved";
      expect(isStatusSendable(status), `divergiram em ${status}`).toBe(viaBind);
    }
  });
});
