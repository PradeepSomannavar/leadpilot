import { afterEach, describe, expect, it, vi } from "vitest";

const fetchOriginal = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  vi.unstubAllEnvs();
});


function spy() {
  const corpos: Record<string, unknown>[] = [];
  globalThis.fetch = vi.fn(async (u: unknown, init?: unknown) => {
    const b = ((init ?? {}) as { body?: string }).body;
    if (b) corpos.push(JSON.parse(b) as Record<string, unknown>);
    return { ok: true, status: 200, json: async () => ({ id: "3EB0ABC" }), text: async () => "" };
  }) as unknown as typeof fetch;
  return corpos;
}

async function customer() {
  const { WahaClient } = await import("@/lib/waha/client");
  return new WahaClient("http://waha", "chave");
}

const CITED = "false_127904277102624@lid_3EB060A3E6B358FFFF84DC";

describe("the channel via QR sends the quote", () => {
  it("`reply_to` comes out with the FULL id, as the API requests", async () => {
    const corpos = spy();
    await (await customer()).sendMessage("s1", "595@c.us", "hijale no recuerdo bro", CITED);
    expect(corpos[0]?.reply_to, "a citação não saiu — chega mensagem solta").toBe(CITED);
    expect(corpos[0]?.text).toBe("hijale no recuerdo bro");
  });

  it("without citation, the field does NOT go in the body", async () => {


    const corpos = spy();
    await (await customer()).sendMessage("s1", "595@c.us", "oi");
    expect(Object.keys(corpos[0] ?? {})).not.toContain("reply_to");
  });

  it("empty string also does not become a quote", async () => {
    const corpos = spy();
    await (await customer()).sendMessage("s1", "595@c.us", "oi", "");
    expect(Object.keys(corpos[0] ?? {})).not.toContain("reply_to");
  });
});

describe("the adapter passes on what the envelope brings", () => {
  it("`replyToExternalId` arrives in the sending body", async () => {
    const calls: unknown[][] = [];
    vi.doMock("@/lib/waha/client", async (orig) => ({
      ...(await orig<Record<string, unknown>>()),
      getWahaClient: () => ({
        sendMessage: (...a: unknown[]) => {
          calls.push(a);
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
      body: "hijale no recuerdo bro",
      replyToExternalId: CITED,
    });

    expect(calls[0]?.[3], "o adapter voltou a ignorar a citação").toBe(CITED);
    vi.doUnmock("@/lib/waha/client");
    vi.resetModules();
  });

  it.each([
    ["composto passa intacto", CITED, CITED],
    ["bare vira o id completo do nosso lado", "3EB0NOSSO", "true_595@c.us_3EB0NOSSO"],
  ])("%s", async (name, recorded, expected) => {
    const calls: unknown[][] = [];
    vi.doMock("@/lib/waha/client", async (orig) => ({
      ...(await orig<Record<string, unknown>>()),
      getWahaClient: () => ({
        sendMessage: (...a: unknown[]) => {
          calls.push(a);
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
      replyToExternalId: recorded,
    });
    expect(calls[0]?.[3]).toBe(expected);
    vi.doUnmock("@/lib/waha/client");
    vi.resetModules();
  });
});
