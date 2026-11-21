import { afterEach, describe, expect, it, vi } from "vitest";

const fetchOriginal = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  vi.unstubAllEnvs();
});

/** Captura o corpo que sai para o WAHA. */
function espiao() {
  const corpos: Record<string, unknown>[] = [];
  globalThis.fetch = vi.fn(async (_u: unknown, init?: unknown) => {
    const b = ((init ?? {}) as { body?: string }).body;
    if (b) corpos.push(JSON.parse(b) as Record<string, unknown>);
    return { ok: true, status: 200, json: async () => ({ id: "3EB0ABC" }), text: async () => "" };
  }) as unknown as typeof fetch;
  return corpos;
}

async function cliente() {
  const { WahaClient } = await import("@/lib/waha/client");
  return new WahaClient("http://waha", "chave");
}

const CITADA = "false_127904277102624@lid_3EB060A3E6B358FFFF84DC";

describe("o canal por QR manda a citação", () => {
  it("o `reply_to` sai com o id COMPLETO, como a API pede", async () => {
    const corpos = espiao();
    await (await cliente()).sendMessage("s1", "595@c.us", "hijale no recuerdo bro", CITADA);
    expect(corpos[0]?.reply_to, "a citação não saiu — chega mensagem solta").toBe(CITADA);
    expect(corpos[0]?.text).toBe("hijale no recuerdo bro");
  });

  it("sem citação, o campo NÃO vai no corpo", async () => {
    // `reply_to: null` é pedir para citar "nada". O envio comum não pode passar
    // a carregar um campo vazio só porque o outro caso existe.
    const corpos = espiao();
    await (await cliente()).sendMessage("s1", "595@c.us", "oi");
    expect(Object.keys(corpos[0] ?? {})).not.toContain("reply_to");
  });

  it("string vazia também não vira citação", async () => {
    const corpos = espiao();
    await (await cliente()).sendMessage("s1", "595@c.us", "oi", "");
    expect(Object.keys(corpos[0] ?? {})).not.toContain("reply_to");
  });
});

describe("o adapter repassa o que o envelope traz", () => {
  it("`replyToExternalId` chega ao corpo do envio", async () => {
    const chamadas: unknown[][] = [];
    vi.doMock("@/lib/waha/client", async (orig) => ({
      ...(await orig<Record<string, unknown>>()),
      getWahaClient: () => ({
        sendMessage: (...a: unknown[]) => {
          chamadas.push(a);
          return Promise.resolve({ id: "3EB0ABC" });
        },
      }),
    }));
    vi.resetModules();
    const { wahaAdapter } = await import("@/lib/channels/adapters/waha");
    await wahaAdapter.send({
      // `organizationId` entrou no envelope na sincronia de 21/08 — o adapter
      // não o usa aqui, mas o tipo o exige.
      organizationId: "org-1",
      sessionRef: "s1",
      to: "595@c.us",
      kind: "text",
      body: "hijale no recuerdo bro",
      replyToExternalId: CITADA,
    });
    // O 4º argumento de `sendMessage` é a citação — o elo que faltava.
    expect(chamadas[0]?.[3], "o adapter voltou a ignorar a citação").toBe(CITADA);
    vi.doUnmock("@/lib/waha/client");
    vi.resetModules();
  });

  it.each([
    ["composto passa intacto", CITADA, CITADA],
    ["bare vira o id completo do nosso lado", "3EB0NOSSO", "true_595@c.us_3EB0NOSSO"],
  ])("%s", async (_nome, gravado, esperado) => {
    const chamadas: unknown[][] = [];
    vi.doMock("@/lib/waha/client", async (orig) => ({
      ...(await orig<Record<string, unknown>>()),
      getWahaClient: () => ({
        sendMessage: (...a: unknown[]) => {
          chamadas.push(a);
          return Promise.resolve({ id: "3EB0ABC" });
        },
      }),
    }));
    vi.resetModules();
    const { wahaAdapter } = await import("@/lib/channels/adapters/waha");
    await wahaAdapter.send({
      organizationId: "org-1",
      sessionRef: "s1",
      to: "595@c.us",
      kind: "text",
      body: "respondendo em cima",
      replyToExternalId: gravado,
    });
    expect(chamadas[0]?.[3]).toBe(esperado);
    vi.doUnmock("@/lib/waha/client");
    vi.resetModules();
  });
});
