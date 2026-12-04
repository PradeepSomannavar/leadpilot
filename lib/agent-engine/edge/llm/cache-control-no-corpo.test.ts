import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, tool, type LanguageModel } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { loadEnv } from "../../env";
import { createDefaultRegistry, OPENROUTER_ENDPOINT } from "./providers";
import { cacheDaCauda } from "./run-model-call";
import { buildStablePrefix } from "./stable-prefix";

const REPLY = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

async function bodyOf(modelId: string): Promise<Record<string, unknown>> {
  let body: Record<string, unknown> = {};
  const model = createAnthropic({
    apiKey: "chave-falsa-do-teste",
    fetch: async (_url, init) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...REPLY, model: modelId }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  })(modelId);
  const prefix = buildStablePrefix({
    system: "Você é o atendente da loja.",
    tools: {
      b_agenda: tool({ description: "agenda", inputSchema: z.object({}) }),
      a_preco: tool({ description: "preço", inputSchema: z.object({}) }),
    },
    cacheTtl: "1h",
  });
  await generateText({
    model,
    system: prefix.system,
    messages: [{ role: "user", content: "oi" }],
    tools: prefix.tools,
    maxOutputTokens: 64,
    ...cacheDaCauda("anthropic", 4),
  });
  return body;
}

describe("cache_control reaches the request body", () => {
  it.each(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-sonnet-5"])(
    "%s: 1 h on the last tool and system, 5 min on the tail",
    async (id) => {
      const body = await bodyOf(id);
      const tools = body.tools as Array<{ name: string; cache_control?: unknown }>;
      expect(tools.map((t) => t.name)).toEqual(["a_preco", "b_agenda"]);
      expect(tools[0]?.cache_control).toBeUndefined();
      expect(tools[1]?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
      const system = body.system as Array<{ cache_control?: unknown }>;
      expect(system.at(-1)?.cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
      expect(body.cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
    },
  );
});

const SYSTEM = "Você é o atendente da loja.";

function prefixWithTwoTools() {
  return buildStablePrefix({
    system: SYSTEM,
    tools: {
      b_agenda: tool({ description: "agenda", inputSchema: z.object({}) }),
      a_preco: tool({ description: "preço", inputSchema: z.object({}) }),
    },
    cacheTtl: "1h",
  });
}


async function sentBody(model: LanguageModel): Promise<Record<string, unknown>> {
  let body: Record<string, unknown> | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: { body?: unknown }) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      throw new Error("PARADA_DE_TESTE");
    }),
  );
  const prefix = prefixWithTwoTools();
  await generateText({
    model,
    system: prefix.system,
    messages: [{ role: "user", content: "oi" }],
    tools: prefix.tools,
    maxRetries: 0,
  }).catch(() => {});
  vi.unstubAllGlobals();
  if (body === undefined) throw new Error("nenhum pedido saiu");
  return body;
}


function plainSdk(modelId: string, baseURL = OPENROUTER_ENDPOINT): LanguageModel {
  return createOpenAI({ apiKey: "sk-or-teste", baseURL }).chat(modelId);
}

const CACHE_1H_WITH_TAIL = { ttl: "1h", cauda: true, sessao: "a".repeat(32) } as const;

function withoutCacheFields(body: Record<string, unknown>): Record<string, unknown> {
  const { session_id: _s, cache_control: _c, ...rest } = body;
  const messages = rest.messages as Array<{ role: string; content: unknown }>;
  const first = messages[0]!;
  const text = Array.isArray(first.content)
    ? (first.content as Array<{ text: string }>)[0]!.text
    : first.content;
  return { ...rest, messages: [{ ...first, content: text }, ...messages.slice(1)] };
}

describe("Claude through OpenRouter sends cache_control in the body", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("⭐ T1: system block with 1 h, root tail, session_id — the model reads the same text", async () => {
    const body = await sentBody(
      createDefaultRegistry({ openrouterPromptCache: true })["openrouter"]!(
        "sk-or-teste",
        "anthropic/claude-sonnet-5",
        undefined,
        CACHE_1H_WITH_TAIL,
      ),
    );
    const messages = body.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({
      role: "system",
      content: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral", ttl: "1h" } }],
    });
    expect(body.cache_control).toEqual({ type: "ephemeral" });
    expect(body.session_id).toBe("a".repeat(32));
    expect(JSON.stringify(body.tools)).not.toContain("cache_control");
    expect(body).not.toHaveProperty("prompt_cache_key");


    expect(withoutCacheFields(body)).toEqual(await sentBody(plainSdk("anthropic/claude-sonnet-5")));
  });

  it("T2: without a loop, root has no cache_control; system TTL follows the knob", async () => {
    const body = await sentBody(
      createDefaultRegistry({ openrouterPromptCache: true })["openrouter"]!(
        "sk-or-teste",
        "anthropic/claude-sonnet-5",
        undefined,
        { ttl: "5m", cauda: false, sessao: "b".repeat(32) },
      ),
    );
    const messages = body.messages as Array<{ content: Array<{ cache_control?: unknown }> }>;
    expect(messages[0]!.content[0]!.cache_control).toEqual({ type: "ephemeral", ttl: "5m" });
    expect(body).not.toHaveProperty("cache_control");
    expect(body.session_id).toBe("b".repeat(32));
  });

  it("T3: only anthropic/* is marked; Gemini, GPT and Llama use the plain SDK", async () => {
    const registry = createDefaultRegistry({ openrouterPromptCache: true });
    const claude = await sentBody(
      registry["openrouter"]!("sk-or-teste", "anthropic/claude-sonnet-5", undefined, CACHE_1H_WITH_TAIL),
    );
    expect(claude.session_id, "controle positivo").toBe("a".repeat(32));
    for (const id of ["google/gemini-3.5-flash", "openai/gpt-5.6-luna", "meta-llama/llama-3.3-70b-instruct"]) {
      const body = await sentBody(registry["openrouter"]!("sk-or-teste", id, undefined, CACHE_1H_WITH_TAIL));
      expect(body, id).toEqual(await sentBody(plainSdk(id)));
      expect(JSON.stringify(body), id).not.toContain("cache_control");
      expect(body, id).not.toHaveProperty("session_id");
    }
  });

  it("T4: an operator gateway (and similar host) gets no fields; the official host does", async () => {
    const registry = createDefaultRegistry({ openrouterPromptCache: true });
    for (const gateway of ["https://meu-gateway.exemplo/v1", "https://openrouter.ai.exemplo/v1"]) {
      const body = await sentBody(
        registry["openrouter"]!("sk-or-teste", "anthropic/claude-sonnet-5", gateway, CACHE_1H_WITH_TAIL),
      );
      expect(body, gateway).toEqual(await sentBody(plainSdk("anthropic/claude-sonnet-5", gateway)));
      expect(body, gateway).not.toHaveProperty("session_id");
      expect(body, gateway).not.toHaveProperty("prompt_cache_key");
      expect(JSON.stringify(body), gateway).not.toContain("cache_control");
    }
    for (const official of [undefined, "https://openrouter.ai/api/v1/"]) {
      const body = await sentBody(
        registry["openrouter"]!("sk-or-teste", "anthropic/claude-sonnet-5", official, CACHE_1H_WITH_TAIL),
      );
      expect(body.session_id, String(official)).toBe("a".repeat(32));
      expect(body.cache_control, String(official)).toEqual({ type: "ephemeral" });
    }
  });

  it("T5: the knob defaults on; only `off` leaves the plain SDK body", async () => {
    const plain = await sentBody(plainSdk("anthropic/claude-sonnet-5"));
    const bodyWith = async (registry: ReturnType<typeof createDefaultRegistry>) =>
      sentBody(
        registry["openrouter"]!("sk-or-teste", "anthropic/claude-sonnet-5", undefined, CACHE_1H_WITH_TAIL),
      );

    expect(await bodyWith(createDefaultRegistry({ openrouterPromptCache: false }))).toEqual(plain);
    for (const value of ["off", " OFF "]) {
      vi.stubEnv("OPENROUTER_PROMPT_CACHE", value);
      expect(await bodyWith(createDefaultRegistry()), `env=${String(value)}`).toEqual(plain);
    }

    for (const value of ["on", " ON ", "", undefined]) {
      vi.stubEnv("OPENROUTER_PROMPT_CACHE", value);
      const body = await bodyWith(createDefaultRegistry());
      expect(body.session_id, `env=${String(value)}`).toBe("a".repeat(32));
      expect(body.cache_control, `env=${String(value)}`).toEqual({ type: "ephemeral" });
    }

    vi.stubEnv("OPENROUTER_PROMPT_CACHE", "on");
    expect(await bodyWith(createDefaultRegistry({ openrouterPromptCache: false }))).toEqual(plain);
  });

  it("T5b: without the fourth argument (media, transcription), the factory is unchanged even when enabled", async () => {
    const body = await sentBody(
      createDefaultRegistry({ openrouterPromptCache: true })["openrouter"]!("sk-or-teste", "anthropic/claude-sonnet-5"),
    );
    expect(body).toEqual(await sentBody(plainSdk("anthropic/claude-sonnet-5")));
  });

  it("T10: a typo breaks worker boot naming the variable; on, off, empty and ` ON ` pass", () => {
    const minimum: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
    };
    expect(() => loadEnv({ ...minimum, OPENROUTER_PROMPT_CACHE: "of" })).toThrow(/OPENROUTER_PROMPT_CACHE/);
    expect(loadEnv({ ...minimum, OPENROUTER_PROMPT_CACHE: "on" }).OPENROUTER_PROMPT_CACHE).toBe("on");
    expect(loadEnv({ ...minimum, OPENROUTER_PROMPT_CACHE: "off" }).OPENROUTER_PROMPT_CACHE).toBe("off");
    expect(loadEnv({ ...minimum, OPENROUTER_PROMPT_CACHE: "" }).OPENROUTER_PROMPT_CACHE).toBeUndefined();
    expect(loadEnv(minimum).OPENROUTER_PROMPT_CACHE).toBeUndefined();

    expect(loadEnv({ ...minimum, OPENROUTER_PROMPT_CACHE: " ON " }).OPENROUTER_PROMPT_CACHE).toBe("on");
    expect(loadEnv({ ...minimum, OPENROUTER_PROMPT_CACHE: "  " }).OPENROUTER_PROMPT_CACHE).toBeUndefined();
  });
});
