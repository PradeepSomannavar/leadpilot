import { describe, expect, it, vi } from "vitest";

import { agenteAceitaComandoDeCelular, lerComandoDeControle } from "./comando-de-canal";

describe("lerComandoDeControle — recognizes #on/#off only as the ENTIRE message", () => {
  it.each([
    ["#on", "on"],
    ["#off", "off"],
    ["  #on  ", "on"],
    ["  #off  ", "off"],
    ["#ON", "on"],
    ["#OFF", "off"],
    ["#On", "on"],
    ["#oFf", "off"],
  ])("%j → %s", (input, expected) => {
    expect(lerComandoDeControle(input)).toBe(expected);
  });

  it.each([
    ["oi", "mensagem comum"],
    ["vou dar um #off agora", "comando no MEIO da frase"],
    ["#on das 10h", "comando com texto ao redor"],
    ["##on", "prefixo dobrado"],
    ["/on", "barra — NÃO aceita (só #)"],
    ["/off", "barra — NÃO aceita (só #)"],
    ["on", "sem prefixo"],
    ["off", "sem prefixo"],
    ["#ligar", "sinônimo não aceito"],
    ["#desligar", "sinônimo não aceito"],
    ["", "vazio"],
    ["   ", "só espaços"],
  ])("%j → null (%s)", (inputLocal) => {
    expect(lerComandoDeControle(inputLocal)).toBeNull();
  });

  it("null/undefined → null without throwing", () => {
    expect(lerComandoDeControle(null)).toBeNull();
    expect(lerComandoDeControle(undefined)).toBeNull();
  });
});

function admin(over: {
  config?: unknown;
  conversa?: unknown;
  error?: unknown;
  agentes?: unknown[];
} = {}) {
  const agents = over.agentes ?? [
    { id: "ag-1", config: over.config ?? {}, kind: "mcp_agent", is_active: true, paused_at: null, published_version_id: "v1", archived_at: null },
  ];
  const table = (name: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "order", "limit"]) chain[m] = () => chain;
    chain.maybeSingle = () =>
      Promise.resolve({
        data: over.conversa === undefined ? { channel_session_id: null, active_ai_agent_id: null } : over.conversa,
        error: over.error ?? null,
      });
    chain.then = (r: (v: unknown) => unknown) =>
      Promise.resolve({ data: name === "ai_agents" ? agents : [], error: null }).then(r);
    return chain;
  };
  return { from: vi.fn(table) } as never;
}

describe("agenteAceitaComandoDeCelular — UI enable/disable", () => {
  const ORG = "11111111-1111-4111-8111-111111111111";
  const CONV = "22222222-2222-4222-8222-222222222222";

  it("explicit true → accepts", async () => {
    await expect(
      agenteAceitaComandoDeCelular(admin({ config: { aceita_comandos_celular: true } }), ORG, CONV),
    ).resolves.toBe(true);
  });

  it("false → rejects", async () => {
    await expect(
      agenteAceitaComandoDeCelular(admin({ config: { aceita_comandos_celular: false } }), ORG, CONV),
    ).resolves.toBe(false);
  });

  it("missing key → rejects, closed default", async () => {
    await expect(agenteAceitaComandoDeCelular(admin({ config: {} }), ORG, CONV)).resolves.toBe(false);
  });

  it("no conversation → rejects", async () => {
    await expect(
      agenteAceitaComandoDeCelular(admin({ config: { aceita_comandos_celular: true }, conversa: null }), ORG, CONV),
    ).resolves.toBe(false);
  });

  it("two agents unrelated to conversation → no decision, rejects", async () => {
    const enabled = { kind: "mcp_agent", is_active: true, paused_at: null, archived_at: null, config: { aceita_comandos_celular: true } };
    await expect(
      agenteAceitaComandoDeCelular(
        admin({ agentes: [{ id: "a", published_version_id: "va", ...enabled }, { id: "b", published_version_id: "vb", ...enabled }] }),
        ORG,
        CONV,
      ),
    ).resolves.toBe(false);
  });

  it("read error → rejects, fail-closed", async () => {
    await expect(
      agenteAceitaComandoDeCelular(
        admin({ config: { aceita_comandos_celular: true }, error: { message: "boom" } }),
        ORG,
        CONV,
      ),
    ).resolves.toBe(false);
  });
});
