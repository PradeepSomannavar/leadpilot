import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enriquecer: vi.fn(),
  gerar: vi.fn(),
  audit: vi.fn(),
  withLock: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/lib/prospecting/site-enrich", () => ({ enriquecerSitesPendentes: mocks.enriquecer }));
vi.mock("@/lib/prospecting/previa-gerar", () => ({ gerarPreviaDoCandidato: mocks.gerar }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: mocks.error, debug: vi.fn() },
}));
vi.mock("@/lib/prospecting/store", () => ({ withProspectingLock: mocks.withLock }));

import { prepararCandidatos, TETO_PREVIAS_POR_RODADA } from "./preparo";

const ORG = "99999999-9999-4999-8999-999999999999";
const AGENT = "55555555-5555-4555-8555-555555555555";
const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "11111111-1111-4111-8111-111111111112";
const SEARCH_NEW = { niche: "clínica", avaliar_site: true, gerar_previa: true };
const SECRET = "TEXTO-SECRETO-DA-PREVIA";
const CONFIG = {
  agent_id: AGENT,
  channel_session_id: "66666666-6666-4666-8666-666666666666",
  pipeline_id: "77777777-7777-4777-8777-777777777777",
  stage_id: "88888888-8888-4888-8888-888888888888",
  qualified_stage_id: "99999999-9999-4999-8999-999999999998",
  instruction: "Apresente a clínica com educação.",
  qualification: "Tem interesse em agendar avaliação.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "legítimo interesse, registro 1",
};
const DEFINITIVE_SITE = {
  ver: 1,
  classe: "site-ok",
  problemas: [],
  checklist: { tem: [], falta: [] },
  final_url: "https://x.test/",
  http_status: 200,
  tempo_ms: 10,
  conteudo_resumo: null,
  pagespeed: null,
  verificado_em: "2026-10-10T12:00:00.000Z",
  provisorio: false,
  tentativas: 0,
};

function cand(id: string, over: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
  return {
    id,
    status: "queued",
    selected: true,
    contact_id: null,
    data: {
      name: `Empresa ${id}`,
      category: "Serviços",
      address: "Rua X",
      website: `https://${id}.test/`,
      rating: 4.5,
      reviews: 10,
      emails: [],
      socials: [],
      site: DEFINITIVE_SITE,
      ...data,
    },
    ...over,
  };
}

type Scenario = {
  trava?: boolean;
  campanhas?: Array<{ id: string; config: unknown; search?: unknown }>;
  candidatos?: Record<string, ReturnType<typeof cand>[]>;
  falhaNaCampanhas?: Error;
  falhaNoUnlock?: Error;
  padrao?: unknown;
};

function mount(c: Scenario = {}) {
  const sqls: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      sqls.push({ sql, params });
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: c.trava ?? true }] };
      if (sql.includes("pg_advisory_unlock")) {
        if (c.falhaNoUnlock) throw c.falhaNoUnlock;
        return { rows: [{ pg_advisory_unlock: true }] };
      }
      if (sql.includes("join ai_agents")) return { rows: c.padrao ? [{ config: c.padrao }] : [] };
      if (sql.includes("from prospecting_campaigns")) {
        if (c.falhaNaCampanhas) throw c.falhaNaCampanhas;
        return {
          rows: (c.campanhas ?? [{ id: C1, config: CONFIG, search: SEARCH_NEW }]).map(
            (x) => ({ search: SEARCH_NEW, ...x }),
          ),
        };
      }
      if (sql.includes("select settings from organizations")) return { rows: [{ settings: {} }] };
      if (sql.startsWith("select") && sql.includes("from prospecting_candidates"))
        return { rows: (c.candidatos ?? {})[String(params[1])] ?? [] };
      if (sql.startsWith("update prospecting_candidates")) return { rowCount: 1, rows: [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = { connect: vi.fn(async () => client), query: vi.fn(async () => ({ rows: [] })) };
  return { pool, client, sqls };
}

const gravacoes = (sqls: Array<{ sql: string; params: unknown[] }>) =>
  sqls.filter((s) => s.sql.startsWith("update prospecting_candidates"));
const generatedIds = () => mocks.gerar.mock.calls.map((c) => (c[2] as { id: string }).id);
const run = (pool: unknown, deadline = Date.now() + 60_000) =>
  prepararCandidatos(pool as never, {} as never, ORG, "req-1", deadline);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enriquecer.mockResolvedValue({ enriquecidos: 0, classes: {} });
  mocks.gerar.mockImplementation(async (_pool: unknown, _org: string, row: { id: string }) => ({
    ok: true,
    texto: SECRET,
    previa: {
      texto: SECRET,
      baseada_em: `site-ok@${DEFINITIVE_SITE.verificado_em}`,
      gerada_em: "2026-10-16T10:00:00.000Z",
      agente_id: AGENT,
    },
    estrategia: {},
    score: { valor: 50, motivo: "x" },
    _id: row.id,
  }));
});

describe("B) Preview eligibility", () => {
  it("Requires definitive verdict, no preview, selected queued candidate and campaign WITH agent", async () => {
    const previewValid = {
      texto: "já tem",
      baseada_em: `site-ok@${DEFINITIVE_SITE.verificado_em}`,
      gerada_em: "2026-10-15T00:00:00.000Z",
      agente_id: AGENT,
    };
    const { pool, sqls } = mount({
      campanhas: [
        { id: C1, config: CONFIG, search: SEARCH_NEW },
        { id: C2, config: { instruction: "Oferecer uma avaliação comercial." } },
      ],
      candidatos: {
        [C1]: [
          cand("elegivel"),
          cand("provisorio", {}, { site: { ...DEFINITIVE_SITE, provisorio: true, tentativas: 1 } }),
          cand("desmarcado", { selected: false }),
          cand("ja-tem-previa", {}, { previa: previewValid }),
          cand("ja-abordado", { status: "sent" }),
          cand("sem-veredito", {}, { site: null }),
          cand("sem-site-na-web", {}, { website: null, site: null }),
        ],
        [C2]: [cand("campanha-sem-agente")],
      },
    });
    const r = await run(pool);
    expect(generatedIds().sort()).toEqual(["elegivel", "sem-site-na-web"]);
    expect(r).toMatchObject({ previas: 2, pulou: false });
    expect(gravacoes(sqls)).toHaveLength(2);
    const campaignsCheckedItems = mocks.enriquecer.mock.calls.map((c) => c[4]);
    expect(campaignsCheckedItems).toEqual([C1, C2]);
    expect(
      sqls.some((s) => s.sql.includes("from prospecting_candidates") && s.params[1] === C2),
    ).toBe(false);
  });

  it("A campaign WITHOUT an agent uses the organization DEFAULT for evaluation and preview", async () => {
    const { pool, sqls } = mount({
      padrao: CONFIG,
      campanhas: [
        { id: C2, config: { instruction: "busca nova, sem agente" } },
        { id: C1, config: null },
      ],
      candidatos: { [C2]: [cand("a")], [C1]: [cand("b")] },
    });
    await run(pool);
    expect(generatedIds().sort()).toEqual(["a", "b"]);
    for (const call of mocks.gerar.mock.calls) {
      const cfg = (call[2] as { config: Record<string, unknown> }).config;
      expect(cfg.agent_id).toBe(CONFIG.agent_id);
    }
    expect(sqls.filter((s) => s.sql.includes("join ai_agents"))).toHaveLength(1);
    expect(sqls.find((s) => s.sql.includes("join ai_agents"))!.sql).toContain("pc.organization_id = $1");
  });

  it("Disabling preview generation skips AI but STILL checks the site", async () => {
    const { pool } = mount({
      padrao: CONFIG,
      campanhas: [{ id: C1, config: CONFIG, search: { niche: "clínica", avaliar_site: true, gerar_previa: false } }],
      candidatos: { [C1]: [cand("a")] },
    });
    await run(pool);
    expect(mocks.gerar).not.toHaveBeenCalled();
    expect(mocks.enriquecer).toHaveBeenCalledTimes(1);
  });

  it("Disabling site evaluation performs no network access or preview generation", async () => {
    const { pool } = mount({
      padrao: CONFIG,
      campanhas: [{ id: C1, config: CONFIG, search: { niche: "clínica", avaliar_site: false, gerar_previa: true } }],
      candidatos: { [C1]: [cand("a")] },
    });
    await run(pool);
    expect(mocks.enriquecer).not.toHaveBeenCalled();
    expect(mocks.gerar).not.toHaveBeenCalled();
  });

  it("Legacy campaigns without keys check sites but do NOT generate previews (doc 163, B)", async () => {
    const { pool } = mount({
      padrao: CONFIG,
      campanhas: [{ id: C1, config: CONFIG, search: { niche: "clínica" } }],
      candidatos: { [C1]: [cand("a")] },
    });
    await run(pool);
    expect(mocks.enriquecer).toHaveBeenCalledTimes(1);
    expect(mocks.gerar).not.toHaveBeenCalled();
  });

  it("A new search with both saved keys generates previews", async () => {
    const { pool } = mount({
      campanhas: [{ id: C1, config: CONFIG, search: SEARCH_NEW }],
      candidatos: { [C1]: [cand("a")] },
    });
    await run(pool);
    expect(mocks.enriquecer).toHaveBeenCalledTimes(1);
    expect(generatedIds()).toEqual(["a"]);
  });

  it("Without campaign or default agents, generates nothing", async () => {
    const { pool } = mount({
      campanhas: [{ id: C2, config: { instruction: "busca nova, sem agente" } }],
      candidatos: { [C2]: [cand("a")] },
    });
    const r = await run(pool);
    expect(generatedIds()).toEqual([]);
    expect(r.previas).toBe(0);
  });

  it("Reads NEWEST campaigns first so new searches do not wait behind old campaigns", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [] } });
    await run(pool);
    const sql = sqls.find((s) => s.sql.includes("from prospecting_campaigns") && !s.sql.includes("join ai_agents"))!.sql;
    expect(sql).toContain("order by created_at desc");
  });

  it("ARCHIVED campaigns (#4359) are excluded from automatic preparation and invisible audit/preview costs", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [] } });
    await run(pool);
    const sql = sqls.find((s) => s.sql.includes("from prospecting_campaigns") && !s.sql.includes("join ai_agents"))!.sql;
    expect(sql).toContain("arquivada_em");
  });

  it("SQL candidate selection matches TypeScript rejection rules to avoid blocking the queue", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [] } });
    await run(pool);
    const sql = sqls.find((s) => s.sql.startsWith("select") && s.sql.includes("from prospecting_candidates"))!
      .sql;
    expect(sql).toContain("organization_id=$1");
    expect(sql).toContain("selected is not false");
    expect(sql).toContain("'new','queued'");
    expect(sql).toContain("data->'previa' is null");
    expect(sql).toContain("provisorio");
    expect(sql).toMatch(/limit \$3/);
  });

  it("SQL accepts every TypeScript-eligible class: definitive nao-medido gets a preview (#3742)", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [] } });
    await run(pool);
    const sql = sqls.find((s) => s.sql.startsWith("select") && s.sql.includes("from prospecting_candidates"))!
      .sql;
    expect(sql).not.toContain("classe");
  });

  it("Saves previews through a single-key merge with organization and campaign", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [cand("a")] } });
    await run(pool);
    const [g] = gravacoes(sqls);
    expect(g!.params.slice(0, 3)).toEqual([ORG, C1, "a"]);
    expect(g!.sql).toContain("jsonb_build_object('previa'");
  });

  it("Returns site and preview counts", async () => {
    mocks.enriquecer.mockResolvedValue({ enriquecidos: 4, classes: { "site-ok": 4 } });
    const { pool } = mount({ candidatos: { [C1]: [cand("a"), cand("b")] } });
    expect(await run(pool)).toEqual({ whatsapp: 0, sites: 4, previas: 2, pulou: false });
  });
});

describe("C) Limits and deadlines", () => {
  it("With 20 eligible candidates, generates at most TETO_PREVIAS_POR_RODADA (8) per round", async () => {
    expect(TETO_PREVIAS_POR_RODADA).toBe(8);
    const vinte = Array.from({ length: 20 }, (_, i) => cand(`c${i}`));
    const { pool, sqls } = mount({ candidatos: { [C1]: vinte } });
    const r = await run(pool);
    expect(mocks.gerar).toHaveBeenCalledTimes(8);
    expect(r.previas).toBe(8);
    expect(gravacoes(sqls)).toHaveLength(8);
  });

  it("The round limit belongs to the organization, not each campaign", async () => {
    const five = (p: string) => Array.from({ length: 5 }, (_, i) => cand(`${p}${i}`));
    const { pool } = mount({
      campanhas: [
        { id: C1, config: CONFIG },
        { id: C2, config: CONFIG },
      ],
      candidatos: { [C1]: five("a"), [C2]: five("b") },
    });
    await run(pool);
    expect(mocks.gerar).toHaveBeenCalledTimes(8);
  });

  it("At most 3 in parallel", async () => {
    let voando = 0;
    let peak = 0;
    mocks.gerar.mockImplementation(async () => {
      voando++;
      peak = Math.max(peak, voando);
      await new Promise((r) => setTimeout(r, 15));
      voando--;
      return {
        ok: true,
        texto: "x",
        previa: { texto: "x", baseada_em: "k", gerada_em: "t", agente_id: AGENT },
        estrategia: {},
        score: { valor: 1, motivo: "m" },
      };
    });
    const { pool } = mount({
      candidatos: { [C1]: Array.from({ length: 8 }, (_, i) => cand(`p${i}`)) },
    });
    await run(pool);
    expect(peak).toBe(3);
    expect(mocks.gerar).toHaveBeenCalledTimes(8);
  });

  it("Expired deadline performs no checks or generation", async () => {
    const { pool } = mount({ candidatos: { [C1]: [cand("a")] } });
    const r = await run(pool, Date.now() - 1);
    expect(mocks.gerar).not.toHaveBeenCalled();
    expect(r.previas).toBe(0);
  });

  it("Deadline expiring mid-round stops after the current batch of 3, not all 8", async () => {
    mocks.gerar.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 120));
      return {
        ok: true,
        texto: "x",
        previa: { texto: "x", baseada_em: "k", gerada_em: "t", agente_id: AGENT },
        estrategia: {},
        score: { valor: 1, motivo: "m" },
      };
    });
    const { pool } = mount({
      candidatos: { [C1]: Array.from({ length: 10 }, (_, i) => cand(`q${i}`)) },
    });
    await run(pool, Date.now() + 60);
    expect(mocks.gerar).toHaveBeenCalledTimes(3);
  });

  it("Site checks respect the 30-per-round cap across campaigns", async () => {
    mocks.enriquecer.mockResolvedValueOnce({ enriquecidos: 25, classes: {} });
    mocks.enriquecer.mockResolvedValueOnce({ enriquecidos: 5, classes: {} });
    const { pool } = mount({
      campanhas: [
        { id: C1, config: CONFIG },
        { id: C2, config: CONFIG },
        { id: "11111111-1111-4111-8111-111111111113", config: CONFIG },
      ],
    });
    await run(pool);
    expect(mocks.enriquecer).toHaveBeenCalledTimes(2);
    expect(mocks.enriquecer.mock.calls[0]![5]).toBe(30);
    expect(mocks.enriquecer.mock.calls[1]![5]).toBe(5);
  });
});

describe("D) Dedicated lock, never the organization lock", () => {
  it("Unavailable lock skips without work queries or model calls", async () => {
    const { pool, client } = mount({ trava: false, candidatos: { [C1]: [cand("a")] } });
    const r = await run(pool);
    expect(r).toEqual({ whatsapp: 0, sites: 0, previas: 0, pulou: true });
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(String(client.query.mock.calls[0]![0])).toContain("pg_try_advisory_lock");
    expect(mocks.gerar).not.toHaveBeenCalled();
    expect(mocks.enriquecer).not.toHaveBeenCalled();
    expect(pool.query).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("The key DIFFERS from withProspectingLock's prospecting organization key", async () => {
    const { pool, client } = mount();
    await run(pool);
    const attempt = client.query.mock.calls.find((c) => String(c[0]).includes("pg_try_advisory_lock"))!;
    expect(attempt[1]).toEqual([`prospecting:${ORG}:preparo`]);
    expect(attempt[1]).not.toEqual([`prospecting:${ORG}`]);
  });

  it("Never calls withProspectingLock", async () => {
    const { pool } = mount({ candidatos: { [C1]: [cand("a")] } });
    await run(pool);
    expect(mocks.withLock).not.toHaveBeenCalled();
  });

  it("Releases the same lock and connection on success", async () => {
    const { pool, client } = mount();
    await run(pool);
    const loose = client.query.mock.calls.find((c) => String(c[0]).includes("pg_advisory_unlock"));
    expect(loose?.[1]).toEqual([`prospecting:${ORG}:preparo`]);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(undefined);
  });

  it("Releases the lock even when work throws without crashing the caller", async () => {
    mocks.enriquecer.mockRejectedValue(new Error("rede caiu"));
    const { pool, client } = mount({ candidatos: { [C1]: [cand("a")] } });
    const r = await run(pool);
    expect(r.pulou).toBe(false);
    const loose = client.query.mock.calls.find((c) => String(c[0]).includes("pg_advisory_unlock"));
    expect(loose).toBeTruthy();
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(mocks.error).toHaveBeenCalled();
  });

  it("A mid-work query failure also releases the lock", async () => {
    const { pool, client } = mount({ falhaNaCampanhas: new Error("banco fora") });
    await expect(run(pool)).resolves.toMatchObject({ pulou: false, previas: 0 });
    expect(
      client.query.mock.calls.some((c) => String(c[0]).includes("pg_advisory_unlock")),
    ).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("Failed unlock discards the connection through error release instead of reusing it", async () => {
    const { pool, client } = mount({ falhaNoUnlock: new Error("unlock falhou") });
    await run(pool);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]![0]).toBeInstanceOf(Error);
  });
});

describe("E) AI failure for one candidate", () => {
  it("Does not block others or repeat the candidate within the round; logs omit text", async () => {
    mocks.gerar.mockImplementation(async (_p: unknown, _o: string, rowLocal: { id: string }) => {
      if (rowLocal.id === "ruim-throw") throw new Error("gateway 500");
      if (rowLocal.id === "ruim-vazio") return { ok: false, motivo: "ia_falhou", detalhe: "vazio" };
      return {
        ok: true,
        texto: SECRET,
        previa: { texto: SECRET, baseada_em: "k", gerada_em: "t", agente_id: AGENT },
        estrategia: {},
        score: { valor: 1, motivo: "m" },
      };
    });
    const { pool, sqls } = mount({
      candidatos: {
        [C1]: [cand("ok-1"), cand("ruim-throw"), cand("ruim-vazio"), cand("ok-2")],
      },
    });
    const r = await run(pool);
    expect(r.previas).toBe(2);
    expect(gravacoes(sqls).map((g) => g.params[2]).sort()).toEqual(["ok-1", "ok-2"]);
    const ids = generatedIds();
    expect(new Set(ids).size).toBe(ids.length);
    expect(mocks.warn).toHaveBeenCalled();
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain(SECRET);
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain(SECRET);
  });

  it("Three round failures stop generation to avoid a per-minute cost loop", async () => {
    mocks.gerar.mockRejectedValue(new Error("gateway fora"));
    const { pool } = mount({
      candidatos: { [C1]: Array.from({ length: 8 }, (_, i) => cand(`f${i}`)) },
    });
    const r = await run(pool);
    expect(mocks.gerar).toHaveBeenCalledTimes(3);
    expect(r.previas).toBe(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("Failed preview writes do not abort other previews", async () => {
    const { pool, client } = mount({ candidatos: { [C1]: [cand("a"), cand("b")] } });
    const original = client.query.getMockImplementation()!;
    client.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.startsWith("update prospecting_candidates") && params?.[2] === "a")
        throw new Error("gravação falhou");
      return original(sql, params);
    });
    const r = await run(pool);
    expect(r.previas).toBe(1);
  });
});

describe("F) prospecting.previews_generated audit", () => {
  it("Audits once per effective round without text", async () => {
    const { pool } = mount({
      campanhas: [
        { id: C1, config: CONFIG },
        { id: C2, config: CONFIG },
      ],
      candidatos: { [C1]: [cand("a"), cand("b")], [C2]: [cand("c")] },
    });
    await run(pool);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    const arg = mocks.audit.mock.calls[0]![0] as {
      action: string;
      organizationId: string;
      metadata: Record<string, unknown>;
    };
    expect(arg.action).toBe("prospecting.previews_generated");
    expect(arg.organizationId).toBe(ORG);
    expect(arg.metadata).toMatchObject({
      geradas: 3,
      campaign_ids: [C1, C2],
      por_campanha: { [C1]: 2, [C2]: 1 },
    });
    expect(JSON.stringify(arg)).not.toContain(SECRET);
  });

  it("A round generating no previews does not audit", async () => {
    const { pool } = mount({ candidatos: { [C1]: [] } });
    await run(pool);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("A skipped round because another tick is preparing does not audit", async () => {
    const { pool } = mount({ trava: false });
    await run(pool);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("Step 0 — WhatsApp precedes site and preview (whatsapp.ts)", () => {
  const runWith = (pool: unknown, queryWhatsapp: unknown, enabled = true) =>
    prepararCandidatos(pool as never, {} as never, ORG, "req-1", Date.now() + 60_000, {
      conferirWhatsapp: async () => enabled,
      consultaWhatsapp: queryWhatsapp as never,
      dormir: async () => {},
    });

  it("Disabled conferir_whatsapp module performs no queries and preserves preparation", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [cand("w1", { phone: "+5511987650001" })] } });
    const queryLocal = vi.fn(async () => async () => true);
    const r = await runWith(pool, queryLocal, false);
    expect(queryLocal).not.toHaveBeenCalled();
    expect(r.whatsapp).toBe(0);
    expect(sqls.some((s) => s.sql.includes("'whatsapp'"))).toBe(false);
    expect(r.previas).toBe(1);
  });

  it("Checks through the CAMPAIGN connection, saves verdicts, then checks sites", async () => {
    const { pool, sqls } = mount({
      candidatos: { [C1]: [cand("w1", { phone: "+5511987650001" }), cand("w2", { phone: "+551130000002" })] },
    });
    const order: string[] = [];
    const queryLocal2 = vi.fn(async (_db: unknown, _org: string, channel: string | null) => {
      order.push(`consulta:${channel}`);
      return async (tel: string) => tel.startsWith("+55119");
    });
    mocks.enriquecer.mockImplementation(async () => {
      order.push("sites");
      return { enriquecidos: 0, classes: {} };
    });
    const r = await runWith(pool, queryLocal2);
    expect(r.whatsapp).toBe(2);
    expect(order[0]).toBe(`consulta:${CONFIG.channel_session_id}`);
    expect(order.indexOf("sites")).toBeGreaterThan(0);
    const wa = sqls.filter((s) => s.sql.startsWith("update prospecting_candidates") && s.sql.includes("'whatsapp'"));
    expect(wa.map((s) => [s.params[1], s.params[3]])).toEqual([
      ["w1", true],
      ["w2", false],
    ]);
  });

  it("Without a capable connection, performs no checks and preserves preparation", async () => {
    const { pool, sqls } = mount({ candidatos: { [C1]: [cand("w1", { phone: "+5511987650001" })] } });
    const r = await runWith(pool, async () => null);
    expect(r.whatsapp).toBe(0);
    expect(sqls.some((s) => s.sql.includes("'whatsapp'"))).toBe(false);
    expect(r.previas).toBe(1);
  });
});
