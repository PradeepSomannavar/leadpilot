import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import { tool } from "@/lib/agent-engine/edge/llm/run-model-call";
import {
  applyPreviewPolicy,
  newPreviewResult,
  scenarioContext,
  type TurnPreview,
} from "@/lib/agent-engine/agent/preview";
import type { ConferenciaDeFato } from "@/lib/agent-engine/guardrails/factual-claim";
import type { GateContext } from "@/lib/agent-engine/guardrails/before-send";
import type { EvidenciaComercial } from "@/lib/agent-engine/guardrails/promise/evidencias-comerciais";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import {
  criarConferidorDeAfirmacoes,
  registrarEnvioDaRespostaAprovada,
} from "@/lib/ai/decisao/afirmacao-de-fato";
import { TAREFA_DA_AFIRMACAO_DE_FATO } from "@/lib/ai/decisao/tarefas";

const ORG = "11111111-1111-4111-8111-111111111111";
const ACEITANTE = "22222222-2222-4222-8222-222222222222";

const DRAFT = "44444444-4444-4444-8444-444444444444";
const ACCEPT = { em: "2026-09-01T12:00:00.000Z", por: ACEITANTE };

const DAY = new Date("2026-10-04T15:00:00Z");


const EVIDENCIAS: readonly EvidenciaComercial[] = [
  {
    origem: "conhecimento",
    referencia: "faq:checkin",
    titulo: "Check-in e estrutura",
    conteudo: "Check-in a partir das 14:00. A pousada não possui piscina.",
  },
];


const CONTRADICTS = { claim_0: 0.9, supported_0: 0.1, contradicts_0: 0.95 };
const CANDIDATE = "O check-in é a partir das 12h.";


const ENABLED = { jev: { ligado: true, aceite: ACCEPT } };

const DISABLED = { jev: { ligado: false } };

interface FalseDatabase {
  inseridas: Record<string, unknown[]>;
  atualizadas: Array<{
    tabela: string;
    valores: Record<string, unknown>;
    filtros: Array<[string, unknown]>;
  }>;
  settings: unknown;
}


function adminFalse(f: FalseDatabase): SupabaseClient {
  const ofValue = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    const c: Record<string, unknown> = {};
    c.select = () => c;
    c.order = () => c;
    c.limit = () => c;
    c.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return c;
    };
    c.is = async (column: string, value: unknown) => {
      filters.push([column, value]);
      return { data: null, error: null };
    };
    c.maybeSingle = async () => ({
      data:
        table === "organizations" ? (f.settings === null ? null : { settings: f.settings }) : null,
      error: null,
    });
    c.insert = (rows: unknown) => {
      const list = Array.isArray(rows) ? rows : [rows];
      f.inseridas[table] = [...(f.inseridas[table] ?? []), ...list];
      return Promise.resolve({ data: null, error: null });
    };
    c.update = (values: Record<string, unknown>) => {
      f.atualizadas.push({ tabela: table, valores: values, filtros: filters });
      return c;
    };
    return c;
  };
  return { from: (table: string) => ofValue(table) } as unknown as SupabaseClient;
}

function database(settings: unknown): FalseDatabase {
  return { inseridas: {}, atualizadas: [], settings };
}


function fetchWith(responses: Record<string, number>) {
  const calls: Array<{ state: unknown; questions: string[] }> = [];
  const fetchImpl = vi.fn(async (url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as {
      state: Record<string, unknown>;
      questions: Record<string, unknown>;
    };
    calls.push({ state: body.state, questions: Object.keys(body.questions) });
    const answers = Object.fromEntries(
      Object.keys(body.questions).map((id) => [id, { type: "noul", noul: responses[id] ?? 0.5 }]),
    );
    return new Response(
      JSON.stringify({
        model: "jev-1.13.0",
        answers,
        usage: { input_tokens: 1800, output_tokens: 0 },
      }),
      { status: 200 },
    );
  });
  return { fetchImpl, chamadas: calls };
}

const DEPS = { buscarChave: async () => "chave-de-teste" };


function conferidorOfPreview(settings: unknown, responses: Record<string, number>) {
  const f = database(settings);
  const fetch = fetchWith(responses);
  const check = criarConferidorDeAfirmacoes(
    adminFalse(f),
    {
      organizationId: ORG,
      conversationId: null,
      contactId: null,
      agentId: null,
      lerEvidencias: () => EVIDENCIAS,
      runId: DRAFT,

      rotuloAtual: null,
    },
    { ...DEPS, fetchImpl: fetch.fetchImpl },
  );
  return { f, fetch, conferir: check };
}


function conferidorWith(
  checkLocal: Partial<ConferenciaDeFato>,
): (c: string) => Promise<ConferenciaDeFato> {
  return async () => ({
    estado: "decidindo",
    veredito: "contradiz",
    frase: CANDIDATE,
    quantidadeDeFrases: 1,
    pediu: true,
    ...checkLocal,
  });
}

const definition = (run: (args: unknown) => unknown) =>
  tool({
    inputSchema: z.object({ body: z.string().optional() }).passthrough(),
    execute: async (args) => run(args),
  });

type ToolsOfPreview = ReturnType<typeof applyPreviewPolicy>;

async function call(
  tools: ToolsOfPreview,
  name: string,
  args: unknown = {},
): Promise<unknown> {
  return tools[name]!.execute!(args, { toolCallId: "t", messages: [], context: undefined });
}

function contextShift(over: Partial<GateContext> = {}): GateContext {
  return {
    now: DAY,
    body: "",
    optedOut: false,
    provider: DEFAULT_CHANNEL_PROVIDER,
    messagingWindow: { lastInboundAt: DAY },
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: true, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    internalVocabularyEnforced: true,
    ...over,
  };
}


async function previewWithConferidor(
  kind: TurnPreview["kind"],
  check: (c: string) => Promise<ConferenciaDeFato>,
): Promise<{ p: TurnPreview; tools: ToolsOfPreview; retorno: unknown }> {
  const p = previewDoDraft(kind);
  const tools = applyPreviewPolicy(
    { send_message: definition(vi.fn()) },
    p,
    contextShift(),
    () => [],
    undefined,
    undefined,
    undefined,
    check,
    undefined,
    undefined,
  );
  const returnValue = await call(tools, "send_message", { body: CANDIDATE });
  return { p, tools, retorno: returnValue };
}

function previewDoDraft(kind: TurnPreview["kind"]): TurnPreview {
  return {
    kind,
    organizationId: ORG,
    runId: DRAFT,
    contactId: kind === "assisted" ? "contato-real" : null,
    channelId: null,
    agent: {} as TurnPreview["agent"],
    context: scenarioContext([]),
    result: newPreviewResult(),
  };
}

function rowStatement(f: FalseDatabase): Record<string, unknown> | undefined {
  return (f.inseridas.jev_observacoes ?? [])[0] as Record<string, unknown> | undefined;
}

function trace(f: TurnPreview, gate: string) {
  return f.result.candidates[0]?.trace.find((t) => t.gate === gate);
}

describe("Assisted Mode PREVIEW #2923", () => {
  it("records the observation with the pair OPEN and the sketch pointer", async () => {
    const { f, fetch, conferir: check } = conferidorOfPreview(ENABLED, CONTRADICTS);
    const { p } = await previewWithConferidor("assisted", check);


    const row = rowStatement(f);
    expect(row?.tarefa).toBe(TAREFA_DA_AFIRMACAO_DE_FATO.id);
    expect(row?.estado).toBe("observando");
    expect(row?.rotulo_jev).toBe("vetado_contradicao");

    expect(row?.job_id).toBe(DRAFT);

    expect(row?.rotulo_atual).toBeNull();

    expect(JSON.stringify(row)).not.toContain("12h");

    expect(fetch.chamadas).toHaveLength(1);
    expect(f.inseridas.llm_calls).toHaveLength(1);

    expect(fetch.chamadas[0]!.questions).toEqual(["claim_0", "supported_0", "contradicts_0"]);
    expect(JSON.stringify(fetch.chamadas[0]!.state)).toContain("14:00");
    expect(JSON.stringify(fetch.chamadas[0]!.state)).not.toContain(ORG);


    expect(p.result.impediments).toEqual([]);
    expect(p.result.candidates.map((c) => c.body)).toEqual([CANDIDATE]);
  });

  it("the verdict GOES THROUGH the evaluateBeforeSend (the trace gives it away)", async () => {
    const { p } = await previewWithConferidor(
      "assisted",
      conferidorWith({ estado: "nao_conferida", veredito: "nao_conferido", motivo: "sem_evidencia" }),
    );
    expect(trace(p, "factual_claim")).toEqual({
      gate: "factual_claim",
      verdict: "skipped",
      code: "nao_conferido",
    });
  });

  it("deciding: a contradiction becomes a visible IMPEDIMENT, like the other vetoes", async () => {
    const { p, retorno: returnValue } = await previewWithConferidor("assisted", conferidorWith({}));

    expect(p.result.impediments.map((i) => i.code)).toEqual(["factual_claim_contradicted"]);
    expect(p.result.candidates).toEqual([]);
    expect(p.result.impediments[0]!.message).toMatch(/Don't send this claim:/i);

    expect(returnValue).toMatchObject({ ok: false, error: { code: "factual_claim_contradicted" } });
    expect(String((returnValue as { error: { message: string } }).error.message)).toContain(CANDIDATE);
  });

  it("off: nothing changes — zero requests, zero lines, no impediments", async () => {
    const { f, fetch, conferir: check } = conferidorOfPreview(DISABLED, CONTRADICTS);
    const { p } = await previewWithConferidor("assisted", check);

    expect(fetch.chamadas).toEqual([]);
    expect(rowStatement(f)).toBeUndefined();
    expect(f.inseridas.llm_calls).toBeUndefined();
    expect(p.result.impediments).toEqual([]);
    expect(p.result.candidates.map((c) => c.body)).toEqual([CANDIDATE]);

    expect(trace(p, "factual_claim")).toEqual({
      gate: "factual_claim",
      verdict: "skipped",
      code: "nao_conferido",
    });
  });
});

describe("SANDBOX (Test) #2923", () => {
  it("deciding: the same contradiction becomes a WARNING, and the answer is on the screen", async () => {
    const { p } = await previewWithConferidor("sandbox", conferidorWith({}));

    expect(p.result.impediments).toEqual([]);
    expect(p.result.candidates.map((c) => c.body)).toEqual([CANDIDATE]);
    expect(p.result.warnings.map((w) => w.code)).toEqual(["factual_claim_contradicted"]);
    const notice = p.result.warnings[0]!.message;
    expect(notice).toMatch(/In production this reply wouldn't go out now \(/);
    expect(notice).toMatch(/The test shows the reply anyway; no message was sent\./i);

    expect(trace(p, "factual_claim")).toEqual({
      gate: "factual_claim",
      verdict: "skipped",
      code: "sandbox_send_embargo",
    });
  });

  it("off: Testar does not receive any warning", async () => {
    const { conferir: check } = conferidorOfPreview(DISABLED, CONTRADICTS);
    const { p } = await previewWithConferidor("sandbox", check);
    expect(p.result.warnings).toEqual([]);
    expect(p.result.candidates).toHaveLength(1);
  });
});

describe("APPROVED RESPONSE #2923", () => {
  it("closes ONLY the pair from the draft that came out — and never checks it again", async () => {
    const f = database(ENABLED);
    await registrarEnvioDaRespostaAprovada(adminFalse(f), {
      organizationId: ORG,
      runId: DRAFT,
    });

    const write = f.atualizadas.find((a) => a.tabela === "jev_observacoes");
    expect(write?.valores).toEqual({ rotulo_atual: "enviado" });
    expect(write?.filtros).toEqual([
      ["organization_id", ORG],
      ["tarefa", TAREFA_DA_AFIRMACAO_DE_FATO.id],
      ["job_id", DRAFT],
      ["rotulo_atual", null],
    ]);

    expect(f.inseridas.jev_observacoes).toBeUndefined();
  });

  it("the handler of the approved response registers and DOES NOT veto (source)", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/approved-reply.ts"),
      "utf8",
    );

    expect(source).toContain("registrarEnvioDaRespostaAprovada(createAdminClient()");
    expect(source).not.toContain("conferirAfirmacoes");
  });
});

describe("AUTOMATIC SHIFT remains the same #2923", () => {
  it("without `rotuloAtual`, the line starts with the CLOSED pair and without a pointer", async () => {
    const f = database(ENABLED);
    const fetch = fetchWith(CONTRADICTS);
    const check = criarConferidorDeAfirmacoes(
      adminFalse(f),
      {
        organizationId: ORG,
        conversationId: null,
        contactId: null,
        agentId: null,
        lerEvidencias: () => EVIDENCIAS,
      },
      { ...DEPS, fetchImpl: fetch.fetchImpl },
    );
    const r = await check(CANDIDATE);

    expect(r.veredito).toBe("contradiz");
    const row = rowStatement(f);
    expect(row?.rotulo_atual).toBe("enviado");
    expect(row?.job_id).toBeNull();
  });
});
