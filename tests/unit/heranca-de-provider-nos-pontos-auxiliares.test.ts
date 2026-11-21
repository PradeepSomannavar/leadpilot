import { describe, expect, it, vi } from "vitest";
import ts from "typescript";

import {
  decidirBinding,
  PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL,
  PONTOS_DO_AGENTE_PUBLICADO,
  PONTOS_QUE_HERDAM_DO_AGENTE,
  type AgentePublicado,
  type EntradaDaDecisao,
} from "@/lib/ai/pontos/resolver";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";

const PADRAO = { provider: "anthropic", defaultModel: "claude-sonnet-4-5" };

const agente = (over: Partial<AgentePublicado> = {}): AgentePublicado => ({
  provider: "openai",
  credentialId: "cred-openai",
  model: "gpt-5.6-luna",
  ...over,
});

const entrada = (over: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao => ({
  pontoId: "stage_classifier",
  binding: null,
  agentePublicado: null,
  modeloDeAmbiente: undefined,
  padraoDaOrganizacao: PADRAO,
  ...over,
});

const PONTOS_AUXILIARES = [
  "stage_classifier",
  "jailbreak_detect",
  "promise_semantic",
  "compaction",
  "flush",
  "checkpoint",
  "draft_suggestion",
  "automation_ai_message",
  "prospecting_agent_setup_chat",
  "case_chat",
] as const;

describe("o ponto auxiliar não cruza provider de um com modelo de outro", () => {
  for (const ponto of PONTOS_AUXILIARES) {
    it(`${ponto}: herda provider, credencial E modelo do agente publicado`, () => {
      const d = decidirBinding(entrada({ pontoId: ponto, agentePublicado: agente() }));

      // O que quebrou em produção: o modelo do PADRÃO com o provider do AGENTE.
      expect(d.modelId).not.toBe(PADRAO.defaultModel);
      expect(d).toMatchObject({
        provider: "openai",
        credentialId: "cred-openai",
        modelId: "gpt-5.6-luna",
      });
    });
  }

  it("sem agente publicado, o padrão da organização segue valendo inteiro", () => {
    // A recíproca. Sem ela, "o agente sempre ganha" passaria em tudo acima e o
    // padrão da org deixaria de existir para quem não publicou agente nenhum.
    const d = decidirBinding(entrada());
    expect(d.origem).toBe("padrao_da_organizacao");
    expect(d).toMatchObject({ provider: "anthropic", modelId: "claude-sonnet-4-5", credentialId: null });
  });

  it("o binding do painel continua vencendo a herança do agente", () => {
    // A precedência declarada não pode ser invertida pelo conserto: quem
    // escolheu no painel escolheu depois, e é a superfície que o operador vê.
    const d = decidirBinding(
      entrada({
        agentePublicado: agente(),
        binding: {
          purpose: "stage_classifier",
          provider: "openrouter",
          credential_id: "cred-openrouter",
          model_id: "meta-llama/llama-3.3-70b-instruct",
          base_url: null,
          is_enabled: true,
        },
      }),
    );
    expect(d.origem).toBe("binding");
    expect(d.provider).toBe("openrouter");
  });

  it("a variável de ambiente continua vencendo a herança do agente", () => {
    const d = decidirBinding(
      entrada({ agentePublicado: agente(), modeloDeAmbiente: "claude-haiku-4-5" }),
    );
    expect(d.origem).toBe("variavel_de_ambiente");
    expect(d.modelId).toBe("claude-haiku-4-5");
    expect(d.provider).toBe(PADRAO.provider);
  });
});

function poolFalso() {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("settings->'llm'")) {
      return { rows: [{ llm: { provider: "anthropic", default_model: "claude-sonnet-4-5" } }] };
    }
    if (sql.includes("from ai_purpose_bindings")) return { rows: [] };
    if (sql.includes("from ai_provider_credentials")) return { rows: [] };
    if (sql.includes("insert into llm_calls")) return { rows: [{ id: "call-1" }] };
    return { rows: [] };
  });
  return { query } as never;
}

function registrySpiao() {
  const chamadas: Array<{ provider: string; apiKey: string; modelId: string }> = [];
  const fabrica = (provider: string) => (apiKey: string, modelId: string) => {
    chamadas.push({ provider, apiKey, modelId });
    return {
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text: "vendas" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    } as never;
  };
  return { chamadas, registry: { anthropic: fabrica("anthropic"), openai: fabrica("openai") } };
}

describe("o seam instancia o modelo do agente, não o do padrão da org", () => {
  it.each(["stage_classifier", "flush", "agent_preview"])("%s: a fábrica recebe o par íntegro do agente", async purpose => {
    const { registry, chamadas } = registrySpiao();

    const r = await runModelCall(
      poolFalso(),
      { anthropicApiKey: "chave-anthropic", openaiApiKey: "chave-openai", cacheTtl: "1h" as const },
      {
        tenantId: "11111111-1111-4111-8111-111111111111",
        purpose,
        // Exatamente o que `auxModelArgs` monta com o knob de env vazio.
        model: "gpt-5.6-luna",
        llmOverride: { provider: "openai", credentialId: null },
        messages: [{ role: "user", content: "oi" }],
      },
      { registry },
    );

    expect(chamadas).toHaveLength(1);
    // A linha do log de produção era `provider: openai, model: claude-sonnet-4-5`.
    expect(chamadas[0]).toMatchObject({ provider: "openai", modelId: "gpt-5.6-luna" });
    // E a chave tem de ser a do provider instanciado — o outro meio do PR #151.
    expect(chamadas[0]?.apiKey).toBe("chave-openai");
    expect(r.origem).not.toBe("padrao_da_organizacao");
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Read the actual object owning purpose; braces in prompts cannot alter its boundary. */
function objetosComPurpose(fonte: string) {
  const ast = ts.createSourceFile("source.ts", fonte, ts.ScriptTarget.Latest, true);
  const out: Array<{ purpose: string; objeto: string }> = [];
  const literals = (node: ts.Expression): string[] => {
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literals(node.expression);
    return [];
  };
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(ast).replace(/["']/g, "") === "purpose" && ts.isObjectLiteralExpression(node.parent)) {
      for (const purpose of literals(node.initializer)) out.push({ purpose, objeto: node.parent.getText(ast) });
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return out;
}

function arquivosDoMotor(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivosDoMotor(caminho);
    return nome.endsWith(".ts") && !nome.includes(".test.") ? [caminho] : [];
  });
}

const HERDAM_DE_OUTRA_FONTE = new Set(["intent_router"]);

describe("nenhum call site empresta o modelo do agente sem o provider dele", () => {
  const objetosPorPurpose = (() => {
    const mapa = new Map<string, { arquivo: string; objeto: string }[]>();
    const arquivos = ["lib/agent-engine", "lib/prospecting"].flatMap((dir) =>
      arquivosDoMotor(join(process.cwd(), dir)),
    );
    for (const arquivo of arquivos) {
      const fonte = readFileSync(arquivo, "utf-8");
      for (const { purpose, objeto } of objetosComPurpose(fonte)) {
        const lista = mapa.get(purpose) ?? [];
        lista.push({ arquivo, objeto });
        mapa.set(purpose, lista);
      }
    }
    return mapa;
  })();

  it("instrumento preserva ramos condicionais e detecta provider ausente no objeto certo", () => {
    const fonte = `const a = { purpose: preview ? 'agent_preview' : 'agent_turn', model: agentConfig.model }; const b = { purpose: 'checkpoint', llmOverride: {} };`;
    const rows = objetosComPurpose(fonte);
    expect(rows.map(r => r.purpose)).toEqual(["agent_preview", "agent_turn", "checkpoint"]);
    const semProvider = rows.filter(r => /model:\s*(agentConfig|agent)\./.test(r.objeto) && !r.objeto.includes("llmOverride"));
    expect(semProvider.map(r => r.purpose)).toEqual(["agent_preview", "agent_turn"]);
    expect(objetosComPurpose(`// purpose: 'fantasma'\ntype T = { purpose: 'tipo' };`)).toEqual([]);
  });

  it("a varredura enxerga o motor — controle positivo", () => {
    // Sem isto, uma varredura que não achasse arquivo nenhum passaria em tudo
    // abaixo por vacuidade: instrumento quebrado devolve zero e não avisa.
    expect(objetosPorPurpose.size).toBeGreaterThanOrEqual(10);
    expect(objetosPorPurpose.has("agent_turn")).toBe(true);
    expect(objetosPorPurpose.has("operator_turn")).toBe(true);
  });

  it("quem passa o modelo do agente passa o llmOverride no mesmo objeto", () => {
    const faltando: string[] = [];
    for (const [purpose, ocorrencias] of objetosPorPurpose) {
      for (const { arquivo, objeto } of ocorrencias) {
        const emprestaModeloDoAgente = /model:\s*(agentConfig|agent)\./.test(objeto);
        if (emprestaModeloDoAgente && !objeto.includes("llmOverride")) {
          faltando.push(`${purpose} (${arquivo.split("/lib/")[1]})`);
        }
      }
    }
    expect(faltando, `call site empresta o modelo do agente sem o provider: ${faltando.join(", ")}`).toEqual([]);
  });

  it("todo ponto que recebe llmOverride está declarado, ou é herança de outra fonte", () => {
    const naoDeclarados: string[] = [];
    for (const [purpose, ocorrencias] of objetosPorPurpose) {
      if (!ocorrencias.some(({ objeto }) => objeto.includes("llmOverride"))) continue;
      if (PONTOS_DO_AGENTE_PUBLICADO.has(purpose)) continue;
      // O agente escrevendo sozinho (`followup_turn`): É o agente, com o
      // binding do painel na frente — declarado no conjunto dele, que a tela lê.
      if (PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.has(purpose)) continue;
      if (HERDAM_DE_OUTRA_FONTE.has(purpose)) continue;
      if (!PONTOS_QUE_HERDAM_DO_AGENTE.has(purpose)) naoDeclarados.push(purpose);
    }
    expect(
      naoDeclarados,
      `ponto herda do agente mas não está em PONTOS_QUE_HERDAM_DO_AGENTE: ${naoDeclarados.join(", ")}`,
    ).toEqual([]);
  });

  it("a lista não guarda ponto que nenhum call site herda", () => {
    // A recíproca: ponto declarado e nunca herdado faria a tela anunciar
    // herança que não acontece — a mesma mentira, do avesso.
    const orfaos = [...PONTOS_QUE_HERDAM_DO_AGENTE].filter(
      (p) => !(objetosPorPurpose.get(p) ?? []).some(({ objeto }) => objeto.includes("llmOverride")),
    );
    expect(orfaos, `declarado mas nenhum call site herda: ${orfaos.join(", ")}`).toEqual([]);
  });

  it("o ponto do agente com escolha no painel recebe o par do agente — senão 'sem escolha' não seria a versão publicada", () => {
    const semOPar = [...PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL].filter(
      (p) => !(objetosPorPurpose.get(p) ?? []).some(({ objeto }) => objeto.includes("llmOverride")),
    );
    expect(PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.size).toBeGreaterThan(0);
    expect(semOPar, `sem o par do agente no call site: ${semOPar.join(", ")}`).toEqual([]);
  });
});
