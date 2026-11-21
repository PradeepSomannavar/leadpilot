import { describe, expect, it, vi } from "vitest";

import type * as ModuloDeEnv from "@/lib/env";

import { modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";
import { decidirBinding } from "@/lib/ai/pontos/resolver";
import { enxergaImagem, visaoEmVigor } from "@/lib/ai/pontos/capacidade-em-vigor";
import {
  decidirTranscricao,
  type DecisaoDeTranscricao,
} from "@/lib/messaging/media/escada-de-transcricao";

const CATALOGO_ERRADO = false; // o que a coluna dizia na instalação medida

describe("a capacidade em vigor é a do motor", () => {
  it("gpt-5.6-sol enxerga, mesmo com a coluna dizendo que não", () => {
    expect(enxergaImagem({ provider: "openai", modelId: "gpt-5.6-sol", doCatalogo: CATALOGO_ERRADO })).toBe(true);
  });

  it("claude-sonnet-5 enxerga, mesmo com a coluna dizendo que não", () => {
    expect(enxergaImagem({ provider: "anthropic", modelId: "claude-sonnet-5", doCatalogo: CATALOGO_ERRADO })).toBe(true);
  });

  it("a resposta é IDÊNTICA à do motor — é a mesma pergunta", () => {
    for (const [p, m] of [
      ["openai", "gpt-5.6-sol"],
      ["anthropic", "claude-sonnet-5"],
      ["google", "gemini-3-pro"],
    ] as const) {
      expect(enxergaImagem({ provider: p, modelId: m, doCatalogo: CATALOGO_ERRADO }))
        .toBe(modelCapabilities(p, m).image);
    }
  });
});

describe("o que o motor NÃO conhece continua vindo do catálogo", () => {
  it("provedor desconhecido usa a coluna — é o único caso em que ela manda", () => {
    expect(enxergaImagem({ provider: "provedor-do-cliente", modelId: "modelo-x", doCatalogo: true })).toBe(true);
    expect(enxergaImagem({ provider: "provedor-do-cliente", modelId: "modelo-x", doCatalogo: false })).toBe(false);
  });

  it("desconhecido e sem informação nenhuma: não afirma que enxerga", () => {
    expect(enxergaImagem({ provider: "provedor-do-cliente", modelId: "modelo-x", doCatalogo: null })).toBe(false);
  });

  it("embedding e whisper continuam fora, mesmo em provedor capaz", () => {
    // A deny-list do registro vale: um modelo de embedding num provedor
    // multimodal não vira multimodal.
    expect(enxergaImagem({ provider: "openai", modelId: "text-embedding-3-small", doCatalogo: true })).toBe(false);
    expect(enxergaImagem({ provider: "openai", modelId: "whisper-1", doCatalogo: true })).toBe(false);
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

/** A organização da #2190: Gemini com chave do Google, sem conta OpenAI. */
const ORG_GEMINI = { provider: "google", defaultModel: "gemini-3.5-flash" } as const;
const PADRAO_ANTHROPIC = { provider: "anthropic", defaultModel: "claude-sonnet-5" } as const;

const GEMINI = {
  provider: "google",
  apiKey: "chave-google-de-controle",
  modelId: "gemini-3.5-flash",
} as const;

/** O motor, com o mesmo formato de entrada que o worker passa. */
const comChaveOpenai = () =>
  decidirTranscricao({ conversa: GEMINI, chaveOpenai: async () => "chave-openai-de-controle" });

/** O que a TELA anuncia no ponto, dados os mesmos dados que o motor tem. */
function tela(
  escada: DecisaoDeTranscricao | null | undefined,
  padrao: { provider: string; defaultModel: string | null } = ORG_GEMINI,
) {
  return decidirBinding({
    pontoId: "transcricao_de_audio",
    binding: null,
    agentePublicado: null,
    modeloDeAmbiente: undefined,
    padraoDaOrganizacao: padrao,
    transcricao: escada,
  });
}

describe("a tela e o motor concordam sobre quem OUVE o áudio", () => {
  it("org SEM chave OpenAI e modelo de conversa com audio → a tela anuncia o MODELO DA ORG", async () => {
    const escada = await decidirTranscricao({
      conversa: GEMINI,
      chaveOpenai: async () => null,
    });

    // Sem este controle o caso abaixo não mediria nada: é preciso que o motor
    // tenha caído no degrau da organização, que é o defeito da issue.
    expect(escada.origem, "o motor não escolheu o degrau da organização").toBe(
      "modelo_da_organizacao",
    );

    const d = tela(escada);
    expect(d.modelId, "a tela voltou a anunciar whisper-1").not.toBe("whisper-1");
    expect(d.provider, "a tela anunciou o provedor errado").toBe(escada.anuncio.provider);
    expect(d.modelId, "a tela divergiu do motor").toBe(escada.anuncio.modelId);
    expect(d.modelId).toBe("gemini-3.5-flash");
  });

  it("org COM chave OpenAI → a tela continua anunciando whisper-1 (ninguém troca de fornecedor)", async () => {
    // Controle: apagar o whisper-1 de vez também seria mentira — para quem tem
    // chave OpenAI, o degrau OpenAI é o que roda, e sempre foi.
    const escada = await comChaveOpenai();
    expect(escada.origem).toBe("padrao_openai_compativel");
    const d = tela(escada);
    expect(d.modelId).toBe("whisper-1");
    expect(d.modelId).toBe(escada.anuncio.modelId);
  });

  it("sem ninguém que transcreva → a tela não anuncia modelo nenhum, e dá o motivo", async () => {
    const escada = await decidirTranscricao({
      conversa: { provider: "anthropic", apiKey: "chave-anthropic-de-controle", modelId: "claude-sonnet-5" },
      chaveOpenai: async () => null,
    });
    expect(escada.origem).toBe("nada");

    const d = tela(escada, PADRAO_ANTHROPIC);
    expect(d.modelId, "a tela prometeu um caminho que ninguém vai usar").toBeNull();
    expect(d.modelId).not.toBe("whisper-1");
    expect(d.modelId).not.toBe("claude-sonnet-5");
    expect(d.motivo ?? "", "sem o motivo da escada o operador vê '—' e não sabe o que fazer").toMatch(/\S/);
  });

  it("sem a escada na entrada, o resolvedor não ganha whisper-1 de presente", async () => {
    const d = tela(null);
    expect(d.modelId).toBeNull();
    expect(d.modelId, "o ponto voltou a fixar provider/modelo próprio").not.toBe("whisper-1");
  });

  it("a rota alimenta a escada, e o registro parou de fixar um provider", async () => {
    const ler = async (p: string) => (await import("node:fs")).readFileSync(p, "utf8");

    const rota = await ler("app/api/v1/ai/providers/route.ts");
    expect(rota, "a rota deixou de decidir a transcrição pela escada").toMatch(/decidirTranscricao\(/);
    expect(
      rota,
      "a rota voltou a anunciar o degrau OpenAI por conta própria, como se fosse o único caminho",
    ).not.toMatch(/modeloDeTranscricaoEmVigor/);

    const registro = await ler("lib/ai/pontos/registro.ts");
    const ponto = registro.slice(
      registro.indexOf('id: "transcricao_de_audio"'),
      registro.indexOf('id: "visao_de_imagem"'),
    );
    expect(ponto, "o recorte do ponto saiu vazio").toContain("transcricao_de_audio");
    expect(ponto, "o ponto deixou de declarar que quem decide é a escada").toMatch(
      /escada:\s*"transcricao"/,
    );
    expect(ponto, "o ponto voltou a fixar um provider/modelo próprio").not.toMatch(/\busa:/);
  });
});

describe("ponto FIXO anuncia o que ele mesmo usa", () => {
  it("o ponto fixo ignora até um binding salvo — a escada do painel não se aplica", async () => {
    // Controle: alguém pode ter um binding antigo gravado para este ponto. Ele
    // não pode ressuscitar o comportamento errado nem atropelar a escada.
    const d = decidirBinding({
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
      transcricao: await comChaveOpenai(),
    });
    expect(d.modelId).toBe("whisper-1");
    expect(d.modelId, "a escolha do painel entrou no ponto fixo").not.toBe("gpt-5.6-sol");
  });

  it("ponto NÃO fixo segue a cadeia normal (controle positivo)", () => {
    const d = decidirBinding({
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

describe("no roteador, o catálogo vence o palpite do prefixo", () => {
  it("openrouter + modelo que a OpenRouter declara SEM visão → não enxerga", () => {
    // O caso que derrubou a primeira versão. Antes: true (o prefixo `openai/`
    // fazia o registro afirmar que enxerga) e o aviso sumia da tela.
    expect(
      enxergaImagem({ provider: "openrouter", modelId: "openai/gpt-3.5-turbo", doCatalogo: false }),
    ).toBe(false);
    expect(
      enxergaImagem({ provider: "openrouter", modelId: "google/gemma-2-9b-it", doCatalogo: false }),
    ).toBe(false);
  });

  it("openrouter + modelo que a OpenRouter declara COM visão → enxerga", () => {
    // Controle: se o catálogo sempre vencesse com `false`, o caso acima passaria
    // por imobilidade. Aqui a mesma fonte diz sim e a resposta acompanha.
    expect(
      enxergaImagem({ provider: "openrouter", modelId: "openai/gpt-4o", doCatalogo: true }),
    ).toBe(true);
  });

  it("openrouter SEM linha no catálogo → cai no prefixo, que é melhor que nada", () => {
    // `supports_vision` é `not null default false` no schema: `null` aqui só
    // acontece quando NÃO HÁ LINHA. Aí o palpite do prefixo é a única fonte.
    expect(
      enxergaImagem({ provider: "openrouter", modelId: "openai/gpt-4o", doCatalogo: null }),
    ).toBe(true);
    expect(
      enxergaImagem({ provider: "openrouter", modelId: "mistralai/mistral-7b", doCatalogo: null }),
    ).toBe(false);
  });

  it("⚠️ no provedor DIRETO a coluna continua não mandando — é o defeito original", () => {
    expect(
      enxergaImagem({ provider: "openai", modelId: "gpt-5.6-sol", doCatalogo: false }),
    ).toBe(true);
    expect(
      enxergaImagem({ provider: "anthropic", modelId: "claude-sonnet-5", doCatalogo: false }),
    ).toBe(true);
  });
});

describe('visaoEmVigor separa "não enxerga" de "não sei"', () => {
  const nunca = async () => {
    throw new Error("o provedor direto NÃO pode consultar o catálogo");
  };

  it("provedor direto não toca o catálogo", async () => {
    // Guarda de custo: um roundtrip por turno para confirmar o que o registro
    // já sabe. O dublê explode se for chamado.
    const r = await visaoEmVigor({ provider: "openai", modelId: "gpt-4o", catalogo: nunca });
    expect(r).toEqual({ enxerga: true, sabemos: true });
  });

  it("roteador com catálogo dizendo não: enxerga=false e SABEMOS", async () => {
    const r = await visaoEmVigor({
      provider: "openrouter",
      modelId: "openai/gpt-3.5-turbo",
      catalogo: async () => false,
    });
    expect(r).toEqual({ enxerga: false, sabemos: true });
  });

  it("roteador sem linha e sem prefixo conhecido: não enxerga e NÃO sabemos", async () => {
    const r = await visaoEmVigor({
      provider: "openrouter",
      modelId: "mistralai/mistral-7b",
      catalogo: async () => null,
    });
    expect(r).toEqual({ enxerga: false, sabemos: false });
  });

  it("catálogo indisponível NÃO derruba o turno — cai no palpite de antes", async () => {
    const r = await visaoEmVigor({
      provider: "openrouter",
      modelId: "openai/gpt-4o",
      catalogo: async () => {
        throw new Error("banco fora");
      },
    });
    expect(r.enxerga).toBe(true);
  });
});

describe("os três lugares que decidiam sozinhos continuam perguntando à regra", () => {
  const ler = async (p: string) => (await import("node:fs")).readFileSync(p, "utf8");

  it("a rota de provedores resolve a visão pela regra, não pela coluna", async () => {
    const fonte = await ler("app/api/v1/ai/providers/route.ts");
    expect(fonte, "a rota parou de importar a regra").toMatch(
      /import \{[^}]*enxergaImagem[^}]*\} from "@\/lib\/ai\/pontos\/capacidade-em-vigor"/s,
    );
    // Os TRÊS call sites: catálogo de modelos e lista do GET, além da validação do PUT.
    expect(
      (fonte.match(/enxergaImagem\(\{/g) ?? []).length,
      "um dos dois call sites da rota voltou a ler a coluna direto",
    ).toBe(3);
    expect(
      fonte,
      'voltou o `supports_vision: modelo?.supports_vision ?? false` que a regra substituiu',
    ).not.toMatch(/supports_vision:\s*modelo\?\.supports_vision/);
  });

  it("o motor anexa a imagem pela regra, não pelo registro cru", async () => {
    const fonte = await ler("lib/agent-engine/agent/media-parts.ts");
    expect(fonte, "media-parts parou de perguntar à regra").toMatch(/visaoEmVigor\(\{/);
    expect(fonte, "a imagem voltou a sair do registro cru").not.toMatch(
      /image:\s*modelCapabilities\(/,
    );
  });

  it("o aviso ao operador sai da regra, e por isso distingue não-sei de não-consegue", async () => {
    const fonte = await ler("workers/media-derive-worker.ts");
    expect(fonte, "o worker parou de perguntar à regra").toMatch(/visaoEmVigor\(\{/);
    expect(fonte, "voltou a decidir a visão pelo registro cru").not.toMatch(
      /visionCapable\s*=\s*modelCapabilities\(/,
    );
    expect(
      fonte,
      "o texto do aviso voltou a ignorar o que o catálogo sabe",
    ).not.toMatch(/motivo\s*=\s*capacidadeEhConhecida\(/);
  });
});
