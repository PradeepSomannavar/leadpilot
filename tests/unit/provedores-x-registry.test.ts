import { describe, expect, it } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import {
  isSupportedProvider,
  PROVIDER_IDS,
  CONVERSATION_PROVIDERS,
  PROVIDER_BY_ID,
} from "@/lib/ai/pontos/provedores";

const registry = createDefaultRegistry();

describe("list of providers × registry", () => {
  it("the registry has input (positive control)", () => {

    expect(Object.keys(registry).length).toBeGreaterThanOrEqual(4);
  });

  it("every provider offered on the screen is executable", () => {
    const withoutExecution = CONVERSATION_PROVIDERS.filter((p) => registry[p.id] === undefined).map((p) => p.id);
    expect(
      withoutExecution,
      "a tela ofereceria um provedor que toda chamada recusaria com llm_provider_unknown",
    ).toEqual([]);
  });

  it("every executable provider is offered on the screen", () => {
    const withoutPort = Object.keys(registry).filter((id) => !isSupportedProvider(id));
    expect(
      withoutPort,
      "o sistema saberia usar um provedor que ninguém consegue escolher — trabalho inalcançável",
    ).toEqual([]);
  });
});

describe("OpenRouter actually entered", () => {
  it("is on the list and in the registry", () => {
    expect(isSupportedProvider("openrouter")).toBe(true);
    expect(registry["openrouter"]).toBeTypeOf("function");
  });

  it("is declared as synchronizable — this is what justifies the catalog cron", () => {
    expect(PROVIDER_BY_ID.get("openrouter")?.catalogoSincronizavel).toBe(true);
  });

  it("accepts own endpoint — this is what prepares the local model", () => {
    expect(PROVIDER_BY_ID.get("openrouter")?.aceitaEndpointProprio).toBe(true);
  });
});

describe("form of each provider", () => {
  it("each one explains when to use it, in human Portuguese", () => {
    for (const p of CONVERSATION_PROVIDERS) {
      expect(p.rotulo.trim().length, `${p.id} sem rótulo`).toBeGreaterThan(0);
      expect(p.quandoUsar.trim().length, `${p.id} sem explicação`).toBeGreaterThan(20);
      expect(p.ondePegarAChave, `${p.id} sem link da chave`).toMatch(/^https:\/\//);
    }
  });

  it("ids are unique", () => {
    const ids = CONVERSATION_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("OpenAI remains on the list and is declared necessary in addition to chat", () => {
    const openai = PROVIDER_BY_ID.get("openai");
    expect(openai).toBeDefined();
    expect(openai?.quandoUsar.toLowerCase()).toMatch(/audio|transcrib|index/i);
  });
});

describe("your own endpoint reaches the factory", () => {
  it("the OpenRouter factory accepts the third argument", () => {
    const template = registry["openrouter"]!("chave-de-teste", "meta-llama/llama-3.3-70b-instruct", "https://gateway.exemplo/v1");
    expect(template).toBeDefined();
  });

  it("without the third argument, uses the canonical endpoint", () => {
    const template = registry["openrouter"]!("chave-de-teste", "meta-llama/llama-3.3-70b-instruct");
    expect(template).toBeDefined();
  });
});

describe("list of providers × WRITE points", () => {
  const ids = CONVERSATION_PROVIDERS.map((p) => p.id).sort();

  it("agent version schema accepts the entire list", async () => {
    const { PROVIDERS } = await import("@/lib/ai/agents/validation");
    expect(
      [...PROVIDERS].sort(),
      "um provedor fora daqui não pode ser publicado num agente — os dois pontos que respondem o cliente ficam fora do alcance dele",
    ).toEqual(ids);
  });

  it("the key validator knows how to validate every provider in the list", async () => {
    const validators = await import("@/lib/ai/provider-validators");
    const withoutValidator: string[] = [];
    for (const id of ids) {
      const r = await validators.validateProviderKey(
        id as Parameters<typeof validators.validateProviderKey>[0],
        "",
      );
      if (!r.ok && r.error.startsWith("unknown_provider")) withoutValidator.push(id);
    }
    expect(withoutValidator).toEqual([]);
  });

  it("no copies of the list of three are left in the provider code", async () => {
    const { readFileSync } = await import("node:fs");
    const { relative } = await import("node:path");
    const { RAIZ_DO_REPO: ROOT_REPO, arquivosDeCodigo: filesOfCode } = await import("./helpers/varrer-codigo");

    const ALLOWED = new Set([


      "lib/ai/log-invocation.ts",
      "supabase/baseline.sql",
    ]);
    const TRINCA = /["']anthropic["']\s*,\s*["']openai["']\s*,\s*["']google["']/;

    const files = filesOfCode(["app", "lib", "components", "hooks"]);
    expect(files.length, "a varredura não enxergou o código").toBeGreaterThan(200);

    const sobras = files
      .map((a) => relative(ROOT_REPO, a))
      .filter((path) => !ALLOWED.has(path))
      .filter((path) => TRINCA.test(readFileSync(path, "utf8")));

    expect(
      sobras,
      "estes arquivos ainda enumeram os três provedores à mão — derive de lib/ai/pontos/provedores.ts",
    ).toEqual([]);
  });
});

describe("PUT /api/v1/ai/providers — audit", () => {
  it("the resourceId is the line id, not the purpose", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/api/v1/ai/providers/route.ts", "utf8");
    const block = source.slice(source.indexOf("ai.purpose_binding_updated"));

    expect(
      block,
      "resourceId voltou a receber o purpose — `resource_id` é uuid e o insert do audit morre com 22P02",
    ).not.toMatch(/resourceId:\s*corpo\.purpose/);
    expect(block).toMatch(/resourceId:\s*\(gravado as \{ id\?: string \}\)\.id/);

    expect(block).toMatch(/purpose:\s*corpo\.purpose/);
  });

  it("upsert brings the id back (otherwise the resourceId would always be null)", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/api/v1/ai/providers/route.ts", "utf8");
    expect(source).toMatch(/\.select\("id, purpose, provider, model_id/);
  });
});

describe("the entire chain: list × execution × screen", () => {
  it("the ESSAY runtime runs every provider in the list", async () => {
    const { buildModel } = await import("@/lib/ai/runtime/agent");
    const refused: string[] = [];
    for (const id of PROVIDER_IDS) {
      try {
        buildModel(
          id,
          "chave-de-teste",
          "modelo/qualquer",
          id === "custom" ? "https://gateway.exemplo/v1" : undefined,
        );
      } catch {
        refused.push(id);
      }
    }
    expect(
      refused,
      "a aba Teste do agente recusaria um provedor que a tela oferece e o worker executa",
    ).toEqual([]);
  });

  it("and continues to refuse a provider that no one declared (the ratchet did not become a sieve)", async () => {


    const { buildModel } = await import("@/lib/ai/runtime/agent");
    expect(() => buildModel("provedor-que-nao-existe", "k", "m")).toThrow(/unsupported_provider/);
  });

  it("the agent screen DERIVES the list rather than repeating providers by hand", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/app/ai/agents/[id]/_components/AgentForm.tsx", "utf8");

    const literals = [...source.matchAll(/<SelectItem\s+value="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((v): v is string => typeof v === "string" && isSupportedProvider(v));

    expect(
      literals,
      "o seletor voltou a listar provedores à mão — o próximo provedor da lista nasce invisível na tela",
    ).toEqual([]);
    expect(source).toMatch(/from "@\/lib\/ai\/pontos\/provedores"/);
  });
});
