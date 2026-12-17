import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { classifyIntent } from "@/lib/agent-engine/agent/intent-classifier";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";

import type pg from "pg";

const ID_INVALIDO_IN_OPENROUTER = "claude-haiku-4-5";

const FILES_DO_DEFAULT = [
  join(process.cwd(), "supabase", "baseline.sql"),
  join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261002220137_0530_classificador_do_roteador_automatico.sql",
  ),
];

function defaultCurrent(sql: string): string | null {
  const all = [
    ...sql.matchAll(
      /(?:create table (?:if not exists )?(?:public\.)?ai_routers\b[\s\S]*?config jsonb[^,]*?default\s+)(jsonb_build_object\([\s\S]*?\))/gi,
    ),
    ...sql.matchAll(
      /alter table (?:public\.)?ai_routers\s+alter column config set default\s+(jsonb_build_object\([\s\S]*?\));/gi,
    ),
  ];
  if (all.length === 0) return null;
  const last = all.reduce((a, b) => (b.index! > a.index! ? b : a));
  return last[1] ?? null;
}

function poolWith(batches: Array<Array<Record<string, unknown>>>): pg.Pool {
  const query = vi.fn();
  for (const rows of batches) query.mockResolvedValueOnce({ rows: rows });
  return { query } as unknown as pg.Pool;
}


function poolEmpty(): pg.Pool {
  return { query: vi.fn() } as unknown as pg.Pool;
}

describe("ai_routers.config — effective default does not seed classifier id", () => {
  it.each(FILES_DO_DEFAULT)("%s: there is a config default", (file) => {
    expect(defaultCurrent(readFileSync(file, "utf8"))).not.toBeNull();
  });

  it.each(FILES_DO_DEFAULT)("%s: the default VALE does not include classifier_model", (file) => {
    expect(defaultCurrent(readFileSync(file, "utf8"))).not.toContain("classifier_model");
  });

  it.each(FILES_DO_DEFAULT)("%s: the valid default does not include the id that OpenRouter rejects", (file) => {
    expect(defaultCurrent(readFileSync(file, "utf8"))).not.toContain(ID_INVALIDO_IN_OPENROUTER);
  });

  it.each(FILES_DO_DEFAULT)("%s: sticky and min_confidence remain at default", (file) => {
    const current = defaultCurrent(readFileSync(file, "utf8")) ?? "";
    expect(current).toContain("'sticky'");
    expect(current).toContain("'min_confidence'");
  });
});

describe("migration 0530 — a cura estreita", () => {
  const sql = () => readFileSync(FILES_DO_DEFAULT[1]!, "utf8");

  const cure = (text: string) =>
    (text.match(/update public\.ai_routers r[\s\S]*?;/)?.[0] ?? "").replace(/\s+/g, " ");

  it("disappear with the key instead of rewriting the config", () => {


    expect(cure(sql())).toContain("set config = r.config - 'classifier_model'");
  });

  it("only reaches the id that 0085 seeded, without a recorded provider, outside of Anthropic", () => {
    const c = cure(sql());
    expect(c).toContain("r.config->>'classifier_model' = 'claude-haiku-4-5'");
    expect(c).toContain("coalesce(r.config->>'classifier_provider', '') = ''");


    expect(c).toContain("jsonb_typeof(o.settings->'llm'->'provider') = 'string'");
    expect(c).toContain("'anthropic') <> 'anthropic'");
  });

  it("does not reach Requesty's Haiku, which was never seeded", () => {


    expect(cure(sql())).not.toContain("anthropic/claude-haiku-4-5");
  });

  it("migration and baseline appendix have the SAME cure", () => {

    const baseline = readFileSync(FILES_DO_DEFAULT[0]!, "utf8");
    const block = baseline.slice(
      baseline.indexOf('-- ---- classificador do roteador nasce "Automático" (migration 0530) ----'),
    );
    expect(cure(block)).not.toBe("");
    expect(cure(block)).toBe(cure(sql()));
  });

  it("is idempotent: a single `set default`", () => {
    expect(sql().match(/alter column config set default/g) ?? []).toHaveLength(1);
  });
});

describe("loadActiveRouter — the contract that the default must fulfill", () => {
  it("router without classifier_model loads null (the seam decides)", async () => {

    const router = await loadActiveRouter(
      poolWith([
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

  it("model chosen on purpose is still valid", async () => {
    const router = await loadActiveRouter(
      poolWith([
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

describe("classifyIntent — what the router in 'Automatic' sends to the seam", () => {
  it("does not send any model when the router is in 'Automatic'", async () => {
    const runModelCall = vi.fn().mockResolvedValue({
      result: { text: JSON.stringify({ intentName: 'vendas', confidence: 0.9 }) },
    });

    await classifyIntent(
      poolEmpty(),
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