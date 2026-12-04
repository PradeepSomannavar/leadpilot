import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  AGENT_TOOL_DEFS,
  aplicaAChaveDeAssuntoJuridico,
  descricaoDaFerramentaDePassagem,
} from "@/lib/agent-engine/agent/inbound-turn";
import { detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";

const source = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");


function toolsLocal(description: string): Record<string, unknown> {
  return {
    get_lead_context: { description: "outra ferramenta", execute: () => "contexto" },
    request_human_handoff: { description, execute: () => "passou" },
  };
}

const DESCRIPTION_ENABLED = AGENT_TOOL_DEFS.request_human_handoff.description as string;

describe("case 1 — key on: the description remains the same as today", () => {
  it("byte by byte with the text that already existed (contains 'sensitive legal/financial issue')", () => {
    const tools = toolsLocal(DESCRIPTION_ENABLED);
    aplicaAChaveDeAssuntoJuridico(tools, true);
    expect(tools.request_human_handoff).toMatchObject({ description: DESCRIPTION_ENABLED });
    expect(DESCRIPTION_ENABLED).toContain("(serious complaint, sensitive legal/financial issue)");
  });

  it("the static description of the module is that of the function of the connected side (one source only)", () => {
    expect(descricaoDaFerramentaDePassagem(true)).toBe(DESCRIPTION_ENABLED);
  });

  it("Missing key on old fixture counts as on — safe side", () => {
    const tools = toolsLocal(DESCRIPTION_ENABLED);
    aplicaAChaveDeAssuntoJuridico(tools, undefined);
    expect(tools.request_human_handoff).toMatchObject({ description: DESCRIPTION_ENABLED });
  });
});

describe("case 2 — key off: without 'legal' and with the new phrase", () => {
  it("removes the ticket for 'legal issue' and says that legal issue is normal work", () => {
    const tools = toolsLocal(DESCRIPTION_ENABLED);
    aplicaAChaveDeAssuntoJuridico(tools, false);
    const after = (tools.request_human_handoff as { description: string }).description;

    expect(after, "a descrição desligada ainda manda passar por questão jurídica").not.toContain(
      "jurídica",
    );
    expect(after).toContain(
      "(serious complaint, sensitive financial issue; a legal matter is this service's normal work and isn't, on its own, a reason to hand over the conversation)",
    );


    expect(after).toContain("(serious complaint, sensitive financial issue; a legal matter is this service's normal work and isn't, on its own, a reason to hand over the conversation)");
    expect(after).toContain("sensitive financial issue");
    expect(after).toContain("limit of what you can solve");
  });

  it("change ONLY the description: execute and the other tools remain intact", () => {
    const tools = toolsLocal(DESCRIPTION_ENABLED);
    aplicaAChaveDeAssuntoJuridico(tools, false);
    expect(Object.keys(tools).sort()).toEqual(["get_lead_context", "request_human_handoff"]);
    expect(tools.get_lead_context).toEqual({
      description: "outra ferramenta",
      execute: expect.any(Function),
    });
    expect((tools.request_human_handoff as { execute: () => string }).execute()).toBe("passou");
  });
});

describe("case 3 — handoff_tool_enabled off: tool is still missing", () => {
  it("Without the tool in the set, the new key creates nothing", () => {
    const withoutTool: Record<string, unknown> = {
      get_lead_context: { description: "outra ferramenta", execute: () => "contexto" },
    };
    aplicaAChaveDeAssuntoJuridico(withoutTool, false);
    expect(withoutTool.request_human_handoff).toBeUndefined();
    expect(Object.keys(withoutTool)).toEqual(["get_lead_context"]);
  });

  it("in the turn, the removal of the sister happens BEFORE the exchange (order in the source)", () => {
    const shift = source("lib/agent-engine/agent/inbound-turn.ts");
    const remove = shift.indexOf("delete rawTools.request_human_handoff;");
    const switchValue = shift.indexOf("aplicaAChaveDeAssuntoJuridico(rawTools,");
    expect(remove, "o ponto que remove a ferramenta sumiu do turno").toBeGreaterThan(-1);
    expect(switchValue, "a chamada da chave nova sumiu do turno").toBeGreaterThan(-1);
    expect(remove).toBeLessThan(switchValue);

    expect(shift).toMatch(/!agentConfig\.handoffToolEnabled[\s\S]{0,120}delete rawTools\.request_human_handoff/);
  });
});

describe("case 4 — key off and explicit request: the conversation still goes to one person", () => {
  it("'I want to talk to someone' continues to be detected (condition 4)", () => {
    expect(detectHumanHandoffRequest("Quero falar com uma pessoa, por favor")).toBe(true);
    expect(detectHumanHandoffRequest("me passa para um atendente")).toBe(true);
  });

  it("the detector and passwords do not read the new key", () => {
    const handoff = source("lib/agent-engine/agent/human-handoff.ts");
    expect(handoff).not.toMatch(/handoff_legal|handoffLegal/);
    expect(handoff, "as palavras de passagem mudaram de preço").toContain("HUMAN_HANDOFF_PATTERNS");



    const shift = source("lib/agent-engine/agent/inbound-turn.ts");
    const body = /export function aplicaAChaveDeAssuntoJuridico\([\s\S]*?\n\}/.exec(shift)?.[0];
    expect(body, "não achei o corpo da troca no turno").toBeTruthy();
    expect(body).not.toContain("handoff_keywords");
    expect(body).not.toContain("detectHumanHandoffRequest");
  });
});

describe("column reading arrives from the bench to the shift", () => {
  it("agent-config.ts: SELECT, Row and mapping bring handoff_legal_enabled", () => {
    const config = source("lib/agent-engine/agent/agent-config.ts");
    expect(config, "o SELECT não lê a coluna — a chave nunca chega ao turno").toContain(
      "v.handoff_legal_enabled",
    );
    expect(config).toMatch(/handoff_legal_enabled:\s*boolean;/);
    expect(config).toContain("handoffLegalEnabled: r.handoff_legal_enabled");

    expect(config).toContain("v.handoff_tool_enabled,\n            v.handoff_legal_enabled,");
  });
});
