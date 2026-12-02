import { describe, expect, it, vi } from "vitest";

import { configAssinatura, linhaDeAssinatura, nomeDaAssinaturaDaIA } from "@/lib/messaging/assinatura";
import { nomeDoAgenteDeIA } from "@/lib/messaging/nome-do-agente-de-ia";

const ORG = "00000000-0000-4000-8000-000000000001";
const LEAD = "00000000-0000-4000-8000-000000000002";

describe("#3310 · signature — the speaker signs, not the person the organization configured", () => {
  const config = configAssinatura({
    assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Assistente Virtual", por_agente: true },
  });

  it("the name of the AGENT who sent it gets the organization's `nome_ia`", () => {
    expect(nomeDaAssinaturaDaIA(config, "Bia da Locação")).toBe("Bia da Locação");
    expect(linhaDeAssinatura(config, "ai", null, "Bia da Locação")).toBe("*Bia da Locação*\n");
  });

  it("without an agent (or without a name), the reservation is the usual `nome_ia`", () => {
    expect(nomeDaAssinaturaDaIA(config, null)).toBe("Assistente Virtual");
    expect(nomeDaAssinaturaDaIA(config, "   ")).toBe("Assistente Virtual");
    expect(linhaDeAssinatura(config, "ai", null, null)).toBe("*Assistente Virtual*\n");
    expect(linhaDeAssinatura(config, "ai", null)).toBe("*Assistente Virtual*\n");
  });

  it("name of agent that disassembles the line (`*`, line break) falls into the reserve", () => {
    expect(nomeDaAssinaturaDaIA(config, "Bia *Locação*")).toBe("Assistente Virtual");
    expect(nomeDaAssinaturaDaIA(config, "Bia\nLocação")).toBe("Assistente Virtual");
  });

  it("an id that does not belong to an agent and does not reach the bank (system warning signs with `nome_ia`)", async () => {
    const supabase = { from: vi.fn(() => ({ select: vi.fn(() => ({ eq: vi.fn() })) })) };
    await expect(
      nomeDoAgenteDeIA(supabase as never, ORG, "handoff-orchestrator"),
    ).resolves.toBeNull();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("the agent name is read from the right organization, and a failure does not drop the submission", async () => {
    const chain = (result: { data: unknown; error: unknown }) => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => result }) }) }),
    });
    const ok = { from: vi.fn(() => chain({ data: { name: "Bia da Locação" }, error: null })) };
    await expect(nomeDoAgenteDeIA(ok as never, ORG, LEAD)).resolves.toBe("Bia da Locação");

    const failure = { from: vi.fn(() => chain({ data: null, error: { message: "boom" } })) };
    await expect(nomeDoAgenteDeIA(failure as never, ORG, LEAD)).resolves.toBeNull();
  });
});

describe("#3310 · the `por_agente` switch (doc 191, option B)", () => {
  const base = { humanos: true, ia: true, nome_ia: "Assistente Virtual" };

  it("switch OFF (absent or false): AI signs with `nome_ia`, even with agent", () => {
    for (const config of [
      configAssinatura({ assinatura_mensagens: base }),
      configAssinatura({ assinatura_mensagens: { ...base, por_agente: false } }),
    ]) {
      expect(config.porAgente).toBe(false);
      expect(linhaDeAssinatura(config, "ai", null, "Bia da Locação")).toBe("*Assistente Virtual*\n");
    }
  });

  it("switch ON: AI signs with the name of the agent who sent", () => {
    const config = configAssinatura({ assinatura_mensagens: { ...base, por_agente: true } });
    expect(config.porAgente).toBe(true);
    expect(linhaDeAssinatura(config, "ai", null, "Bia da Locação")).toBe("*Bia da Locação*\n");
  });

  it("only the boolean `true` turns on (the house ruler)", () => {
    for (const lixo of ["true", 1, "sim", null]) {
      expect(configAssinatura({ assinatura_mensagens: { ...base, por_agente: lixo } }).porAgente).toBe(false);
    }
  });

  it("AI signature off does not sign, with or without the switch", () => {
    const config = configAssinatura({ assinatura_mensagens: { ...base, ia: false, por_agente: true } });
    expect(linhaDeAssinatura(config, "ai", null, "Bia da Locação")).toBeNull();
  });
});
