import { describe, expect, it } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import {
  ehProvedorSuportado,
  IDS_DE_PROVEDOR,
  PROVEDORES,
  PROVEDOR_POR_ID,
} from "@/lib/ai/pontos/provedores";

const registry = createDefaultRegistry();

describe("lista de provedores × registry", () => {
  it("o registry tem entrada (controle positivo)", () => {
    // Um registry vazio faria os dois testes abaixo passarem por vacuidade.
    expect(Object.keys(registry).length).toBeGreaterThanOrEqual(4);
  });

  it("todo provedor oferecido na tela é executável", () => {
    const semExecucao = PROVEDORES.filter((p) => registry[p.id] === undefined).map((p) => p.id);
    expect(
      semExecucao,
      "a tela ofereceria um provedor que toda chamada recusaria com llm_provider_unknown",
    ).toEqual([]);
  });

  it("todo provedor executável é oferecido na tela", () => {
    const semPorta = Object.keys(registry).filter((id) => !ehProvedorSuportado(id));
    expect(
      semPorta,
      "o sistema saberia usar um provedor que ninguém consegue escolher — trabalho inalcançável",
    ).toEqual([]);
  });
});

describe("a OpenRouter entrou de fato", () => {
  it("está na lista e no registry", () => {
    expect(ehProvedorSuportado("openrouter")).toBe(true);
    expect(registry["openrouter"]).toBeTypeOf("function");
  });

  it("é declarada como sincronizável — é o que justifica o cron de catálogo", () => {
    expect(PROVEDOR_POR_ID.get("openrouter")?.catalogoSincronizavel).toBe(true);
  });

  it("aceita endpoint próprio — é o que prepara o modelo local", () => {
    expect(PROVEDOR_POR_ID.get("openrouter")?.aceitaEndpointProprio).toBe(true);
  });
});

describe("forma de cada provedor", () => {
  it("cada um explica quando usar, em português de gente", () => {
    for (const p of PROVEDORES) {
      expect(p.rotulo.trim().length, `${p.id} sem rótulo`).toBeGreaterThan(0);
      expect(p.quandoUsar.trim().length, `${p.id} sem explicação`).toBeGreaterThan(20);
      expect(p.ondePegarAChave, `${p.id} sem link da chave`).toMatch(/^https:\/\//);
    }
  });

  it("ids são únicos", () => {
    const ids = PROVEDORES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("a OpenAI segue na lista e é declarada como necessária além do chat", () => {
    const openai = PROVEDOR_POR_ID.get("openai");
    expect(openai).toBeDefined();
    expect(openai?.quandoUsar.toLowerCase()).toMatch(/audio|transcrib|index/i);
  });
});

describe("o endpoint próprio chega até a fábrica", () => {
  it("a fábrica da OpenRouter aceita o terceiro argumento", () => {
    const modelo = registry["openrouter"]!("chave-de-teste", "meta-llama/llama-3.3-70b-instruct", "https://gateway.exemplo/v1");
    expect(modelo).toBeDefined();
  });

  it("sem o terceiro argumento, usa o endpoint canônico", () => {
    const modelo = registry["openrouter"]!("chave-de-teste", "meta-llama/llama-3.3-70b-instruct");
    expect(modelo).toBeDefined();
  });
});

describe("lista de provedores × os pontos de ESCRITA", () => {
  const ids = PROVEDORES.map((p) => p.id).sort();

  it("o schema de versão de agente aceita a lista inteira", async () => {
    const { PROVIDERS } = await import("@/lib/ai/agents/validation");
    expect(
      [...PROVIDERS].sort(),
      "um provedor fora daqui não pode ser publicado num agente — os dois pontos que respondem o cliente ficam fora do alcance dele",
    ).toEqual(ids);
  });

  it("o validador de chave sabe validar todo provedor da lista", async () => {
    const validators = await import("@/lib/ai/provider-validators");
    const semValidador: string[] = [];
    for (const id of ids) {
      const r = await validators.validateProviderKey(
        id as Parameters<typeof validators.validateProviderKey>[0],
        "",
      );
      if (!r.ok && r.error.startsWith("unknown_provider")) semValidador.push(id);
    }
    expect(semValidador).toEqual([]);
  });

  it("nenhuma cópia da lista de três sobrou no código de provedor", async () => {
    const { readFileSync } = await import("node:fs");
    const { relative } = await import("node:path");
    const { RAIZ_DO_REPO, arquivosDeCodigo } = await import("./helpers/varrer-codigo");

    const PERMITIDOS = new Set([
      // Deriva o provedor do PREFIXO de um id de modelo legado — não é uma
      // lista de provedores suportados, é um mapa de prefixos históricos.
      "lib/ai/log-invocation.ts",
      "supabase/baseline.sql",
    ]);
    const TRINCA = /["']anthropic["']\s*,\s*["']openai["']\s*,\s*["']google["']/;

    const arquivos = arquivosDeCodigo(["app", "lib", "components", "hooks"]);
    expect(arquivos.length, "a varredura não enxergou o código").toBeGreaterThan(200);

    const sobras = arquivos
      .map((a) => relative(RAIZ_DO_REPO, a))
      .filter((caminho) => !PERMITIDOS.has(caminho))
      .filter((caminho) => TRINCA.test(readFileSync(caminho, "utf8")));

    expect(
      sobras,
      "estes arquivos ainda enumeram os três provedores à mão — derive de lib/ai/pontos/provedores.ts",
    ).toEqual([]);
  });
});

describe("PUT /api/v1/ai/providers — auditoria", () => {
  it("o resourceId é o id da linha, não o purpose", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("app/api/v1/ai/providers/route.ts", "utf8");
    const bloco = fonte.slice(fonte.indexOf("ai.purpose_binding_updated"));

    expect(
      bloco,
      "resourceId voltou a receber o purpose — `resource_id` é uuid e o insert do audit morre com 22P02",
    ).not.toMatch(/resourceId:\s*corpo\.purpose/);
    expect(bloco).toMatch(/resourceId:\s*\(gravado as \{ id\?: string \}\)\.id/);
    // E o purpose continua registrado — no metadata, onde texto é aceito.
    expect(bloco).toMatch(/purpose:\s*corpo\.purpose/);
  });

  it("o upsert traz o id de volta (senão o resourceId seria sempre null)", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("app/api/v1/ai/providers/route.ts", "utf8");
    expect(fonte).toMatch(/\.select\("id, purpose, provider, model_id/);
  });
});

describe("a corrente inteira: lista × execução × tela", () => {
  it("o runtime de ENSAIO executa todo provedor da lista", async () => {
    const { buildModel } = await import("@/lib/ai/runtime/agent");
    const recusados: string[] = [];
    for (const id of IDS_DE_PROVEDOR) {
      try {
        buildModel(
          id,
          "chave-de-teste",
          "modelo/qualquer",
          id === "custom" ? "https://gateway.exemplo/v1" : undefined,
        );
      } catch {
        recusados.push(id);
      }
    }
    expect(
      recusados,
      "a aba Teste do agente recusaria um provedor que a tela oferece e o worker executa",
    ).toEqual([]);
  });

  it("e continua recusando provedor que ninguém declarou (a catraca não virou peneira)", async () => {
    // Sem isto, trocar o switch por um `createOpenAI` universal faria o teste
    // acima passar e aceitaria qualquer string como provedor.
    const { buildModel } = await import("@/lib/ai/runtime/agent");
    expect(() => buildModel("provedor-que-nao-existe", "k", "m")).toThrow(/unsupported_provider/);
  });

  it("a tela do agente DERIVA a lista, em vez de repetir os provedores à mão", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("app/app/ai/agents/[id]/_components/AgentForm.tsx", "utf8");

    const literais = [...fonte.matchAll(/<SelectItem\s+value="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((v): v is string => typeof v === "string" && ehProvedorSuportado(v));

    expect(
      literais,
      "o seletor voltou a listar provedores à mão — o próximo provedor da lista nasce invisível na tela",
    ).toEqual([]);
    expect(fonte).toMatch(/from "@\/lib\/ai\/pontos\/provedores"/);
  });
});
