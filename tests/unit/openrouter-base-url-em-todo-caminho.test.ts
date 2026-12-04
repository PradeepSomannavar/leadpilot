import type { LanguageModel } from "ai";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));



vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const row =
        table === "ai_purpose_bindings"
          ? { provider: "openrouter", credential_id: "cred-1", model_id: "qwen3.8-flash", base_url: null }
          : { api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" };
      const chain = {
        select: () => chain,
        eq: () => chain,
        not: () => chain,
        maybeSingle: async () => ({ data: row }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  decryptKey: () => "chave-decifrada-da-organizacao",
  byteaToBuffer: (v: unknown) => v,
}));

const PROXY = "https://meu-proxy.example.com/v1";

let fetchOriginal: typeof globalThis.fetch;
let destinations: string[];
let paths: string[];

async function destinationOf(model: LanguageModel) {
  const { generateText } = await import("ai");
  try {
    await generateText({ model, prompt: "oi" });
  } catch {
    // The stub does not mimic the provider format; the host was already captured.
  }
  return destinations;
}

beforeAll(async () => {
  await import("@/lib/ai/runtime/agent");
}, 120_000);

beforeEach(() => {
  destinations = [];
  paths = [];
  fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    destinations.push(new URL(url).host);
    paths.push(new URL(url).pathname);
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("OPENROUTER_BASE_URL on all path", () => {
  it("published agent (app) goes to variable gateway", async () => {
    vi.stubEnv("OPENROUTER_BASE_URL", PROXY);
    vi.resetModules();
    const { buildModel } = await import("@/lib/ai/runtime/agent");
    expect(await destinationOf(buildModel("openrouter", "sk-x", "qwen3.8-flash"))).toEqual([
      "meu-proxy.example.com",
    ]);
  });

  it("worker turn, without base_url in panel, goes to variable gateway", async () => {
    vi.stubEnv("OPENROUTER_BASE_URL", PROXY);
    vi.resetModules();
    const { createDefaultRegistry } = await import("@/lib/agent-engine/edge/llm/providers");
    const model = createDefaultRegistry().openrouter!("sk-x", "qwen3.8-flash");
    expect(await destinationOf(model)).toEqual(["meu-proxy.example.com"]);
  });

  it("organization credential, without base_url in the panel, goes to the variable gateway", async () => {


    vi.stubEnv("OPENROUTER_BASE_URL", PROXY);
    vi.resetModules();
    const { resolverModeloDoPonto: resolveTemplatePoint } = await import("@/lib/ai/gateway-binding");
    const r = await resolveTemplatePoint(
      "sentiment_classify",
      "33333333-3333-4333-8333-333333333333",
      "anthropic/claude-haiku-4-5",
    );
    expect(r?.origem).toBe("binding");
    expect(await destinationOf(r!.model)).toEqual(["meu-proxy.example.com"]);
  });

  it("without the variable, it continues in OpenRouter", async () => {
    vi.stubEnv("OPENROUTER_BASE_URL", "");
    vi.resetModules();
    const { buildModel } = await import("@/lib/ai/runtime/agent");
    expect(await destinationOf(buildModel("openrouter", "sk-x", "qwen3.8-flash"))).toEqual([
      "openrouter.ai",
    ]);
  });
});

describe("OpenRouter speaks chat/completions on every path", () => {
  beforeEach(() => vi.stubEnv("OPENROUTER_BASE_URL", ""));

  it("published agent (in-app essay)", async () => {
    vi.resetModules();
    const { buildModel } = await import("@/lib/ai/runtime/agent");
    await destinationOf(buildModel("openrouter", "sk-x", "google/gemini-2.5-flash-lite"));
    expect(paths).toEqual(["/api/v1/chat/completions"]);
  });

  it("worker shift", async () => {
    vi.resetModules();
    const { createDefaultRegistry } = await import("@/lib/agent-engine/edge/llm/providers");
    await destinationOf(createDefaultRegistry().openrouter!("sk-x", "google/gemini-2.5-flash-lite"));
    expect(paths).toEqual(["/api/v1/chat/completions"]);
  });

  it("organization credential (AI points)", async () => {
    vi.resetModules();
    const { resolverModeloDoPonto: resolveTemplatePoint } = await import("@/lib/ai/gateway-binding");
    const r = await resolveTemplatePoint(
      "sentiment_classify",
      "33333333-3333-4333-8333-333333333333",
      "anthropic/claude-haiku-4-5",
    );
    await destinationOf(r!.model);
    expect(paths).toEqual(["/api/v1/chat/completions"]);
  });

  it("installation key (resolveLanguageModel)", async () => {
    envMock.OPENROUTER_API_KEY = "sk-or-x";
    try {
      vi.resetModules();
      const { resolveLanguageModel } = await import("@/lib/ai/gateway");
      await destinationOf(resolveLanguageModel("google/gemini-2.5-flash-lite")!);
      expect(paths).toEqual(["/api/v1/chat/completions"]);
    } finally {
      delete envMock.OPENROUTER_API_KEY;
    }
  });
});

describe("OpenRouter organization transcript goes to variable gateway", () => {
  it("without endpoint chosen in the panel, the ladder rung talks to OPENROUTER_BASE_URL", async () => {
    vi.stubEnv("OPENROUTER_BASE_URL", PROXY);
    vi.resetModules();
    const { decidirTranscricao: decideTranscription } = await import("@/lib/messaging/media/escada-de-transcricao");
    const decision = await decideTranscription({
      conversa: { provider: "openrouter", apiKey: "sk-or-x", modelId: "google/gemini-2.5-flash" },
      chaveOpenai: async () => null,
    });
    await decision.transcriber!.transcribe(Buffer.from("ogg"), "audio/ogg");
    expect(destinations).toEqual(["meu-proxy.example.com"]);
  });
});
