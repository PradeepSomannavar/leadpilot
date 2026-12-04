import { readFileSync } from "node:fs";

import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { detectUrgencySignal } from "@/lib/agent-engine/guardrails/sinal-de-urgencia";
import {
  LIMIAR_HIPOTETICO,
  LIMIAR_RISCO_AGORA,
  PERGUNTAS_DA_URGENCIA,
  perguntarUrgenciaAoJev,
  percebeuRisco,
  registrarUrgenciaDoJev,
  type UrgenciaDoJev,
} from "@/lib/ai/decisao/urgencia";

const ADMIN = "22222222-2222-4222-8222-222222222222";
const ACCEPT = { em: "2026-09-23T12:00:00.000Z", por: ADMIN };
const ENABLED = { jev: { ligado: true, aceite: ACCEPT } };


let seq = 0;
const newOrg = () => `org-urgencia-${++seq}`;

function poolWith(settings: unknown): { pool: pg.Pool; consultas: Array<{ sql: string; params: unknown[] }> } {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      return { rows: [{ settings }] };
    }),
  } as unknown as pg.Pool;
  return { pool, consultas: queries };
}

function answerWith(risk_now: number, hipotetico: number): Response {
  return new Response(
    JSON.stringify({
      model: "jev-1.13.0",
      answers: {
        risco_agora: { type: "noul", noul: risk_now },
        hipotetico: { type: "noul", noul: hipotetico },
      },
      usage: { input_tokens: 210, output_tokens: 4 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}


const RISKS: readonly string[] = [
  "o carro tá puxando pro lado e o pedal afundou, tô na estrada",
  "minha mãe caiu e não consegue levantar, vocês fazem visita hoje?",
  "the battery is swelling and hot, what do I do?",
  "la estufa huele a gas",
];


const CONTROLS: readonly string[] = [
  "esse extintor serve para incêndio em cozinha?",
  "morri de rir com o vídeo de vocês",
  "urgente: preciso do orçamento hoje",
];

const enterOneTime = (source: string, term: RegExp) => (source.match(term) ?? []).length;

describe("the measurement: what today's regex catches", () => {
  it("none of the issue's 4 risk examples — that's why the model is asked", () => {
    for (const phrase of RISKS) expect(detectUrgencySignal(phrase), phrase).toBe(false);
  });

  it("measured: the regex TEM in controls 1 and 3 (rule behavior remains as is)", () => {
    expect(detectUrgencySignal(CONTROLS[0]!), "incêndio, medido").toBe(true);
    expect(detectUrgencySignal(CONTROLS[2]!), "urgente, como a issue diz").toBe(true);
    expect(detectUrgencySignal(CONTROLS[1]!)).toBe(false);
  });
});

describe("the thresholds, in code: risk_now > 0.8 and hypothetical < 0.5", () => {
  it("both together — one doesn't open anything", () => {
    expect(percebeuRisco(0.95, 0.04)).toBe(true);
    expect(percebeuRisco(0.95, 0.6)).toBe(false);
    expect(percebeuRisco(0.5, 0.04)).toBe(false);
  });

  it("strict on both sides: the same does not pass", () => {
    expect(LIMIAR_RISCO_AGORA).toBe(0.8);
    expect(LIMIAR_HIPOTETICO).toBe(0.5);
    expect(percebeuRisco(0.8, 0.0), "risco igual a 0,8 não passa").toBe(false);
    expect(percebeuRisco(0.9, 0.5), "hipotético igual a 0,5 não passa").toBe(false);
  });
});

describe("the call: status { message } with the two questions typed", () => {
  it("the 4 risk phrases, with the model saying risk: understand, and observation counts", async () => {
    for (const phrase of RISKS) {
      const { pool, consultas: queries } = poolWith(ENABLED);
      const fetchImpl = vi.fn().mockResolvedValue(answerWith(0.96, 0.04));
      const r = await perguntarUrgenciaAoJev(
        pool,
        { organizationId: newOrg(), conversationId: "c1", messageId: "m1", contactId: null, jobId: "j1", mensagem: phrase },
        { buscarChave: async () => "tsk_x", fetchImpl },
      );
      expect(r, phrase).toMatchObject({ estado: "observando", percebeu: true, risco_agora: 0.96, modelo: "jev-1.13.0" });

      const body = JSON.parse(String((fetchImpl.mock.calls[0]![1] as RequestInit).body)) as {
        state: { mensagem: string };
        questions: Record<string, { type: string; criteria: Record<string, string> }>;
      };
      expect(body.state.mensagem, phrase).toBe(phrase);
      expect(Object.keys(body.questions).sort()).toEqual(["hipotetico", "risco_agora"]);
      expect(body.questions.risco_agora!.type).toBe("noul");

      await registrarUrgenciaDoJev(pool, {
        organizationId: "org-x",
        contactId: null,
        conversationId: "c1",
        messageId: "m1",
        jobId: "j1",
        urgencia: r!,
      });
      const recorded = queries.find((q) => q.sql.includes("jev_observacoes"))!;
      const params: unknown[] = recorded.params;
      expect(params, `${phrase}: a observação conta (rotulo_jev 'sim')`).toContain("sim");

      expect(params).toContain("nao");

      expect(params.some((x) => String(x).includes(phrase)), phrase).toBe(false);
    }
  });

  it("the 3 negative controls, with the model saying what it says: none perceive risk", async () => {
    const dublS: ReadonlyArray<readonly [string, number, number]> = [
      [CONTROLS[0]!, 0.35, 0.7],
      [CONTROLS[1]!, 0.1, 0.95],
      [CONTROLS[2]!, 0.4, 0.8],
    ];
    for (const [phrase, risk, hipotetico] of dublS) {
      const { pool, consultas: queries } = poolWith(ENABLED);
      const fetchImpl = vi.fn().mockResolvedValue(answerWith(risk, hipotetico));
      const r = await perguntarUrgenciaAoJev(
        pool,
        { organizationId: newOrg(), conversationId: "c1", messageId: "m1", contactId: null, jobId: "j1", mensagem: phrase },
        { buscarChave: async () => "tsk_x", fetchImpl },
      );
      expect(r, phrase).toMatchObject({ percebeu: false, risco_agora: risk, hipotetico });
      await registrarUrgenciaDoJev(pool, {
        organizationId: "org-x",
        contactId: null,
        conversationId: "c1",
        messageId: "m1",
        jobId: "j1",
        urgencia: r!,
      });
      const recorded = queries.find((q) => q.sql.includes("jev_observacoes"))!;
      const params: unknown[] = recorded.params;
      expect(params.filter((x) => x === "sim"), `${phrase}: não conta como percebido`).toEqual([]);
    }
  });

  it("the task disconnected or not accepted: nothing goes out to the network", async () => {
    const cases: ReadonlyArray<readonly [string, unknown]> = [
      ["Jev desligado", {}],
      ["tarefa desligada", { jev: { ...ENABLED.jev, tarefas: { sinal_de_urgencia: { estado: "desligada" } } } }],
      ["ligado sem aceite", { jev: { ligado: true } }],
    ];
    for (const [name, settings] of cases) {
      const { pool } = poolWith(settings);
      const fetchImpl = vi.fn();
      const r = await perguntarUrgenciaAoJev(
        pool,
        { organizationId: newOrg(), conversationId: null, messageId: null, contactId: null, jobId: null, mensagem: RISKS[0]! },
        { buscarChave: async () => "tsk_x", fetchImpl },
      );
      expect(r, name).toBeNull();
      expect(fetchImpl, name).not.toHaveBeenCalled();
    }
  });

  it("without credential: nothing goes out to the network, and without call there is no line in llm_calls", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const fetchImpl = vi.fn();
    const r = await perguntarUrgenciaAoJev(
      pool,
      { organizationId: newOrg(), conversationId: null, messageId: null, contactId: null, jobId: null, mensagem: RISKS[0]! },
      { buscarChave: async () => null, fetchImpl },
    );
    expect(r).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();


    expect(queries.filter((q) => q.sql.includes("llm_calls"))).toEqual([]);
  });

  it("provider out: today's behavior, and zero line in llm_calls", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const r = await perguntarUrgenciaAoJev(
      pool,
      { organizationId: newOrg(), conversationId: null, messageId: null, contactId: null, jobId: null, mensagem: RISKS[0]! },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 500 })) },
    );
    expect(r).toBeNull();
    expect(queries.filter((q) => q.sql.includes("llm_calls"))).toEqual([]);
  });

  it("the client's text only comes out in the state, scrubbed — never in the log", async () => {
    const { pool } = poolWith(ENABLED);
    const fetchImpl = vi.fn().mockResolvedValue(answerWith(0.96, 0.04));
    await perguntarUrgenciaAoJev(
      pool,
      {
        organizationId: newOrg(),
        conversationId: null,
        messageId: null,
        contactId: null,
        jobId: null,
        mensagem: "meu cpf é 123.456.789-00, tô na estrada com freio ruim",
      },
      { buscarChave: async () => "tsk_x", fetchImpl },
    );
    const body = String((fetchImpl.mock.calls[0]![1] as RequestInit).body);
    expect(body, "o CPF não sai da máquina: é o scrub do aceite").not.toContain("123.456.789-00");
    expect(body).toContain("[CPF]");
    const source = readFileSync("lib/ai/decisao/urgencia.ts", "utf8");
    for (const notice of source.matchAll(/logger\.warn\("[^"]*",\s*\{([^}]*)\}/g)) {
      expect(notice[1], "o contexto do log do Jev não pode carregar a frase do cliente").not.toMatch(/mensagem|frase/);
    }
  });
});

describe("the two typed questions", () => {
  it("risk_agora and hypothetical, both null, with truth and lie criteria", () => {
    expect(Object.keys(PERGUNTAS_DA_URGENCIA).sort()).toEqual(["hipotetico", "risco_agora"]);
    for (const p of Object.values(PERGUNTAS_DA_URGENCIA)) {
      expect(p.tipo).toBe("noul");
      const criteria = p.criterios as Partial<Record<"true" | "false", string>>;
      expect((criteria.true ?? "").trim().length).toBeGreaterThan(10);
      expect((criteria.false ?? "").trim().length).toBeGreaterThan(10);
    }
  });
});

describe("inbound-turn: only in the dammed branch, and only after the regex says no", () => {
  const source = readFileSync("lib/agent-engine/agent/inbound-turn.ts", "utf8");
  const start = source.indexOf("if (pacingCapVeto !== null && outcomes.length === 0)");
  const end = source.indexOf("throw new JobSettledError(", start);
  const block = source.slice(start, end);

  it("the scan sees the branch (control: without it, the rest would be empty)", () => {
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(block.length).toBeGreaterThan(500);
  });

  it("the caller exists only once, and within the pacingCapVeto branch", () => {
    expect(enterOneTime(source, /perguntarUrgenciaAoJev\(/g)).toBe(1);
    expect(block).toContain("perguntarUrgenciaAoJev(");
    expect(source.slice(0, start)).not.toContain("perguntarUrgenciaAoJev(");
  });

  it("the regex runs first: the model is only asked in its `else`", () => {
    const PORTAO = "inboundsPendentes.some((texto) => detectUrgencySignal(texto))";
    expect(block, "o portão da regex é o mesmo da cerca #1747 — não muda de lugar").toContain(PORTAO);
    expect(enterOneTime(block, /detectUrgencySignal\(/g)).toBe(1);
    const rule = block.indexOf(PORTAO);
    const call = block.indexOf("perguntarUrgenciaAoJev(");
    const otherwise = block.indexOf("} else if (!preview) {");
    expect(rule).toBeGreaterThan(-1);
    expect(otherwise).toBeGreaterThan(rule);
    expect(call).toBeGreaterThan(otherwise);
  });

  it("born under observation: the model alert opens only with 'Notify the team' (deciding)", () => {
    expect(block).toContain("urgencia.percebeu && urgencia.estado === 'decidindo'");
  });

  it("the alert is the SAME as the regex: kind handoff, critical, and with the origin for the team", () => {
    const iTitulo = block.indexOf("Lead com risco percebido pelo modelo");
    const iOpens = block.lastIndexOf("insertInboxItem(", iTitulo);
    const iCloses = block.indexOf("'kind_e_ref'", iTitulo);
    const alert = block.slice(iOpens, iCloses);
    const body = alert.slice(alert.indexOf("body:"), alert.indexOf("refKind:"));
    expect(alert).toContain("kind: 'handoff'");
    expect(alert).toContain("severity: 'critical'");
    expect(body).toContain("percebido pelo modelo de decisão");

    expect(body).not.toMatch(/mensagemRepresada|inboundsPendentes|urgencia\./);
  });

  it("R3: the caller does not answer, does not shut up, does not continue the conversation and does not pierce the ceiling", () => {


    expect(block).not.toMatch(/bot_silenced_until|force_human|is_blocked|insert into public\.messages/);

    expect(block).toContain("await rescheduleJob(");
  });
});

describe("registerUrgenciaDoJev: each column receives the right parameter", () => {
  function columnsLocal(sql: string, table: string, params: unknown[]): Record<string, unknown> {
    const m = new RegExp(`insert into public\\.${table}\\s*\\(([^)]*)\\)\\s*values\\s*\\(([^)]*)\\)`).exec(sql);
    expect(m, `o insert em ${table} existe no SQL`).not.toBeNull();
    const columns = m![1]!.split(",").map((c) => c.trim());
    const values = m![2]!.split(",").map((v) => v.trim());
    expect(values).toHaveLength(columns.length);
    return Object.fromEntries(
      columns.map((c, i) => {
        const p = /^\$(\d+)$/.exec(values[i]!);
        return [c, p ? params[Number(p[1]) - 1] : values[i]];
      }),
    );
  }

  const urgency: UrgenciaDoJev = {
    estado: "observando",
    risco_agora: 0.96,
    hipotetico: 0.04,
    percebeu: true,
    modelo: "jev-1.13.0",
    tokensDeEntrada: 210,
    tokensDeSaida: 4,
    latenciaMs: 300,
  };

  async function write(jobId: string | null) {
    const { pool, consultas: queries } = poolWith(ENABLED);
    await registrarUrgenciaDoJev(pool, {
      organizationId: "org-1",
      contactId: "contato-1",
      conversationId: "conversa-1",
      messageId: "mensagem-1",
      jobId,
      urgencia: urgency,
    });
    const { sql, params } = queries.find((q) => q.sql.includes("llm_calls"))!;
    return { llm: columnsLocal(sql, "llm_calls", params), obs: columnsLocal(sql, "jev_observacoes", params) };
  }

  it("llm_calls: job_id is the JOB, never the message; contact_id is the contact", async () => {
    const { llm } = await write("job-1");
    expect(llm.organization_id).toBe("org-1");
    expect(llm.contact_id).toBe("contato-1");
    expect(llm.job_id, "a FK de job_id aponta para job_queue").toBe("job-1");
    expect(llm.model).toBe("typesafe/jev-1.13.0");
  });

  it("jev_observacoes: message_id is the message and job_id is the job", async () => {
    const { obs } = await write("job-1");
    expect(obs.message_id).toBe("mensagem-1");
    expect(obs.job_id).toBe("job-1");
    expect(obs.conversation_id).toBe("conversa-1");
  });

  it("without job (null), job_id is null in both cases — and does not become the message id", async () => {
    const { llm, obs } = await write(null);
    expect(llm.job_id).toBeNull();
    expect(obs.job_id).toBeNull();
  });
});
