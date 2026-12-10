import { describe, expect, it, vi } from "vitest";

import type * as ModuloDeEnv from "@/lib/env";

import { modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";
import { decideBinding } from "@/lib/ai/points/resolver";
import { supportsImages, effectiveVision } from "@/lib/ai/points/capability-in-effective";
import {
  decideTranscription,
  type TranscriptionDecision,
} from "@/lib/messaging/media/escada-de-transcricao";

const CATALOG_WRONG = false;

describe("the current capacity is that of the engine", () => {
  it("gpt-5.6-sol sees it, even though the column says it doesn't", () => {
    expect(supportsImages({ provider: "openai", modelId: "gpt-5.6-sol", doCatalogo: CATALOG_WRONG })).toBe(true);
  });

  it("claude-sonnet-5 sees it, even though the column says no", () => {
    expect(supportsImages({ provider: "anthropic", modelId: "claude-sonnet-5", doCatalogo: CATALOG_WRONG })).toBe(true);
  });

  it("the answer is IDENTICAL to the engine — it's the same question", () => {
    for (const [p, m] of [
      ["openai", "gpt-5.6-sol"],
      ["anthropic", "claude-sonnet-5"],
      ["google", "gemini-3-pro"],
    ] as const) {
      expect(supportsImages({ provider: p, modelId: m, doCatalogo: CATALOG_WRONG }))
        .toBe(modelCapabilities(p, m).image);
    }
  });
});

describe("what the engine DOESN'T know continues to come from the catalog", () => {
  it("unknown provider uses the column — this is the only case in which it rules", () => {
    expect(supportsImages({ provider: "provedor-do-cliente", modelId: "modelo-x", doCatalogo: true })).toBe(true);
    expect(supportsImages({ provider: "provedor-do-cliente", modelId: "modelo-x", doCatalogo: false })).toBe(false);
  });

  it("unknown and without any information: does not claim to see", () => {
    expect(supportsImages({ provider: "provedor-do-cliente", modelId: "modelo-x", doCatalogo: null })).toBe(false);
  });

  it("embedding and whisper are still out, even on capable providers", () => {


    expect(supportsImages({ provider: "openai", modelId: "text-embedding-3-small", doCatalogo: true })).toBe(false);
    expect(supportsImages({ provider: "openai", modelId: "whisper-1", doCatalogo: true })).toBe(false);
  });
});

vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<typeof ModuloDeEnv>();
  return {
    env: {
      ...real.env,
      TRANSCRIPTION_API_KEY: "",
      TRANSCRIPTION_MODEL: "",
      TRANSCRIPTION_BASE_URL: "",
      TRANSCRIPTION_LANGUAGES: "",
    },
  };
});


const ORG_GEMINI = { provider: "google", defaultModel: "gemini-3.5-flash" } as const;
const PADRAO_ANTHROPIC = { provider: "anthropic", defaultModel: "claude-sonnet-5" } as const;

const GEMINI = {
  provider: "google",
  apiKey: "chave-google-de-controle",
  modelId: "gemini-3.5-flash",
} as const;


const withKeyOpenai = () =>
  decideTranscription({ conversa: GEMINI, chaveOpenai: async () => "chave-openai-de-controle" });


function screen(
  ladder: TranscriptionDecision | null | undefined,
  padrao: { provider: string; defaultModel: string | null } = ORG_GEMINI,
) {
  return decideBinding({
    pontoId: "transcricao_de_audio",
    binding: null,
    agentePublicado: null,
    modeloDeAmbiente: undefined,
    padraoDaOrganizacao: padrao,
    transcricao: ladder,
  });
}

describe("the screen and engine agree on who HEARS the audio", () => {
  it("org WITHOUT OpenAI key and conversation model with audio → the screen announces the ORG MODEL", async () => {
    const ladder = await decideTranscription({
      conversa: GEMINI,
      chaveOpenai: async () => null,
    });



    expect(ladder.origem, "o motor não escolheu o degrau da organização").toBe(
      "modelo_da_organizacao",
    );

    const d = screen(ladder);
    expect(d.modelId, "a tela voltou a anunciar whisper-1").not.toBe("whisper-1");
    expect(d.provider, "a tela anunciou o provedor errado").toBe(ladder.anuncio.provider);
    expect(d.modelId, "a tela divergiu do motor").toBe(ladder.anuncio.modelId);
    expect(d.modelId).toBe("gemini-3.5-flash");
  });

  it("org WITH OpenAI key → the screen continues announcing whisper-1 (no one changes supplier)", async () => {


    const ladder = await withKeyOpenai();
    expect(ladder.origem).toBe("padrao_openai_compativel");
    const d = screen(ladder);
    expect(d.modelId).toBe("whisper-1");
    expect(d.modelId).toBe(ladder.anuncio.modelId);
  });

  it("without anyone transcribing → the screen does not announce any model, and gives the reason", async () => {
    const ladder = await decideTranscription({
      conversa: { provider: "anthropic", apiKey: "chave-anthropic-de-controle", modelId: "claude-sonnet-5" },
      chaveOpenai: async () => null,
    });
    expect(ladder.origem).toBe("nada");

    const d = screen(ladder, PADRAO_ANTHROPIC);
    expect(d.modelId, "a tela prometeu um caminho que ninguém vai usar").toBeNull();
    expect(d.modelId).not.toBe("whisper-1");
    expect(d.modelId).not.toBe("claude-sonnet-5");
    expect(d.motivo ?? "", "sem o motivo da escada o operador vê '—' e não sabe o que fazer").toMatch(/\S/);
  });

  it("without the ladder at the entrance, the solver does not get whisper-1 as a gift", async () => {
    const d = screen(null);
    expect(d.modelId).toBeNull();
    expect(d.modelId, "o ponto voltou a fixar provider/modelo próprio").not.toBe("whisper-1");
  });

  it("the route feeds the ladder, and the registry has stopped pinning a provider", async () => {
    const read = async (p: string) => (await import("node:fs")).readFileSync(p, "utf8");

    const route = await read("app/api/v1/ai/providers/route.ts");
    expect(route, "a rota deixou de decidir a transcrição pela escada").toMatch(/decideTranscription\(/);
    expect(
      route,
      "a rota voltou a anunciar o degrau OpenAI por conta própria, como se fosse o único caminho",
    ).not.toMatch(/activeTranscriptionModel/);

    const record = await read("lib/ai/points/record.ts");
    const point = record.slice(
      record.indexOf('id: "transcricao_de_audio"'),
      record.indexOf('id: "visao_de_imagem"'),
    );
    expect(point, "o recorte do ponto saiu vazio").toContain("transcricao_de_audio");
    expect(point, "o ponto deixou de declarar que quem decide é a escada").toMatch(
      /escada:\s*"transcricao"/,
    );
    expect(point, "o ponto voltou a fixar um provider/modelo próprio").not.toMatch(/\busa:/);
  });
});

describe("FIXED point announces what it uses itself", () => {
  it("fixed point ignores even a saved binding — panel ladder does not apply", async () => {


    const d = decideBinding({
      pontoId: "transcricao_de_audio",
      binding: {
        purpose: "transcricao_de_audio",
        provider: "openai",
        model_id: "gpt-5.6-sol",
        credential_id: null,
        base_url: null,
        is_enabled: true,
      },
      agentePublicado: null,
      modeloDeAmbiente: undefined,
      padraoDaOrganizacao: { provider: "anthropic", defaultModel: "claude-sonnet-5" },
      transcricao: await withKeyOpenai(),
    });
    expect(d.modelId).toBe("whisper-1");
    expect(d.modelId, "a escolha do painel entrou no ponto fixo").not.toBe("gpt-5.6-sol");
  });

  it("NOT fixed point follows the normal chain (positive control)", () => {
    const d = decideBinding({
      pontoId: "visao_de_imagem",
      binding: null,
      agentePublicado: null,
      modeloDeAmbiente: undefined,
      padraoDaOrganizacao: { provider: "openai", defaultModel: "gpt-5.6-sol" },
    });
    expect(d.origem).not.toBe("fixo_do_produto");
    expect(d.modelId).not.toBe("whisper-1");
  });
});

describe("on the router, the catalog beats the prefix guess", () => {
  it("openrouter + model that OpenRouter declares WITHOUT vision → does not see", () => {


    expect(
      supportsImages({ provider: "openrouter", modelId: "openai/gpt-3.5-turbo", doCatalogo: false }),
    ).toBe(false);
    expect(
      supportsImages({ provider: "openrouter", modelId: "google/gemma-2-9b-it", doCatalogo: false }),
    ).toBe(false);
  });

  it("openrouter + model that OpenRouter declares WITH vision → sees", () => {


    expect(
      supportsImages({ provider: "openrouter", modelId: "openai/gpt-4o", doCatalogo: true }),
    ).toBe(true);
  });

  it("openrouter NO line in the catalog → falls under the prefix, which is better than nothing", () => {


    expect(
      supportsImages({ provider: "openrouter", modelId: "openai/gpt-4o", doCatalogo: null }),
    ).toBe(true);
    expect(
      supportsImages({ provider: "openrouter", modelId: "mistralai/mistral-7b", doCatalogo: null }),
    ).toBe(false);
  });

  it("⚠️ in the DIRTO provider, the column still does not send — it is the original defect", () => {
    expect(
      supportsImages({ provider: "openai", modelId: "gpt-5.6-sol", doCatalogo: false }),
    ).toBe(true);
    expect(
      supportsImages({ provider: "anthropic", modelId: "claude-sonnet-5", doCatalogo: false }),
    ).toBe(true);
  });
});

describe('visaoEmVigor separates "don\'t see" from "don\'t know"', () => {
  const never = async () => {
    throw new Error("o provedor direto NÃO pode consultar o catálogo");
  };

  it("direct provider does not touch the catalog", async () => {


    const r = await effectiveVision({ provider: "openai", modelId: "gpt-4o", catalogo: never });
    expect(r).toEqual({ enxerga: true, sabemos: true });
  });

  it("router with catalog saying no: see=false and WE KNOW", async () => {
    const r = await effectiveVision({
      provider: "openrouter",
      modelId: "openai/gpt-3.5-turbo",
      catalogo: async () => false,
    });
    expect(r).toEqual({ enxerga: false, sabemos: true });
  });

  it("router without a line and without a known prefix: it doesn’t see it and we DON’T know", async () => {
    const r = await effectiveVision({
      provider: "openrouter",
      modelId: "mistralai/mistral-7b",
      catalogo: async () => null,
    });
    expect(r).toEqual({ enxerga: false, sabemos: false });
  });

  it("catalog unavailable DOES NOT cancel the shift — it falls on the previous guess", async () => {
    const r = await effectiveVision({
      provider: "openrouter",
      modelId: "openai/gpt-4o",
      catalogo: async () => {
        throw new Error("banco fora");
      },
    });
    expect(r.enxerga).toBe(true);
  });
});

describe("the three places that decided alone continue to ask the rule", () => {
  const read = async (p: string) => (await import("node:fs")).readFileSync(p, "utf8");

  it("the provider route resolves the view by rule, not by column", async () => {
    const source = await read("app/api/v1/ai/providers/route.ts");
    expect(source, "a rota parou de importar a regra").toMatch(
      /import \{[^}]*supportsImages[^}]*\} from "@\/lib\/ai\/points\/capability-in-effective"/s,
    );

    expect(
      (source.match(/supportsImages\(\{/g) ?? []).length,
      "um dos dois call sites da rota voltou a ler a coluna direto",
    ).toBe(3);
    expect(
      source,
      'voltou o `supports_vision: modelo?.supports_vision ?? false` que a regra substituiu',
    ).not.toMatch(/supports_vision:\s*modelo\?\.supports_vision/);
  });

  it("the engine attaches the image by rule, not by raw registry", async () => {
    const source = await read("lib/agent-engine/agent/media-parts.ts");
    expect(source, "media-parts parou de perguntar à regra").toMatch(/effectiveVision\(\{/);
    expect(source, "a imagem voltou a sair do registro cru").not.toMatch(
      /image:\s*modelCapabilities\(/,
    );
  });

  it("the warning to the operator goes beyond the rule, and therefore distinguishes I don't know from I can't", async () => {
    const source = await read("workers/media-derive-worker.ts");
    expect(source, "o worker parou de perguntar à regra").toMatch(/effectiveVision\(\{/);
    expect(source, "voltou a decidir a visão pelo registro cru").not.toMatch(
      /visionCapable\s*=\s*modelCapabilities\(/,
    );
    expect(
      source,
      "o texto do aviso voltou a ignorar o que o catálogo sabe",
    ).not.toMatch(/motivo\s*=\s*isKnownCapability\(/);
  });
});
