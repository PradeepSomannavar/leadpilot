
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { consultarJevNoFollowup, perguntaDoFollowup, type EntradaDoFollowup } from "@/lib/ai/decisao/followup";
import { SAIDAS_NO_MAXIMO, TAREFA_DO_FOLLOWUP } from "@/lib/ai/decisao/tarefas";

const ADMIN = "22222222-2222-4222-8222-222222222222";
const CONSENT = { em: "2026-09-23T12:00:00.000Z", por: ADMIN };
const ENABLED = { jev: { ligado: true, aceite: CONSENT } };
const CLASSES = ["quer", "não quer", "depois"];
const MESSAGE = "quero sim, me liga no 11 98765-4321";


let seq = 0;
const newOrg = () => `org-followup-${++seq}`;

interface Query {
  sql: string;
  params: unknown[];
}


function poolWith(settings: unknown, opts: { falhaNaEscrita?: boolean } = {}) {
  const queries: Query[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      if (/insert/i.test(sql)) {
        if (opts.falhaNaEscrita) throw new Error("conexão caiu");
        return { rows: [{ id: "linha-de-erro" }] };
      }
      return { rows: [{ settings }] };
    }),
  } as unknown as pg.Pool;
  return { pool, consultas: queries };
}

function responseWith(choice: string, type = "choice"): Response {
  return new Response(
    JSON.stringify({
      model: "jev-1.13.0",
      answers: {
        followup:
          type === "choice"
            ? { type: "choice", choice: choice, probabilities: { [choice]: 0.91 }, confidence: 0.8 }
            : { type: "noul", noul: 0.9 },
      },
      usage: { input_tokens: 210, output_tokens: 2 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function input(organizationId: string, over: Partial<EntradaDoFollowup> = {}): EntradaDoFollowup {
  return {
    organizationId,
    contactId: "contato-1",
    jobId: "job-1",
    conversationId: "conversa-1",
    mensagem: MESSAGE,
    classes: CLASSES,
    dica: "Quem pede o link quer.",
    idDaMensagem: vi.fn(async () => "mensagem-1"),
    ...over,
  };
}

const deps = (fetchImpl: ReturnType<typeof vi.fn>) => ({
  buscarChave: async () => "tsk_duble",
  baseUrl: "https://jev.duble.test",
  fetchImpl: fetchImpl as unknown as typeof fetch,
});

const requestBody = (fetchImpl: ReturnType<typeof vi.fn>) =>
  JSON.parse(String(fetchImpl.mock.calls[0]![1].body)) as {
    state: string;
    questions: Record<string, { type: string; instructions: string; criteria: Record<string, unknown> }>;
  };

describe("perguntaDoFollowup — equal choice among step outcomes alongside the existing AI", () => {
  it("outcomes become criteria without descriptions (name is definition); hints enter instruction, no none option", () => {
    const p = perguntaDoFollowup(CLASSES, "  Quem pede o link quer.  ");
    expect(p).toEqual({
      tipo: "choice",
      instrucao: expect.stringContaining("Dica de quem montou o fluxo: Quem pede o link quer."),
      criterios: { quer: null, "não quer": null, depois: null },
    });
    expect(Object.keys(p?.tipo === "choice" ? p.criterios : {})).toEqual(CLASSES);

    expect(perguntaDoFollowup(CLASSES)?.instrucao).not.toContain("Dica");
    expect(perguntaDoFollowup(CLASSES, "   ")?.instrucao).not.toContain("Dica");
  });

  it.each([
    ["nenhuma saída", []],

    ["uma saída só", ["respondeu"]],
    ["uma saída em branco", ["quer", ""]],
    ["uma saída só de espaços", ["quer", "   "]],
    ["duas saídas iguais", ["quer", "quer"]],
    [`mais de ${SAIDAS_NO_MAXIMO} saídas`, Array.from({ length: SAIDAS_NO_MAXIMO + 1 }, (_, i) => `s${i}`)],
  ])("outside the vendor contract (%s), the question is not sent", (_case, classes) => {
    expect(perguntaDoFollowup(classes)).toBeNull();
  });

  it(`up to ${SAIDAS_NO_MAXIMO} outcomes fit (cap control)`, () => {
    const p = perguntaDoFollowup(Array.from({ length: SAIDAS_NO_MAXIMO }, (_, i) => `s${i}`));
    expect(p?.tipo === "choice" && Object.keys(p.criterios)).toHaveLength(SAIDAS_NO_MAXIMO);
  });
});

describe("consultarJevNoFollowup", () => {
  it("Jev disabled: sends nothing and does not even look up the message id", async () => {
    const { pool } = poolWith({});
    const fetchImpl = vi.fn();
    const e = input(newOrg());
    const jev = consultarJevNoFollowup(pool, e, deps(fetchImpl));
    expect(await jev.escolha).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(e.idDaMensagem).not.toHaveBeenCalled();
  });

  it("task paused: sends nothing", async () => {
    const { pool } = poolWith({ jev: { ...ENABLED.jev, tarefas: { followup: { estado: "desligada" } } } });
    const fetchImpl = vi.fn();
    expect(await consultarJevNoFollowup(pool, input(newOrg()), deps(fetchImpl)).escolha).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("enabled with no stored setting OBSERVES (R7): only its question, step outcomes and reply, without phone (R4/R6)", async () => {
    const { pool } = poolWith(ENABLED);
    const fetchImpl = vi.fn().mockResolvedValue(responseWith("não quer"));
    const jev = consultarJevNoFollowup(pool, input(newOrg()), deps(fetchImpl));

    expect(await jev.escolha).toMatchObject({
      estado: "observando",
      classe: "não quer",
      probabilidade: 0.91,
      confianca: 0.8,
      modelo: "jev-1.13.0",
      tokensDeEntrada: 210,
      messageId: "mensagem-1",
    });
    const body = requestBody(fetchImpl);
    expect(Object.keys(body.questions)).toEqual(["followup"]);
    expect(body.questions.followup!.type).toBe("choice");
    expect(Object.keys(body.questions.followup!.criteria)).toEqual(CLASSES);
    expect(body.state).toContain("quero sim");
    expect(body.state).not.toContain("98765-4321");
  });

  it("a deciding setting from another version counts as observing: Jev never decides here", async () => {
    const { pool } = poolWith({ jev: { ...ENABLED.jev, tarefas: { followup: { estado: "decidindo" } } } });
    const jev = consultarJevNoFollowup(pool, input(newOrg()), deps(vi.fn().mockResolvedValue(responseWith("quer"))));
    expect((await jev.escolha)?.estado).toBe("observando");
  });

  it("media reply with nothing typed sends nothing and reads no state", async () => {
    const { pool } = poolWith(ENABLED);
    const fetchImpl = vi.fn();
    const jev = consultarJevNoFollowup(pool, input(newOrg(), { mensagem: "  " }), deps(fetchImpl));
    expect(await jev.escolha).toBeNull();
    expect(pool.query).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("out-of-contract outcomes send nothing, read no state and write nothing", async () => {
    const { pool } = poolWith(ENABLED);
    const fetchImpl = vi.fn();
    const jev = consultarJevNoFollowup(pool, input(newOrg(), { classes: ["quer", "quer"] }), deps(fetchImpl));
    expect(await jev.escolha).toBeNull();
    jev.observar("quer");
    await new Promise((r) => setTimeout(r, 0));
    expect(pool.query).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("without a message id, does not ask: the answer would have nowhere to go", async () => {
    const { pool } = poolWith(ENABLED);
    const fetchImpl = vi.fn();
    const jev = consultarJevNoFollowup(pool, input(newOrg(), { idDaMensagem: async () => null }), deps(fetchImpl));
    expect(await jev.escolha).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["uma saída que o passo não tem", responseWith("talvez")],
    ["uma resposta que não é escolha", responseWith("quer", "noul")],
  ])("%s is a failure and writes nothing", async (_case, response) => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoFollowup(pool, input(newOrg()), deps(vi.fn().mockResolvedValue(response)));
    expect(await jev.escolha).toBeNull();
    jev.observar("quer");
    await new Promise((r) => setTimeout(r, 0));
    expect(queries.filter((c) => /insert/i.test(c.sql))).toEqual([]);
  });

  it("a rejected key creates a Runs error row with point purpose and observer origin", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoFollowup(
      pool,
      input(newOrg()),
      deps(vi.fn().mockResolvedValue(new Response("{}", { status: 401 }))),
    );
    expect(await jev.escolha).toBeNull();
    const [error] = queries.filter((c) => /insert/i.test(c.sql));
    expect(error!.sql).toContain("'jev_observacao'");
    expect(error!.params).toEqual(expect.arrayContaining(["followup_classify", "jev_credencial_invalida", 401]));
  });
});

describe("observing — pair and cost in the same statement without customer text", () => {
  async function recorded(aiClass: string | null) {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoFollowup(pool, input(newOrg()), deps(vi.fn().mockResolvedValue(responseWith("não quer"))));
    jev.observar(aiClass);
    await vi.waitFor(() => expect(queries.filter((c) => /insert/i.test(c.sql))).toHaveLength(1));
    return queries.find((c) => /insert/i.test(c.sql))!;
  }

  it("one jev_observacoes row (Jev versus existing AI, message and job) and one llm_calls row", async () => {
    const { sql, params } = await recorded("quer");
    expect(sql).toMatch(/insert into public\.jev_observacoes[\s\S]*insert into public\.llm_calls/);
    expect(sql).toContain("'followup_classify', 'typesafe'");
    expect(sql).toContain("'jev_observacao'");
    expect(params).toEqual(
      expect.arrayContaining([TAREFA_DO_FOLLOWUP.id, "observando", "conversa-1", "mensagem-1", "job-1", "não quer", "quer", 0.91]),
    );

    expect(JSON.stringify(params)).not.toContain("quero sim");
  });

  it("retry does not double count: the unique message index fills only a missing AI side", async () => {
    const { sql } = await recorded("quer");
    expect(sql).toMatch(/on conflict \(organization_id, tarefa, message_id\) where message_id is not null/);
    expect(sql).toMatch(
      /do update set rotulo_atual = excluded\.rotulo_atual\s+where o\.rotulo_atual is null and o\.job_id is not distinct from excluded\.job_id/,
    );
  });

  it("without an existing-AI outcome, the row remains unpaired with a null current label", async () => {
    const { params } = await recorded(null);

    expect(params[15]).toBeNull();
  });

  it("a failed write does not throw: telemetry only", async () => {
    const { pool } = poolWith(ENABLED, { falhaNaEscrita: true });
    const jev = consultarJevNoFollowup(pool, input(newOrg()), deps(vi.fn().mockResolvedValue(responseWith("quer"))));
    await jev.escolha;
    expect(() => jev.observar("quer")).not.toThrow();
    await vi.waitFor(() => expect(vi.mocked(pool.query).mock.calls.some(([sql]) => /insert/i.test(String(sql)))).toBe(true));
  });
});

describe("task text for nonengineers", () => {
  it("does not promise fixed outcomes or Jev decisions", () => {
    for (const text of [TAREFA_DO_FOLLOWUP.oQueFaz, TAREFA_DO_FOLLOWUP.concordancia.antes]) {
      expect(text).not.toMatch(/\b(?:accepted|declined|talk later)\b/i);
    }
    expect(TAREFA_DO_FOLLOWUP.soObserva).toContain("there is no way to let Jev decide");
  });
});
