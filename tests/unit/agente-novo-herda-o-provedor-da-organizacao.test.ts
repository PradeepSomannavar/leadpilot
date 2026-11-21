import { describe, expect, it } from "vitest";

import { buildState, provedorInicial } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";

const t = (texto: string) => texto;

describe("provedor inicial de um agente sem versão", () => {
  it("herda settings.llm.provider da organização", () => {
    const estado = buildState({ version: null, t, provedorPadrao: "openai" });
    expect(estado.provider).toBe("openai");
  });

  it("sem provedor passado, continua nascendo anthropic", () => {
    expect(provedorInicial(undefined)).toBe("anthropic");
    expect(buildState({ version: null, t }).provider).toBe("anthropic");
  });

  it("provedor que o seletor não oferece cai no anthropic, não em branco", () => {
    expect(provedorInicial("provedor-que-nao-existe")).toBe("anthropic");
    expect(provedorInicial("")).toBe("anthropic");
  });

  it("a versão existente continua mandando no provedor", () => {
    const versao = { provider: "google" } as AgentVersionRow;
    const estado = buildState({ version: versao, t, provedorPadrao: "openai" });
    expect(estado.provider).toBe("google");
  });
});
