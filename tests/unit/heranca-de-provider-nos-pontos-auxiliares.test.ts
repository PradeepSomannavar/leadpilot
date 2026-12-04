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

const PATTERN = { provider: "anthropic", defaultModel: "claude-sonnet-4-5" };

const agent = (over: Partial<AgentePublicado> = {}): AgentePublicado => ({
  provider: "openai",
  credentialId: "cred-openai",
  model: "gpt-5.6-luna",
  ...over,
});

const entry = (over: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao => ({
  pontoId: "stage_classifier",
  binding: null,
  agentePublicado: null,
  modeloDeAmbiente: undefined,
  padraoDaOrganizacao: PATTERN,
  ...over,
});

const POINTS_AUXILIARES = [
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

describe("the auxiliary point does not cross provider from one with model from another", () => {
  for (const point of POINTS_AUXILIARES) {
    it(`${point}: inherits provider, credential AND model from the published agent`, () => {
      const d = decidirBinding(entry({ pontoId: point, agentePublicado: agent() }));


      expect(d.modelId).not.toBe(PATTERN.defaultModel);
      expect(d).toMatchObject({
        provider: "openai",
        credentialId: "cred-openai",
        modelId: "gpt-5.6-luna",
      });
    });
  }

  it("without a published agent, the organization's standard remains valid", () => {


    const d = decidirBinding(entry());
    expect(d.origem).toBe("padrao_da_organizacao");
    expect(d).toMatchObject({ provider: "anthropic", modelId: "claude-sonnet-4-5", credentialId: null });
  });

  it("panel binding continues to beat agent inheritance", () => {


    const d = decidirBinding(
      entry({
        agentePublicado: agent(),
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

  it("the environment variable continues to overcome the agent's inheritance", () => {
    const d = decidirBinding(
      entry({ agentePublicado: agent(), modeloDeAmbiente: "claude-haiku-4-5" }),
    );
    expect(d.origem).toBe("variavel_de_ambiente");
    expect(d.modelId).toBe("claude-haiku-4-5");
    expect(d.provider).toBe(PATTERN.provider);
  });
});

function poolFalse() {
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
  const calls: Array<{ provider: string; apiKey: string; modelId: string }> = [];
  const factory = (provider: string) => (apiKey: string, modelId: string) => {
    calls.push({ provider, apiKey, modelId });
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
  return { chamadas: calls, registry: { anthropic: factory("anthropic"), openai: factory("openai") } };
}

describe("seam instantiates the agent model, not the org default one", () => {
  it.each(["stage_classifier", "flush", "agent_preview"])("%s: the factory receives the healthy pair from the agent", async purpose => {
    const { registry, chamadas: calls } = registrySpiao();

    const r = await runModelCall(
      poolFalse(),
      { anthropicApiKey: "chave-anthropic", openaiApiKey: "chave-openai", cacheTtl: "1h" as const },
      {
        tenantId: "11111111-1111-4111-8111-111111111111",
        purpose,

        model: "gpt-5.6-luna",
        llmOverride: { provider: "openai", credentialId: null },
        messages: [{ role: "user", content: "oi" }],
      },
      { registry },
    );

    expect(calls).toHaveLength(1);

    expect(calls[0]).toMatchObject({ provider: "openai", modelId: "gpt-5.6-luna" });

    expect(calls[0]?.apiKey).toBe("chave-openai");
    expect(r.origem).not.toBe("padrao_da_organizacao");
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";


function objectsWithPurpose(source: string) {
  const ast = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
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

function filesDoEngine(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesDoEngine(path);
    return name.endsWith(".ts") && !name.includes(".test.") ? [path] : [];
  });
}

const HERDAM_OF_OTHER_SOURCE = new Set(["intent_router"]);

describe("no call site lends the agent's model without its provider", () => {
  const objectsByPurpose = (() => {
    const map = new Map<string, { arquivo: string; objeto: string }[]>();
    const files = ["lib/agent-engine", "lib/prospecting"].flatMap((dir) =>
      filesDoEngine(join(process.cwd(), dir)),
    );
    for (const file of files) {
      const source = readFileSync(file, "utf-8");
      for (const { purpose, objeto: object } of objectsWithPurpose(source)) {
        const list = map.get(purpose) ?? [];
        list.push({ arquivo: file, objeto: object });
        map.set(purpose, list);
      }
    }
    return map;
  })();

  it("instrument preserves conditional branches and detects missing provider in the right object", () => {
    const source = `const a = { purpose: preview ? 'agent_preview' : 'agent_turn', model: agentConfig.model }; const b = { purpose: 'checkpoint', llmOverride: {} };`;
    const rows = objectsWithPurpose(source);
    expect(rows.map(r => r.purpose)).toEqual(["agent_preview", "agent_turn", "checkpoint"]);
    const withoutProvider = rows.filter(r => /model:\s*(agentConfig|agent)\./.test(r.objeto) && !r.objeto.includes("llmOverride"));
    expect(withoutProvider.map(r => r.purpose)).toEqual(["agent_preview", "agent_turn"]);
    expect(objectsWithPurpose(`// purpose: 'fantasma'\ntype T = { purpose: 'tipo' };`)).toEqual([]);
  });

  it("sweep sees engine — positive control", () => {


    expect(objectsByPurpose.size).toBeGreaterThanOrEqual(10);
    expect(objectsByPurpose.has("agent_turn")).toBe(true);
    expect(objectsByPurpose.has("operator_turn")).toBe(true);
  });

  it("whoever passes the agent model passes the llmOverride on the same object", () => {
    const missing: string[] = [];
    for (const [purpose, incidents] of objectsByPurpose) {
      for (const { arquivo: file, objeto: object } of incidents) {
        const emprestaTemplateAgent = /model:\s*(agentConfig|agent)\./.test(object);
        if (emprestaTemplateAgent && !object.includes("llmOverride")) {
          missing.push(`${purpose} (${file.split("/lib/")[1]})`);
        }
      }
    }
    expect(missing, `call site empresta o modelo do agente sem o provider: ${missing.join(", ")}`).toEqual([]);
  });

  it("every point that receives llmOverride is declared, or is inherited from another source", () => {
    const notDeclared: string[] = [];
    for (const [purpose, incidents] of objectsByPurpose) {
      if (!incidents.some(({ objeto: object }) => object.includes("llmOverride"))) continue;
      if (PONTOS_DO_AGENTE_PUBLICADO.has(purpose)) continue;


      if (PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.has(purpose)) continue;
      if (HERDAM_OF_OTHER_SOURCE.has(purpose)) continue;
      if (!PONTOS_QUE_HERDAM_DO_AGENTE.has(purpose)) notDeclared.push(purpose);
    }
    expect(
      notDeclared,
      `ponto herda do agente mas não está em PONTOS_QUE_HERDAM_DO_AGENTE: ${notDeclared.join(", ")}`,
    ).toEqual([]);
  });

  it("the list does not store points that no call site inherits", () => {


    const orfaos = [...PONTOS_QUE_HERDAM_DO_AGENTE].filter(
      (p) => !(objectsByPurpose.get(p) ?? []).some(({ objeto: object }) => object.includes("llmOverride")),
    );
    expect(orfaos, `declarado mas nenhum call site herda: ${orfaos.join(", ")}`).toEqual([]);
  });

  it("the agent's point with choice on the panel receives the agent's pair — otherwise 'no choice' would not be the published version", () => {
    const withoutPair = [...PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL].filter(
      (p) => !(objectsByPurpose.get(p) ?? []).some(({ objeto: object }) => object.includes("llmOverride")),
    );
    expect(PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.size).toBeGreaterThan(0);
    expect(withoutPair, `sem o par do agente no call site: ${withoutPair.join(", ")}`).toEqual([]);
  });
});
