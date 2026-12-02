import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { criarEfeitoDasEscrituras } from "@/lib/ai/runtime/efeito-das-escritas";

describe("the effect collector", () => {
  it("starts at `nao_tentada` and only `produziu_efeito` responds to `true`", () => {
    const effects = criarEfeitoDasEscrituras();
    expect(effects.desfechoDe("crm_create_lead")).toBe("nao_tentada");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(false);

    effects.registrar("crm_create_lead", "falhou");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(false);

    effects.registrar("crm_create_lead", "incerto");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(false);

    effects.registrar("crm_create_lead", "produziu_efeito");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(true);
  });

  it("is MONOTONIC: a failure after the effect does not erase the existing record", () => {
    const effects = criarEfeitoDasEscrituras();
    effects.registrar("crm_create_lead", "produziu_efeito");
    effects.registrar("crm_create_lead", "falhou");
    effects.registrar("crm_create_lead", "incerto");
    expect(effects.produziuEfeito("crm_create_lead")).toBe(true);
    expect(effects.desfechoDe("crm_create_lead")).toBe("produziu_efeito");
  });

  it("it is a TOOL: the effect of one does not account for the other", () => {
    const effects = criarEfeitoDasEscrituras();
    effects.registrar("crm_create_lead", "produziu_efeito");
    expect(effects.produziuEfeito("crm_update_lead")).toBe(false);
    expect(effects.desfechoDe("crm_update_lead")).toBe("nao_tentada");
  });

  it("instances are independent — one turn never reads the effect of another", () => {
    const a = criarEfeitoDasEscrituras();
    const b = criarEfeitoDasEscrituras();
    a.registrar("crm_create_lead", "produziu_efeito");
    expect(b.produziuEfeito("crm_create_lead")).toBe(false);
  });
});

describe("the wiring of the predicate (who answers × who asks)", () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

  it("PONTE notes the outcome in the only function that already decides the `success` of the audit", () => {
    const source = read("lib/ai/runtime/tools.ts");

    expect(source).toContain("const anotarEfeito = (desfecho: DesfechoDaEscrita): void =>");
    expect(source).toContain("input.efeitos?.registrar(def.name, desfecho)");

    expect(source).toContain('anotarEfeito("falhou")');

    expect(source).toMatch(
      /anotarEfeito\(\s*err instanceof EscritaDoNegocioSemDesfechoError \? "incerto" : "falhou"\)/,
    );
    expect(source).toContain('anotarEfeito(motivoDoVazio === null ? "produziu_efeito" : "falhou")');

    expect(source).toMatch(/if \(def\.category === "read"\) return;\s*\n\s*input\.efeitos/);
  });

  it("a ponte do engine REPASSA o coletor ao runtime nativo", () => {
    const source = read("lib/agent-engine/edge/crm/mcp-tools.ts");
    expect(source).toMatch(/efeitos\?: EfeitoDasEscrituras/);
    expect(source).toMatch(/\.\.\.\(options\?\.efeitos \? \{ efeitos: options\.efeitos \} : \{\}\)/);
  });

  it("the shift creates ONE instance, delivers it to the bridge and SAME to the gate", () => {
    const source = read("lib/agent-engine/agent/inbound-turn.ts");
    expect(source).toMatch(/const efeitosDoTurno = criarEfeitoDasEscrituras\(\)/);

    expect(source.match(/criarEfeitoDasEscrituras\(\)/g) ?? []).toHaveLength(1);


    expect(source).toMatch(
      /preview\s*\?\s*\{ readOnly: true, efeitos: efeitosDoTurno, nativasDoTurno \}\s*:\s*\{ readOnly: false, efeitos: efeitosDoTurno, nativasDoTurno \}/,
    );

    expect(source).toMatch(/registro: registroDoTurno\(\),/);

    expect(source).toMatch(/registro: registroDoTurno\(\),\s*\n\s*\}\s*\n\s*: null;/);

    expect(source).not.toContain("efeitosDoTurno.registrar");
  });

  it("gate reads the predicate, not 'the tool was called'", () => {
    const source = read("lib/agent-engine/guardrails/before-send.ts");
    expect(source).toMatch(/registro\.ferramentas\.some\(\(f\) => registro\.efeitos\.produziuEfeito\(f\)\)/);
    const gate = source.slice(source.indexOf("export const registroSemEfeitoGate"));
    const body = gate.slice(0, gate.indexOf("export const disclosureGate"));
    expect(body).not.toContain("toolCalledThisTurn");
  });

  it("the register script family is a list, exported", () => {
    const source = read("lib/agent-engine/guardrails/registro-sem-efeito.ts");
    expect(source).toMatch(/export const ESCRITAS_QUE_REGISTRAM_O_INTERESSE: readonly string\[\] = \["crm_create_lead"\]/);
  });
});
