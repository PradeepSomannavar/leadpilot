import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

import { resolveLanguageModel } from "@/lib/ai/gateway";

const TEMPLATE = "anthropic/claude-haiku-4-5";

let fetchOriginal: typeof globalThis.fetch;
let destinations: string[];


async function destinationOf(model: NonNullable<Awaited<ReturnType<typeof resolveLanguageModel>>>) {
  const { generateText } = await import("ai");
  destinations = [];
  try {
    await generateText({ model, prompt: "oi" });
  } catch {

    // what matters was already captured at fetch time.
  }
  return destinations;
}

const BASE_URLS_ENVIRONMENT = ["ANTHROPIC_BASE_URL", "OPENAI_BASE_URL", "OPENROUTER_BASE_URL"] as const;
let baseUrlsSaved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of Object.keys(envMock)) delete envMock[k];
  delete process.env.AI_GATEWAY_API_KEY;
  baseUrlsSaved = {};
  for (const k of BASE_URLS_ENVIRONMENT) {
    baseUrlsSaved[k] = process.env[k];
    delete process.env[k];
  }
  destinations = [];
  fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    destinations.push(new URL(url).host);
    return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  delete process.env.AI_GATEWAY_API_KEY;


  for (const [k, v] of Object.entries(baseUrlsSaved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("actual destination of each resolveLanguageModel path", () => {
  it("Vercel gateway → the request goes to the gateway", async () => {
    envMock.AI_GATEWAY_API_KEY = "gw-key";


    process.env.AI_GATEWAY_API_KEY = "gw-key";

    const model = resolveLanguageModel(TEMPLATE);
    expect(model).not.toBeNull();
    expect(await destinationOf(model!)).toContain("ai-gateway.vercel.sh");
  });

  it("OpenRouter → the request goes to OpenRouter, not Anthropic", async () => {
    envMock.OPENROUTER_API_KEY = "sk-or-xxx";

    envMock.ANTHROPIC_API_KEY = "sk-ant-xxx";

    const model = resolveLanguageModel(TEMPLATE);
    expect(model).not.toBeNull();
    const hosts = await destinationOf(model!);
    expect(hosts).toContain("openrouter.ai");
    expect(hosts).not.toContain("api.anthropic.com");
  });

  it("direct provider → the request goes to Anthropic", async () => {
    envMock.ANTHROPIC_API_KEY = "sk-ant-xxx";

    const model = resolveLanguageModel(TEMPLATE);
    expect(model).not.toBeNull();
    expect(await destinationOf(model!)).toContain("api.anthropic.com");
  });

  it("with gateway AND OpenRouter configured, the gateway is the one who routes", async () => {
    envMock.AI_GATEWAY_API_KEY = "gw-key";
    process.env.AI_GATEWAY_API_KEY = "gw-key";
    envMock.OPENROUTER_API_KEY = "sk-or-xxx";

    const model = resolveLanguageModel(TEMPLATE);
    expect(model).not.toBeNull();
    const hosts = await destinationOf(model!);
    expect(hosts).toContain("ai-gateway.vercel.sh");
    expect(hosts).not.toContain("openrouter.ai");
  });

  it("Custom OPENROUTER_BASE_URL is respected (own proxy/gateway)", async () => {
    envMock.OPENROUTER_API_KEY = "sk-or-xxx";
    envMock.OPENROUTER_BASE_URL = "https://meu-proxy.example.com/v1";

    const model = resolveLanguageModel(TEMPLATE);
    expect(model).not.toBeNull();
    expect(await destinationOf(model!)).toContain("meu-proxy.example.com");
  });
});
