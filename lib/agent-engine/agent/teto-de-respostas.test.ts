import fs from "node:fs";
import path from "node:path";

import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import {
  CODIGO_DO_TETO_DE_RESPOSTAS,
  JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
  TETO_DE_RESPOSTAS_PADRAO,
  TITULO_DO_AVISO_DO_TETO_DE_RESPOSTAS,
  avisarEquipeDoTetoDeRespostas,
  carregarRespostasDaConversa,
  contarRespostasAutomaticas,
  knobsDoTetoDeRespostas,
  tetoDeRespostasGate,
} from "@/lib/agent-engine/agent/teto-de-respostas";
import { BEFORE_SEND_GATES, runBeforeSend } from "@/lib/agent-engine/guardrails/before-send";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const ORG = "00000000-0000-4000-8000-000000000001";
const CONVERSATION = "00000000-0000-4000-8000-0000000000a1";
const CONVERSATION_B = "00000000-0000-4000-8000-0000000000b2";
const LEAD = "00000000-0000-4000-8000-000000000002";
const JOB = "00000000-0000-4000-8000-000000000003";
const CHANNEL = "00000000-0000-4000-8000-000000000004";


interface LinhaDeMensagem {
  organizationId: string;
  conversationId: string;
  direction: string;
  sentVia: string;
  status: string;
  sentAt: Date;
}

function replyFromAi(conversationId: string, sentAt: Date): LinhaDeMensagem {
  return {
    organizationId: ORG,
    conversationId,
    direction: "outbound",
    sentVia: "ai",
    status: "sent",
    sentAt,
  };
}

function harness(options: {
  linhas: LinhaDeMensagem[];
  falharContagem?: boolean;

  maisAntigaComoTexto?: boolean;
}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const rowsLocal = options.linhas;

  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (sql.includes("count(*)::int as na_janela")) {
        if (options.falharContagem === true) throw new Error('relation "messages" does not exist');
        const [organizationId, conversationId, since] = params as [string, string, Date];
        const inside = rowsLocal.filter(
          (l) =>
            l.organizationId === organizationId &&
            l.conversationId === conversationId &&
            l.direction === "outbound" &&
            l.sentVia === "ai" &&
            l.status !== "failed" &&
            l.sentAt.getTime() >= new Date(since).getTime(),
        );
        const moreOldest =
          inside.length === 0
            ? null
            : new Date(Math.min(...inside.map((l) => l.sentAt.getTime())));
        return {
          rows: [
            {
              na_janela: inside.length,
              mais_antiga:
                moreOldest !== null && options.maisAntigaComoTexto === true
                  ? moreOldest.toISOString()
                  : moreOldest,
            },
          ],
        };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };

  const pool = {
    connect: vi.fn(async () => client),
    query: vi.fn(async () => ({ rows: [{ id: "trace-1" }] })),
  } as unknown as pg.Pool;

  return { pool, client, consultas: queries, linhas: rowsLocal };
}

function loggerFake(): Logger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;
}

function triesSend(
  b: ReturnType<typeof harness>,
  input: {
    conversationId?: string;
    now: Date;
    armado?: boolean;
    knobs?: { porConversa: number; janelaMinutos: number };
  },
): ReturnType<typeof runBeforeSend> {
  return runBeforeSend({
    pool: b.pool,
    log: loggerFake(),
    tenantId: ORG,
    leadId: LEAD,
    jobId: JOB,
    channelSessionId: CHANNEL,
    body: "Claro! Qual o melhor horário para você?",
    optedOutThisTurn: false,
    crmDailyLimit: null,
    resposta: true,
    now: input.now,
    rng: () => 0,
    sleep: async () => {},
    ...(input.armado === false
      ? {}
      : {
          tetoDeRespostas: {
            conversationId: input.conversationId ?? CONVERSATION,
            ...knobsDoTetoDeRespostas(input.knobs),
          },
        }),
    send: async () => ({ kind: "sent", idempotencyKey: "k", messageId: "m" }),
  });
}

const START = new Date("2026-11-10T13:00:00Z");

describe("N+2 consecutive replies in the window stop at N", () => {
  it("sends N and vetoes the next 2 with readable code and durable record", async () => {
    const b = harness({ linhas: [] });
    const outcomes: string[] = [];

    for (let i = 0; i < TETO_DE_RESPOSTAS_PADRAO + 2; i += 1) {
      const now = new Date(START.getTime() + i * 30_000);
      const r = await triesSend(b, { now });
      outcomes.push(r.status === "sent" ? "sent" : r.code);

      if (r.status === "sent") b.linhas.push(replyFromAi(CONVERSATION, now));
    }

    expect(outcomes).toEqual([
      ...Array.from({ length: TETO_DE_RESPOSTAS_PADRAO }, () => "sent"),
      CODIGO_DO_TETO_DE_RESPOSTAS,
      CODIGO_DO_TETO_DE_RESPOSTAS,
    ]);
  });

  it("veto is RECORDED: veto trace row and insert in before_send_traces", async () => {
    const b = harness({
      linhas: Array.from({ length: TETO_DE_RESPOSTAS_PADRAO }, (_, i) =>
        replyFromAi(CONVERSATION, new Date(START.getTime() - (i + 1) * 60_000)),
      ),
    });

    const r = await triesSend(b, { now: START });

    expect(r.status).toBe("vetoed");
    if (r.status !== "vetoed") throw new Error("inalcançável");
    expect(r.gate).toBe("teto_de_respostas");
    expect(r.code).toBe(CODIGO_DO_TETO_DE_RESPOSTAS);

    expect(r.message).toContain(`${TETO_DE_RESPOSTAS_PADRAO} resposta(s)`);
    expect(r.message).toContain("60 min");
    expect(r.message).toMatch(/Encerre o turno/);

    expect(r.trace).toContainEqual({
      gate: "teto_de_respostas",
      verdict: "veto",
      code: CODIGO_DO_TETO_DE_RESPOSTAS,
      detail: { na_janela: TETO_DE_RESPOSTAS_PADRAO, teto: TETO_DE_RESPOSTAS_PADRAO, janela_minutos: 60 },
    });

    const inserts = (b.pool.query as unknown as ReturnType<typeof vi.fn>).mock.calls.filter((c) =>
      /insert into before_send_traces/.test(String(c[0])),
    );
    expect(inserts.length, "nenhum insert em before_send_traces").toBeGreaterThan(0);
    expect(String(inserts[0]?.[1])).toContain(CODIGO_DO_TETO_DE_RESPOSTAS);
  });

  it("immediately below the cap nothing changes; reply N still sends", async () => {
    const b = harness({
      linhas: Array.from({ length: TETO_DE_RESPOSTAS_PADRAO - 1 }, (_, i) =>
        replyFromAi(CONVERSATION, new Date(START.getTime() - (i + 1) * 60_000)),
      ),
    });
    const r = await triesSend(b, { now: START });
    expect(r.status).toBe("sent");
  });
});

describe("count is PER CONVERSATION, not per contact or number", () => {
  it("different conversations do not inherit counts", async () => {

    const b = harness({
      linhas: Array.from({ length: TETO_DE_RESPOSTAS_PADRAO + 5 }, (_, i) =>
        replyFromAi(CONVERSATION, new Date(START.getTime() - (i + 1) * 30_000)),
      ),
    });

    const inValue = await triesSend(b, { now: START, conversationId: CONVERSATION });
    const inB = await triesSend(b, { now: START, conversationId: CONVERSATION_B });

    expect(inValue.status).toBe("vetoed");
    expect(inB.status).toBe("sent");
  });

  it("query filters conversation, AI authorship and failed sends", async () => {


    const b = harness({ linhas: [] });
    await triesSend(b, { now: START });

    const count = b.consultas.find((c) => c.sql.includes("count(*)::int as na_janela"));
    expect(count, "a cadeia não consultou a contagem").toBeDefined();
    const sql = count?.sql ?? "";
    expect(sql).toMatch(/conversation_id = \$2/);
    expect(sql).toMatch(/direction = 'outbound'/);
    expect(sql).toMatch(/sent_via = 'ai'/);
    expect(sql).toMatch(/status <> 'failed'/);
    expect(sql).toMatch(/sent_at >= \$3/);

    expect(new Date(count?.params[2] as Date).toISOString()).toBe(
      new Date(START.getTime() - JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO * 60_000).toISOString(),
    );
  });
});

describe("sliding window: once expired, the conversation can reply again", () => {
  it("messages outside the window do not count", async () => {

    const b = harness({
      linhas: Array.from({ length: TETO_DE_RESPOSTAS_PADRAO }, (_, i) =>
        replyFromAi(CONVERSATION, new Date(START.getTime() - 120 * 60_000 - i * 1000)),
      ),
    });
    expect((await triesSend(b, { now: START })).status).toBe("sent");
  });

  it("after window expiry, saturated conversations pass again", async () => {
    const b = harness({
      linhas: Array.from({ length: TETO_DE_RESPOSTAS_PADRAO }, (_, i) =>
        replyFromAi(CONVERSATION, new Date(START.getTime() - (i + 1) * 60_000)),
      ),
    });
    const nowLocal = await triesSend(b, { now: START });
    const after = await triesSend(b, {
      now: new Date(START.getTime() + 61 * 60_000),
    });
    expect(nowLocal.status).toBe("vetoed");
    expect(after.status).toBe("sent");
  });

  it("veto states WHEN the count will fit again", async () => {
    const b = harness({
      linhas: [
        replyFromAi(CONVERSATION, new Date(START.getTime() - 50 * 60_000)),
        replyFromAi(CONVERSATION, new Date(START.getTime() - 10 * 60_000)),
      ],
    });
    const r = await triesSend(b, { now: START, knobs: { porConversa: 2, janelaMinutos: 60 } });
    expect(r.status).toBe("vetoed");
    if (r.status !== "vetoed") throw new Error("inalcançável");

    expect(r.nextAllowedAt?.toISOString()).toBe(
      new Date(START.getTime() - 50 * 60_000 + 60 * 60_000).toISOString(),
    );
  });

  it("same count when `min(sent_at)` arrives as a PostgREST ISO string", async () => {
    const b = harness({
      linhas: [
        replyFromAi(CONVERSATION, new Date(START.getTime() - 50 * 60_000)),
        replyFromAi(CONVERSATION, new Date(START.getTime() - 10 * 60_000)),
      ],
      maisAntigaComoTexto: true,
    });
    const r = await triesSend(b, { now: START, knobs: { porConversa: 2, janelaMinutos: 60 } });
    expect(r.status).toBe("vetoed");
    if (r.status !== "vetoed") throw new Error("inalcançável");
    expect(r.nextAllowedAt?.toISOString()).toBe(
      new Date(START.getTime() - 50 * 60_000 + 60 * 60_000).toISOString(),
    );
  });
});

describe("gate never throws; broken reads do not crash the turn", () => {
  it("counting absorbs errors and returns null", async () => {
    const db = {
      query: vi.fn(async () => {
        throw new Error('relation "messages" does not exist');
      }),
    };
    await expect(
      contarRespostasAutomaticas(db as unknown as Pick<pg.Pool, "query">, {
        organizationId: ORG,
        conversationId: CONVERSATION,
        now: START,
        janelaMinutos: 60,
      }),
    ).resolves.toBeNull();
  });

  it("real chain: broken database → sends, with trace reporting no check", async () => {
    const b = harness({ linhas: [], falharContagem: true });
    const r = await triesSend(b, { now: START });

    expect(r.status).toBe("sent");
    expect(r.trace).toContainEqual({
      gate: "teto_de_respostas",
      verdict: "skipped",
      code: "nao_conferido",
    });
  });

  it("carregarRespostasDaConversa returns `naJanela: null` instead of crashing", async () => {
    const log = loggerFake();
    const state = await carregarRespostasDaConversa(
      {
        query: async () => {
          throw new Error("timeout");
        },
      } as unknown as Pick<pg.Pool, "query">,
      { organizationId: ORG, armado: { conversationId: CONVERSATION, ...knobsDoTetoDeRespostas(null) }, now: START, log },
    );
    expect(state.naJanela).toBeNull();
    expect(log.warn).toHaveBeenCalled();
  });
});

describe("armed only where the defect originates", () => {
  it("without the field (follow-up, template, approved reply), gate is a no-op", async () => {
    const b = harness({
      linhas: Array.from({ length: 99 }, (_, i) =>
        replyFromAi(CONVERSATION, new Date(START.getTime() - (i + 1) * 1000)),
      ),
    });
    const r = await triesSend(b, { now: START, armado: false });
    expect(r.status).toBe("sent");
    expect(r.trace).toContainEqual({ gate: "teto_de_respostas", verdict: "pass" });

    expect(b.consultas.some((c) => c.sql.includes("count(*)::int as na_janela"))).toBe(false);
  });

  it("global chain places it between window and spinning", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names).toContain(tetoDeRespostasGate.name);
    expect(names.indexOf("teto_de_respostas")).toBe(names.indexOf("messaging_window") + 1);
    expect(names.indexOf("teto_de_respostas")).toBeLessThan(names.indexOf("spinning"));
  });

  it("invalid knobs use the conservative default", () => {
    expect(knobsDoTetoDeRespostas(null)).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    });
    expect(knobsDoTetoDeRespostas({ porConversa: 0, janelaMinutos: -5 })).toEqual({
      porConversa: TETO_DE_RESPOSTAS_PADRAO,
      janelaMinutos: JANELA_DO_TETO_DE_RESPOSTAS_MINUTOS_PADRAO,
    });
    expect(knobsDoTetoDeRespostas({ porConversa: 3.9, janelaMinutos: 15 })).toEqual({
      porConversa: 3,
      janelaMinutos: 15,
    });
  });
});

const SOURCE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);
const SOURCE_FOLLOWUP = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/followup-turn.ts"),
  "utf8",
);

describe("turn cap wiring", () => {
  it("reply-turn send_message ARMS the cap with conversation and knobs", () => {
    const excerpt = SOURCE_INBOUND.slice(
      SOURCE_INBOUND.indexOf("const beforeSendArgs = {"),
      SOURCE_INBOUND.indexOf("let chain = await runBeforeSend(beforeSendArgs)"),
    );
    expect(excerpt.length, "não achei o bloco de args do envio").toBeGreaterThan(100);
    expect(excerpt).toMatch(/tetoDeRespostas:\s*{/);
    expect(excerpt).toMatch(/conversationId:\s*input\.conversationId/);
    expect(excerpt).toMatch(/knobsDoTetoDeRespostas\(deps\.knobs\.tetoDeRespostas\)/);

    expect(excerpt).toMatch(/eResposta && !preview/);
  });

  it("send_message cap veto NOTIFIES the team in Central outside preview", () => {
    const i = SOURCE_INBOUND.indexOf("chain.code === CODIGO_DO_TETO_DE_RESPOSTAS && !preview");
    expect(i, "o turno não reage ao veto do teto").toBeGreaterThan(0);
    const excerptLocal = SOURCE_INBOUND.slice(i, i + 400);
    expect(excerptLocal).toMatch(/await avisarEquipeDoTetoDeRespostas\(pool,/);
    expect(excerptLocal).toMatch(/conversationId:\s*input\.conversationId/);
  });

  it("deterministic follow-up does NOT arm it; no inbound message there", () => {
    expect(SOURCE_FOLLOWUP).not.toMatch(/tetoDeRespostas/);
  });
});

function centralFake(optionsLocal: { quebrada?: boolean } = {}) {
  const open: { org: string; kind: string; refKind: string; refId: string; title: string }[] = [];
  const queriesLocal: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      queriesLocal.push({ sql, params });
      if (optionsLocal.quebrada === true) throw new Error("connection terminated");
      const [org, kind, , title, , refKind, refId, byRef, byTitle] = params as [
        string, string, string, string, string, string, string, boolean, boolean,
      ];
      const exists = open.some(
        (a) =>
          a.org === org &&
          a.kind === kind &&
          (!byRef || (a.refKind === refKind && a.refId === refId)) &&
          (!byTitle || a.title === title),
      );
      if (exists) return { rows: [] };
      open.push({ org, kind, refKind, refId, title });
      return { rows: [{ id: `aviso-${open.length}` }] };
    }),
  } as unknown as Pick<pg.Pool, "query">;
  return { db, abertos: open, consultas: queriesLocal };
}

describe("hitting the cap notifies the team once per conversation", () => {
  const notify = (db: Pick<pg.Pool, "query">, conversationId: string, log?: Logger) =>
    avisarEquipeDoTetoDeRespostas(db, {
      organizationId: ORG,
      conversationId,
      ...knobsDoTetoDeRespostas(null),
      ...(log ? { log } : {}),
    });

  it("records 'other' with conversation ref, fixed title and kind+ref+title dedupe", async () => {
    const c = centralFake();
    await notify(c.db, CONVERSATION);
    expect(c.abertos).toEqual([
      {
        org: ORG,
        kind: "other",
        refKind: "conversation",
        refId: CONVERSATION,
        title: TITULO_DO_AVISO_DO_TETO_DE_RESPOSTAS,
      },
    ]);
    expect(c.consultas).toHaveLength(1);
    const { sql, params } = c.consultas[0]!;
    expect(sql).toMatch(/where not exists/);

    expect(params.slice(7)).toEqual([true, true]);
    expect(params[4]).toContain(`${TETO_DE_RESPOSTAS_PADRAO} respostas`);
  });

  it("second veto in the same conversation does not duplicate; another conversation opens its own", async () => {
    const c = centralFake();
    await notify(c.db, CONVERSATION);
    await notify(c.db, CONVERSATION);
    expect(c.abertos).toHaveLength(1);
    await notify(c.db, CONVERSATION_B);
    expect(c.abertos.map((a) => a.refId)).toEqual([CONVERSATION, CONVERSATION_B]);
  });

  it("broken database does not throw; logs and continues", async () => {
    const c = centralFake({ quebrada: true });
    const log = loggerFake();
    await expect(notify(c.db, CONVERSATION, log)).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
  });
});
