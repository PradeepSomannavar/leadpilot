import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { classifyIntent } from "@/lib/agent-engine/agent/intent-classifier";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";

import type pg from "pg";

const ID_INVALIDO_NA_OPENROUTER = "claude-haiku-4-5";

const ARQUIVOS_DO_DEFAULT = [
  join(process.cwd(), "supabase", "baseline.sql"),
  join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261002220137_0530_classificador_do_roteador_automatico.sql",
  ),
];

function defaultVigente(sql: string): string | null {
  const todos = [
    ...sql.matchAll(
      /(?:create table (?:if not exists )?(?:public\.)?ai_routers\b[\s\S]*?config jsonb[^,]*?default\s+)(jsonb_build_object\([\s\S]*?\))/gi,
    ),
    ...sql.matchAll(
      /alter table (?:public\.)?ai_routers\s+alter column config set default\s+(jsonb_build_object\([\s\S]*?\));/gi,
    ),
  ];
  if (todos.length === 0) return null;
  const ultima = todos.reduce((a, b) => (b.index! > a.index! ? b : a));
  return ultima[1] ?? null;
}

function poolCom(lotes: Array<Array<Record<string, unknown>>>): pg.Pool {
  const query = vi.fn();
  for (const linhas of lotes) query.mockResolvedValueOnce({ rows: linhas });
  return { query } as unknown as pg.Pool;
}

/** `classifyIntent` com `runModelCall` injetado não toca o banco. */
function poolVazio(): pg.Pool {
  return { query: vi.fn() } as unknown as pg.Pool;
}

describe("ai_routers.config — o default efetivo não semeia id de classificador", () => {
  it.each(ARQUIVOS_DO_DEFAULT)("%s: existe um default de config", (arquivo) => {
    expect(defaultVigente(readFileSync(arquivo, "utf8"))).not.toBeNull();
  });

  it.each(ARQUIVOS_DO_DEFAULT)("%s: o default que VALE não traz classifier_model", (arquivo) => {
    expect(defaultVigente(readFileSync(arquivo, "utf8"))).not.toContain("classifier_model");
  });

  it.each(ARQUIVOS_DO_DEFAULT)("%s: o default que vale não traz o id que a OpenRouter rejeita", (arquivo) => {
    expect(defaultVigente(readFileSync(arquivo, "utf8"))).not.toContain(ID_INVALIDO_NA_OPENROUTER);
  });

  it.each(ARQUIVOS_DO_DEFAULT)("%s: sticky e min_confidence continuam no default", (arquivo) => {
    const vigente = defaultVigente(readFileSync(arquivo, "utf8")) ?? "";
    expect(vigente).toContain("'sticky'");
    expect(vigente).toContain("'min_confidence'");
  });
});

describe("migration 0530 — a cura estreita", () => {
  const sql = () => readFileSync(ARQUIVOS_DO_DEFAULT[1]!, "utf8");
  /** O UPDATE de um arquivo, com espaços normalizados — para comparar os dois. */
  const cura = (texto: string) =>
    (texto.match(/update public\.ai_routers r[\s\S]*?;/)?.[0] ?? "").replace(/\s+/g, " ");

  it("some com a chave em vez de reescrever o config", () => {
    // `config - 'classifier_model'` preserva sticky/min_confidence byte a byte;
    // reescrever com jsonb_build_object perderia o que a pessoa configurou.
    expect(cura(sql())).toContain("set config = r.config - 'classifier_model'");
  });

  it("só alcança o id que a 0085 semeou, sem provedor gravado, fora do Anthropic", () => {
    const c = cura(sql());
    expect(c).toContain("r.config->>'classifier_model' = 'claude-haiku-4-5'");
    expect(c).toContain("coalesce(r.config->>'classifier_provider', '') = ''");
    // A regra de `llmSettingsSchema`: provedor ausente, não-texto ou vazio vale
    // 'anthropic' — e lá o seed funciona (0104).
    expect(c).toContain("jsonb_typeof(o.settings->'llm'->'provider') = 'string'");
    expect(c).toContain("'anthropic') <> 'anthropic'");
  });

  it("não alcança o Haiku da Requesty, que nunca foi seed", () => {
    // `anthropic/claude-haiku-4-5` é modelo válido do catálogo da Requesty
    // (0410), oferecido pela tela com `classifier_provider = 'requesty'`.
    expect(cura(sql())).not.toContain("anthropic/claude-haiku-4-5");
  });

  it("migration e apêndice do baseline têm a MESMA cura", () => {
    // O invariante executa a do apêndice; esta régua amarra a da migration a ela.
    const doBaseline = readFileSync(ARQUIVOS_DO_DEFAULT[0]!, "utf8");
    const bloco = doBaseline.slice(
      doBaseline.indexOf('-- ---- classificador do roteador nasce "Automático" (migration 0530) ----'),
    );
    expect(cura(bloco)).not.toBe("");
    expect(cura(bloco)).toBe(cura(sql()));
  });

  it("é idempotente: um único `set default`", () => {
    expect(sql().match(/alter column config set default/g) ?? []).toHaveLength(1);
  });
});

describe("loadActiveRouter — o contrato que o default tem de cumprir", () => {
  it("roteador sem classifier_model carrega null (o seam decide)", async () => {
    // É a linha que o default novo produz: `{'sticky': true, 'min_confidence': 0.6}`.
    const router = await loadActiveRouter(
      poolCom([
        [{ id: "r1", name: "Roteador Hubiss", config: { sticky: true, min_confidence: 0.6 }, fallback_agent_id: null }],
        [],
      ]),
      "org1",
      "cs1",
    );
    expect(router?.classifierModel).toBeNull();
    expect(router?.sticky).toBe(true);
    expect(router?.minConfidence).toBe(0.6);
  });

  it("modelo escolhido de propósito continua valendo", async () => {
    const router = await loadActiveRouter(
      poolCom([
        [{ id: "r1", name: "X", config: { classifier_model: "anthropic/claude-sonnet-5", classifier_provider: "anthropic" }, fallback_agent_id: null }],
        [],
      ]),
      "org1",
      "cs1",
    );
    expect(router?.classifierModel).toBe("anthropic/claude-sonnet-5");
    expect(router?.classifierProvider).toBe("anthropic");
  });
});

describe("classifyIntent — o que o roteador em 'Automático' manda ao seam", () => {
  it("não manda model nenhum quando o roteador está em 'Automático'", async () => {
    const runModelCall = vi.fn().mockResolvedValue({
      result: { text: JSON.stringify({ intentName: 'vendas', confidence: 0.9 }) },
    });

    await classifyIntent(
      poolVazio(),
      {} as never,
      {
        tenantId: 'org1',
        leadId: 'c1',
        jobId: null,
        router: {
          id: 'r1',
          name: 'Roteador Hubiss',
          classifierModel: null,
          classifierProvider: null,
          sticky: true,
          minConfidence: 0.6,
          fallbackAgentId: null,
          members: [
            {
              agentId: 'a1',
              intentName: 'vendas',
              intentDescription: 'Quer comprar',
              examples: [],
              flowPointerId: null,
            },
          ],
        },
        signal: 'quero comprar',
      },
      { log: { warn: vi.fn() } as never, runModelCall },
    );

    const call = runModelCall.mock.calls[0]![2] as Record<string, unknown>;
    expect(call).not.toHaveProperty('model');
    expect(call.purpose).toBe('intent_router');
  });
});