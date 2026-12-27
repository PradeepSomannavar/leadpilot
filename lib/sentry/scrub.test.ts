import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { isSensitiveHeader, scrubMessage, scrubUrl, sentryScrubHooks } from "./scrub";

const TOKEN = "wht_9f3a1c8b2e4d6a0f";

describe("scrubUrl", () => {
  it("Redacts tokens in credential-bearing routes, including new channels", () => {
    for (const path of [
      `/api/v1/webhooks/in/${TOKEN}`,
      `/api/v1/webhooks/canal-qualquer/${TOKEN}`,
      `/team/accept-invite/${TOKEN}`,
    ]) {
      const out = scrubUrl(`https://crm.exemplo.com${path}`);
      expect(out).not.toContain(TOKEN);
      expect(out).toContain("[TOKEN]");
    }
  });

  it("Does NOT redact UUID [id] segments needed for debugging", () => {
    const uuid = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
    const out = scrubUrl(`https://crm.exemplo.com/api/v1/ai/agents/${uuid}/runs`);
    expect(out).toContain(uuid);
  });

  it("Removes query VALUES while preserving KEYS", () => {
    const out = scrubUrl("https://crm.exemplo.com/api/v1/leads?cursor=abc123&limit=50");
    expect(out).toContain("cursor=[REDACTED]");
    expect(out).toContain("limit=[REDACTED]");
    expect(out).not.toContain("abc123");
  });

  it("Redacts RAW query without leading question mark as received in request.query_string", () => {
    expect(scrubUrl("sig=ASSINATURA123&t=9")).toBe("sig=[REDACTED]&t=[REDACTED]");
  });

  it("Preserves nonquery text", () => {
    expect(scrubUrl("GET https://crm.exemplo.com/api/v1/leads")).toBe(
      "GET https://crm.exemplo.com/api/v1/leads",
    );
  });

  it("Finds tokens even with attached queries", () => {
    const out = scrubUrl(`https://crm.exemplo.com/api/v1/webhooks/in/${TOKEN}?sig=deadbeef`);
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain("deadbeef");
  });
});

describe("scrubMessage", () => {
  it("Replaces CPF, phone and email", () => {
    const out = scrubMessage("falha para 123.456.789-01, +55 11 98765-4321, joao@exemplo.com");
    expect(out).toContain("[CPF]");
    expect(out).toContain("[PHONE]");
    expect(out).toContain("[EMAIL]");
    expect(out).not.toContain("123.456.789-01");
    expect(out).not.toContain("joao@exemplo.com");
  });

  it("International +country-code phones are fully removed, never partial CPF remnants (#2345)", () => {
    expect(scrubMessage("zap +351912345678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +351 912 345 678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +34 612 345 678 ok")).toBe("zap [PHONE] ok");
  });

  it("International pass leaves no digits; +55 uses Brazilian rules and foreign phones are fully removed", () => {
    expect(scrubMessage("zap +55 11 987654321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +55 11 34567890 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +49 30 12345678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +91 98765 43210 ok")).toBe("zap [PHONE] ok");
  });

  it("Nine digits in three NIF/mobile blocks are removed (#2345)", () => {
    expect(scrubMessage("nif 123 456 789 ok")).toBe("nif [PHONE] ok");
    expect(scrubMessage("doc 123.456.789 ok")).toBe("doc [PHONE] ok");
  });

  it("Removes phones in Brazilian written formats", () => {
    for (const tel of [
      "(11) 98765-4321",
      "(11)98765-4321",
      "(11) 3456-7890",
      "11 98765-4321",
      "11 98765 4321",
      "11987654321",
      "5511987654321",
      "+55 11 98765-4321",
      "+55 (11) 98765-4321",
      "98765-4321",
      "98765 4321",
      "3456-7890",
      "11-98765-4321",
      "11.98765.4321",
      "(11)-98765-4321",
      "98765.4321",
      "(11) 9 8765-4321",
      "+55 (11) 9 8765-4321",
    ]) {
      const out = scrubMessage(`meu zap ${tel}, obrigado`);
      expect(out, tel).not.toMatch(/\d{3}/);
      expect(out, tel).toMatch(/^meu zap .*\[(PHONE|CPF)\], obrigado$/);
    }
  });

  it("Removes CPF with any block separators", () => {
    for (const cpf of [
      "123.456.789-09",
      "123 456 789 09",
      "123.456.789.09",
      "123-456-789-09",
      "123.456.789 09",
      "12345678909",
    ]) {
      const out = scrubMessage(`meu cpf ${cpf}, obrigado`);
      expect(out, cpf).not.toMatch(/\d{3}/);
      expect(out, cpf).toMatch(/^meu cpf \[(PHONE|CPF)\], obrigado$/);
    }
  });

  it("Removes both phones from the same sentence", () => {
    expect(scrubMessage("98765-4321 ou (21) 3456-7890")).toBe("[PHONE] ou [PHONE]");
  });

  it("Removes numbers attached to text", () => {
    expect(scrubMessage("zap11987654321 ok")).toMatch(/^zap\[(PHONE|CPF)\] ok$/);
  });

  it("Removes CPF and phones attached to labels, including with hyphens", () => {
    for (const [text, label] of [
      ["cpf12345678909", "cpf"],
      ["CPF123.456.789-09", "CPF"],
      ["doc12345678909", "doc"],
      ["fone11987654321", "fone"],
      ["telefone11987654321", "telefone"],
      ["tel-11987654321", "tel-"],
      ["lead-123.456.789-09", "lead-"],
    ] as const) {
      const out = scrubMessage(text);
      expect(out, text).not.toMatch(/\d{3}/);
      expect(out, text).toMatch(new RegExp(`^${label}\\[(PHONE|CPF)\\]$`));
    }
    expect(scrubMessage("12345678909-joao")).toMatch(/^\[(PHONE|CPF)\]-joao$/);
  });

  it("Removes CPF while preserving UUID in the same sentence", () => {
    const uuid = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
    const out = scrubMessage(`cpf12345678909 no agente ${uuid}`);
    expect(out).toMatch(/^cpf\[(PHONE|CPF)\] no agente /);
    expect(out).toContain(uuid);
  });

  it("Does not consume UUID fragments across thousands of examples", () => {
    const changedItems: string[] = [];
    for (let i = 0; i < 5000; i++) {
      const h = createHash("sha256").update(`uuid-${i}`).digest("hex");
      const variant = "89ab"[parseInt(h[16]!, 16) % 4];
      const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
      const textLocal = `agente ${uuid} falhou`;
      if (scrubMessage(textLocal) !== textLocal) changedItems.push(`${i}: ${uuid} -> ${scrubMessage(textLocal)}`);
    }
    expect(changedItems.slice(0, 5)).toEqual([]);
  });

  it("Does not consume time or date fragments", () => {
    expect(scrubMessage("em 2026-09-23T18:46:39Z")).toBe("em 2026-09-23T18:46:39Z");
  });
});

describe("sentryScrubHooks", () => {
  const urlWithToken = `https://crm.exemplo.com/api/v1/webhooks/in/${TOKEN}?sig=deadbeef`;

  it("Cleans sensitive headers by default, including future integrations", () => {
    const event = sentryScrubHooks.beforeSend({
      request: {
        url: urlWithToken,
        headers: {
          authorization: "Bearer segredo",
          "x-canal-novo-api-key": "chave-de-integracao-futura",
          "x-algum-token": "outro-segredo",
          "content-type": "application/json",
        },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    expect(event.request?.headers).not.toHaveProperty("authorization");
    expect(event.request?.headers).not.toHaveProperty("x-canal-novo-api-key");
    expect(event.request?.headers).not.toHaveProperty("x-algum-token");
    expect(event.request?.headers).toHaveProperty("content-type");
    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it("beforeSend cleans transaction name and error-event trace attributes", () => {
    const event = sentryScrubHooks.beforeSend({
      transaction: `GET /api/v1/webhooks/in/${TOKEN}`,
      request: { url: urlWithToken },
      contexts: {
        trace: {
          data: {
            "url.full": urlWithToken,
            "http.url": urlWithToken,
            "url.path": `/api/v1/webhooks/in/${TOKEN}`,
            "http.target": `/api/v1/webhooks/in/${TOKEN}?sig=deadbeef`,
          },
        },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    expect(JSON.stringify(event)).not.toContain(TOKEN);
    expect(JSON.stringify(event)).not.toContain("deadbeef");
  });

  it("beforeSendSpan cleans name and attributes in Sentry 11 span format", () => {
    const span = sentryScrubHooks.beforeSendSpan({
      name: `GET ${urlWithToken}`,
      is_segment: true,
      attributes: {
        "url.full": urlWithToken,
        "http.request.header.x-canal-novo-api-key": ["chave-de-integracao-futura"],
        "http.request.header.user-agent": ["Mozilla/5.0"],
      },
    });
    expect(JSON.stringify(span)).not.toContain(TOKEN);
    expect(JSON.stringify(span)).not.toContain("chave-de-integracao-futura");
    // Header que não é credencial fica: serve para depurar.
    expect(span.attributes).toHaveProperty("http.request.header.user-agent");
  });

  it("beforeSend removes event body, cookies and user", () => {
    const event = sentryScrubHooks.beforeSend({
      request: { url: "https://crm.exemplo.com/x", data: { cpf: "123" }, cookies: { a: "b" } },
      user: { ip_address: "203.0.113.9" },
    });
    expect(event.request).not.toHaveProperty("data");
    expect(event.request).not.toHaveProperty("cookies");
    expect(event).not.toHaveProperty("user");
  });

  it("beforeBreadcrumb cleans URLs as previously promised without a mechanism", () => {
    const crumb = sentryScrubHooks.beforeBreadcrumb({
      message: `fetch ${urlWithToken}`,
      data: { url: urlWithToken },
    });
    expect(JSON.stringify(crumb)).not.toContain(TOKEN);
  });
});

describe("scrubMessage — billing provider keys (billing spec §6)", () => {
  const VECTORS = [
    ["sk", "live", "Fak3Ch4v3Stripe"].join("_"),
    ["rk", "test", "Fak3Restrita99"].join("_"),
    ["pk", "test", "Fak3Publica00"].join("_"),
    ["whsec", "Fak3SegredoDoWebhook"].join("_"),
    "$" + ["aact", "prod", "000MzkwODA2MWY2+OGM3/MWRlMDU2NWM3MzJlNzZmNGZhZGY6OjAwMDAw=="].join("_"),
    "$" + ["aact", "hmlg", "000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6OjAwMDAw"].join("_"),
  ];

  it.each(VECTORS)("Removes entire %s", (key) => {
    expect(scrubMessage(`o provedor recusou a chamada com ${key} às 10h`)).toBe(
      "o provedor recusou a chamada com [CHAVE] às 10h",
    );
  });

  it("⭐ Keys containing digits are removed whole rather than becoming partial phones", () => {
    const keyLocal = ["sk", "test", "11987654321abcdef"].join("_");
    expect(scrubMessage(`chave ${keyLocal}`)).toBe("chave [CHAVE]");
  });

  it("Control: a prefix alone is not a key", () => {
    expect(scrubMessage("use uma chave sk_live_ ou rk_live_")).toBe("use uma chave sk_live_ ou rk_live_");
  });
});

describe("Asaas notice token (billing spec §2.4)", () => {
  it("asaas-access-token is sensitive and never leaves through Sentry", () => {
    expect(isSensitiveHeader("asaas-access-token")).toBe(true);
    const event = sentryScrubHooks.beforeSend({
      request: { headers: { "asaas-access-token": "valor-que-nao-pode-sair-0123", "content-type": "application/json" } },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    expect(event.request?.headers).not.toHaveProperty("asaas-access-token");
    expect(event.request?.headers).toHaveProperty("content-type");
  });
});
