import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { hasOrganizationCoverage } from "@/lib/ai/agents/who-serves-to-session";
import { FOLLOWUP_TASK } from "@/lib/ai/decision/tasks";
import { resolvePointModel } from "@/lib/ai/gateway-binding";
import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";
import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast, type Role } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { GET, PATCH } from "./route";

import type * as Credenciais from "@/lib/agent-engine/edge/llm/credentials";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolvePointModel: vi.fn() }));
// The answering gate speaks `pg`, not supabase-js: the double answers for it.
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn(() => ({ query: vi.fn() })) }));
vi.mock("@/lib/ai/agents/who-serves-to-session", () => ({ hasOrganizationCoverage: vi.fn() }));
// The router's "Does the company have the usual AI?" (decision B, doc 89). Default: it does.
const { temIaDeSempre: hasMainAi } = vi.hoisted(() => ({ temIaDeSempre: vi.fn(async () => true) }));
vi.mock("@/lib/agent-engine/edge/llm/credentials", async (original) => ({
  ...(await original<typeof Credenciais>()),
  hasUsualAi: hasMainAi,
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OLD_CONSENT = { em: "2026-09-01T12:00:00.000Z", por: USER_ID };

type Row = Record<string, unknown>;

interface Query {
  cliente: "admin" | "sessao";
  tabela: string;
  /** The `select(…)` text — that's where the route asks for `metadata->…` (alias included). */
  colunas: string | null;
  eq: Array<[string, unknown]>;
  /** `.not(col, "is", value)` — only `jev_observacoes` applies them (the other reads don't depend on them here). */
  nao: Array<[string, unknown]>;
  /** `.neq(col, value)` — same thing; as in SQL, null doesn't pass. */
  neq: Array<[string, unknown]>;
  gte: Array<[string, unknown]>;
  range: [number, number] | null;
  patch: Row | null;
  /** `select(…, { head: true })`: the count only, no rows. */
  head: boolean;
}

interface FakeState {
  settings: Row;
  credenciais: Row[];
  llmCalls: Row[];
  mensagens: Row[];
  observacoes: Row[];
  /** `org_guardrail_layers`. */
  camadas: Row[];
  /** `ai_routers`. */
  roteadores: Row[];
  /** `followup_flow_pointers`, with the active version embedded (`versao: { graph }`). */
  fluxos: Row[];
  /** `followup_flow_versions` with an enrollment still running — what `!inner` returns (`graph`). */
  versoesEmCurso: Row[];
  consultas: Query[];
}

let fakeState: FakeState;
let role: Role;

/** The PostgREST cap without `range` (`supabase/config.toml`, `max_rows`). */
const MAX_ROWS = 1000;

function fakeClient(kind: Query["cliente"]) {
  return {
    from(table: string) {
      const c: Query = { cliente: kind, tabela: table, colunas: null, eq: [], nao: [], neq: [], gte: [], range: null, patch: null, head: false };
      fakeState.consultas.push(c);
      const tableRows = (): Row[] => {
        const base =
          table === "ai_provider_credentials"
            ? fakeState.credenciais
            : table === "llm_calls"
              ? fakeState.llmCalls
              : table === "jev_observacoes"
                ? fakeState.observacoes.filter(
                    (l) =>
                      c.nao.every(([col, v]) => l[col] !== v) &&
                      c.neq.every(([col, v]) => l[col] !== null && l[col] !== undefined && l[col] !== v),
                  )
                : table === "org_guardrail_layers"
                  ? fakeState.camadas
                  : table === "ai_routers"
                    ? fakeState.roteadores
                    : table === "followup_flow_pointers"
                      ? fakeState.fluxos
                      : table === "followup_flow_versions"
                        ? fakeState.versoesEmCurso
                        : fakeState.mensagens;
        const filtered = base.filter((l) => c.eq.every(([col, v]) => !(col in l) || l[col] === v));
        return c.range ? filtered.slice(c.range[0], c.range[1] + 1) : filtered.slice(0, MAX_ROWS);
      };
      const chain = {
        select: (columns?: string, options?: { head?: boolean }) => {
          c.head = options?.head === true;
          c.colunas = columns ?? null;
          return chain;
        },
        not: (col: string, _op: string, v: unknown) => {
          c.nao.push([col, v]);
          return chain;
        },
        or: () => chain,
        gte: (col: string, v: unknown) => {
          c.gte.push([col, v]);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        eq: (col: string, v: unknown) => {
          c.eq.push([col, v]);
          return chain;
        },
        neq: (col: string, v: unknown) => {
          c.neq.push([col, v]);
          return chain;
        },
        range: (from: number, to: number) => {
          c.range = [from, to];
          return chain;
        },
        update: (patch: Row) => {
          c.patch = patch;
          return chain;
        },
        maybeSingle: async () => {
          expect(table).toBe("organizations");
          if (c.patch) fakeState.settings = c.patch.settings as Row;
          return { data: { settings: fakeState.settings }, error: null };
        },
        // `jev_observacoes` is read by count (`head`): PostgREST returns
        // `count`, with no rows; without `head`, the rows and the count.
        then: (ok: (r: unknown) => unknown, rowError?: (e: unknown) => unknown) =>
          Promise.resolve(
            table === "jev_observacoes"
              ? { data: c.head ? null : tableRows(), count: tableRows().length, error: null }
              : { data: tableRows(), error: null },
          ).then(ok, rowError),
      };
      return chain;
    },
  };
}

function credencial(over: Row = {}): Row {
  return {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    organization_id: ORG,
    label: "Jev da loja",
    provider: "typesafe",
    is_active: true,
    validated_at: "2026-09-20T12:00:00.000Z",
    validation_error: null,
    created_at: "2026-09-20T12:00:00.000Z",
    ...over,
  };
}

function call(over: Row = {}): Row {
  return {
    purpose: "sentiment_classify",
    provider: "typesafe",
    status: "ok",
    origem_da_escolha: "jev",
    error_code: null,
    cost_cents: 0.00042,
    latency_ms: 300,
    created_at: "2026-09-22T12:00:00.000Z",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  role = "admin";
  fakeState = {
    settings: { branding: { app_name: "Store" }, llm: { provider: "anthropic" } },
    credenciais: [],
    llmCalls: [],
    mensagens: [],
    observacoes: [],
    camadas: [],
    roteadores: [],
    fluxos: [],
    versoesEmCurso: [],
    consultas: [],
  };
  vi.mocked(requireRole).mockImplementation(async (min) =>
    roleAtLeast(role, min)
      ? ({
          ok: true,
          user: { id: USER_ID, idioma: "pt-BR" },
          org: { orgId: ORG, role: role },
        } as unknown as Awaited<ReturnType<typeof requireRole>>)
      : { ok: false, response: fail("forbidden_role", "sem permissão", 403) },
  );
  vi.mocked(createClient).mockResolvedValue(
    fakeClient("sessao") as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  vi.mocked(createAdminClient).mockReturnValue(
    fakeClient("admin") as unknown as ReturnType<typeof createAdminClient>,
  );
  vi.mocked(resolvePointModel).mockResolvedValue({
    model: {} as never,
    modelId: "anthropic/claude-haiku-4-5",
    origem: "padrao",
    // The address's EFFECTIVE provider — the resolver has returned it since #3098, and
    // it's what the caller hands to the invocation log.
    provider: "anthropic",
  });
  vi.mocked(hasOrganizationCoverage).mockResolvedValue(true);
});

async function readRoute() {
  const res = await GET();
  return { status: res.status, corpo: await res.json() };
}

async function patch(body: unknown) {
  const res = await PATCH(
    new NextRequest("http://localhost/api/v1/ai/jev", {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  );
  return { status: res.status, corpo: await res.json() };
}

const writes = () => fakeState.consultas.filter((c) => c.patch !== null);

describe("GET /api/v1/ai/jev", () => {
  it("fresh install: no key, off, and the tasks Jev knows how to do", async () => {
    const { status, corpo: body } = await readRoute();
    expect(status).toBe(200);
    const d = body.data;
    expect(d.provedor.rotulo).toBe("Jev (TypeSafe AI)");
    expect(d.chave).toEqual({
      existe: false,
      validada: false,
      credencial_id: null,
      rotulo: null,
      erro_de_validacao: null,
    });
    expect(d.config).toEqual({ ligado: false, modo: "observacao", modo_roteador: "comparacao", aceite: null });
    expect(d.tarefas.map((t: { id: string }) => t.id)).toEqual([
      "sentiment_classify",
      "jailbreak_detect",
      "intent_router",
      "followup_classify",
      "afirmacao_de_fato",
    ]);
    expect(d.tem_ia_de_sempre).toBe(true);
    expect(d.numeros).toEqual({
      dias: 7,
      decisoes: 0,
      custo_cents: 0,
      custo_incompleto: false,
      latencia_media_ms: null,
      reservas: 0,
      irritados: 0,
      observacao: { dias: 30, comparadas: 0, concordaram: 0 },
    });
    expect(d.ultima_falha).toBeNull();
    expect(d.pode_editar).toBe(true);
  });

  it("every read is of the session's organization", async () => {
    await readRoute();
    expect(fakeState.consultas.length).toBeGreaterThanOrEqual(4);
    for (const c of fakeState.consultas) {
      const column = c.tabela === "organizations" ? "id" : "organization_id";
      expect(c.eq, c.tabela).toContainEqual([column, ORG]);
    }
  });

  it("the usual AI is the worker's same question, and its absence shows up", async () => {
    vi.mocked(resolvePointModel).mockResolvedValue(null);
    const { corpo: body } = await readRoute();
    expect(body.data.tem_ia_de_sempre).toBe(false);
    // The worker's same question, with the fallback to the organization's default:
    // without it, the company that answers through OpenAI reads "missing the main AI".
    expect(resolvePointModel).toHaveBeenCalledWith("sentiment_classify", ORG, expect.any(String), {
      naFaltaUsarOPadraoDaOrganizacao: true,
    });
  });

  it("the key shown is the one Jev uses: the validated one, not the newest untested", async () => {
    fakeState.credenciais = [
      credencial(),
      credencial({
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        label: "colada agora",
        validated_at: null,
        created_at: "2026-09-23T12:00:00.000Z",
      }),
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.chave).toMatchObject({
      existe: true,
      validada: true,
      credencial_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      rotulo: "Jev da loja",
    });
  });

  it("with none validated, it shows the refused one with the reason", async () => {
    fakeState.credenciais = [credencial({ validated_at: null, validation_error: "auth_failed_401" })];
    const { corpo: body } = await readRoute();
    expect(body.data.chave).toMatchObject({
      existe: true,
      validada: false,
      erro_de_validacao: "auth_failed_401",
    });
  });

  it("the week's numbers: measured, fractional cost, average time, backups and the last failure", async () => {
    fakeState.llmCalls = [
      call({ cost_cents: 0.00042, latency_ms: 300 }),
      call({ cost_cents: 0.00084, latency_ms: 500 }),
      // version without a price in the table: out of the sum, never an invented zero
      call({ cost_cents: null, latency_ms: 400 }),
      call({ provider: "anthropic", origem_da_escolha: "reserva_do_jev", cost_cents: 3 }),
      call({ provider: "anthropic", origem_da_escolha: "reserva_do_jev", status: "erro" }),
      call({
        status: "erro",
        error_code: "jev_credencial_invalida",
        cost_cents: 0,
        latency_ms: 90,
        created_at: "2026-09-22T13:00:00.000Z",
      }),
      // OLDEST and last in the list: the double doesn't sort, so the last
      // failure has to come out by date, not by position.
      call({
        status: "erro",
        error_code: "jev_sem_credito",
        cost_cents: 0,
        latency_ms: 80,
        created_at: "2026-09-21T09:00:00.000Z",
      }),
    ];
    const { corpo: body } = await readRoute();
    const n = body.data.numeros;
    expect(n.decisoes).toBe(3);
    expect(n.custo_cents).toBeCloseTo(0.00126, 10);
    // The row without a price stays out of the sum and the sum declares itself incomplete.
    expect(n.custo_incompleto).toBe(true);
    expect(n.latencia_media_ms).toBe(400);
    expect(n.reservas).toBe(1);
    expect(body.data.ultima_falha).toEqual({
      motivo: "jev_credencial_invalida",
      em: "2026-09-22T13:00:00.000Z",
      tarefa: "Measure the conversation's mood",
    });
  });

  it("the router deciding coverage counts in 'Times the usual AI covered for Jev'", async () => {
    fakeState.llmCalls = [
      call({
        purpose: "intent_router",
        status: "erro",
        error_code: "jev_provedor_indisponivel",
        origem_da_escolha: "reserva_do_jev",
        cost_cents: 0,
      }),
      // Control: the failure while observing (the AI decided anyway) isn't coverage.
      call({ purpose: "intent_router", status: "erro", error_code: "jev_credencial_invalida", origem_da_escolha: "jev_observacao" }),
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.reservas).toBe(1);
    expect(body.data.numeros.decisoes, "a falha não é uma resposta do Jev").toBe(0);
  });

  it("coverage without network counts as a backup, and doesn't hide the failure that opened the breaker", async () => {
    const noNetwork = (error_code: string, created_at: string) =>
      call({ purpose: "intent_router", status: "erro", error_code, origem_da_escolha: "reserva_do_jev", cost_cents: 0, latency_ms: null, created_at });
    fakeState.llmCalls = [
      call({
        purpose: "intent_router",
        status: "erro",
        error_code: "jev_limite_de_taxa",
        origem_da_escolha: "reserva_do_jev",
        cost_cents: 0,
        created_at: "2026-09-22T13:00:00.000Z",
      }),
      noNetwork("jev_disjuntor_aberto", "2026-09-22T13:01:00.000Z"),
      noNetwork("jev_sem_credencial", "2026-09-22T13:02:00.000Z"),
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.reservas).toBe(3);
    expect(body.data.ultima_falha).toMatchObject({ motivo: "jev_limite_de_taxa", em: "2026-09-22T13:00:00.000Z" });
  });

  it("no priced measurement: the cost is unknown, not a zero next to N decisions", async () => {
    fakeState.llmCalls = [call({ cost_cents: null }), call({ cost_cents: null })];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros).toMatchObject({ decisoes: 2, custo_cents: null, custo_incompleto: true });
  });

  it("the windows: 7 days for the numbers, 30 for the agreement", async () => {
    // The double doesn't filter by date: without this check, deleting the filter would leave
    // the card saying "in the last 7 days" with the whole history.
    await readRoute();
    const since = (table: string) => {
      const c = fakeState.consultas.find((x) => x.tabela === table);
      const pair = c?.gte.find(([col]) => col === "created_at");
      return pair ? Date.parse(String(pair[1])) : NaN;
    };
    const day = 24 * 60 * 60 * 1000;
    expect(Math.abs(since("llm_calls") - (Date.now() - 7 * day))).toBeLessThan(5_000);
    expect(Math.abs(since("messages") - (Date.now() - 30 * day))).toBeLessThan(5_000);
    // The second message read is the angry clients': week window.
    const percebidas = fakeState.consultas.filter((x) => x.tabela === "messages")[1];
    const pair = percebidas?.gte.find(([col]) => col === "created_at");
    expect(Math.abs(Date.parse(String(pair?.[1])) - (Date.now() - 7 * day))).toBeLessThan(5_000);
  });

  it("angry clients: conversations where JEV's score is below the same handoff threshold", async () => {
    const T = DEFAULT_SENTIMENT_THRESHOLD;
    fakeState.mensagens = [
      { conversa: "c1", nota_do_jev: T - 0.2 },
      { conversa: "c1", nota_do_jev: T - 0.1 }, // the same client again: counts once
      { conversa: "c2", nota_do_jev: T - 0.01 }, // right at the cut, below
      { conversa: "c3", nota_do_jev: T }, // at the cut isn't "below"
      { conversa: "c4", nota_do_jev: T + 0.01 },
      { conversa: "c5", nota_do_jev: null },
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.irritados).toBe(2);
  });

  it("a failure Jev already overcame (measured after it) doesn't show as the last failure", async () => {
    fakeState.llmCalls = [
      call({ created_at: "2026-09-22T12:00:00.000Z" }),
      call({ status: "erro", error_code: "jev_limite_de_taxa", created_at: "2026-09-22T11:00:00.000Z" }),
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.decisoes).toBe(1);
    expect(body.data.ultima_falha).toBeNull();
  });

  it("one task's measure doesn't overcome ANOTHER task's failure: mood measuring doesn't erase the manipulation question that was refused", async () => {
    fakeState.llmCalls = [
      call({
        purpose: "jailbreak_detect",
        status: "erro",
        error_code: "jev_contrato_invalido",
        created_at: "2026-09-22T11:00:00.000Z",
      }),
      call({ created_at: "2026-09-22T12:00:00.000Z" }),
    ];
    const { corpo: body } = await readRoute();
    // Says WHICH task stopped: the refused question's breaker is per task.
    expect(body.data.ultima_falha).toEqual({
      motivo: "jev_contrato_invalido",
      em: "2026-09-22T11:00:00.000Z",
      tarefa: "Detect manipulation attempts",
    });
  });

  it("it pages: more than 1000 executions in the week all count", async () => {
    fakeState.llmCalls = Array.from({ length: 2500 }, () => call());
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.decisoes).toBe(2500);
    const pages = fakeState.consultas.filter((c) => c.tabela === "llm_calls");
    expect(pages.map((c) => c.range)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("agreement: both scores on the SAME side of the handoff threshold", async () => {
    const T = DEFAULT_SENTIMENT_THRESHOLD;
    fakeState.mensagens = [
      { nota: T - 0.2, nota_do_jev: T - 0.1 }, // both would call a person
      { nota: T + 0.5, nota_do_jev: T - 0.2 }, // só o Jev chamaria
      { nota: T - 0.01, nota_do_jev: T + 0.01 }, // one on each side of the cut
      { nota: T, nota_do_jev: T + 0.3 },
      { nota: T + 0.02, nota_do_jev: T - 0.02 },
      { nota: 0.5, nota_do_jev: null }, // no pair, excluded
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.observacao).toEqual({ dias: 30, comparadas: 5, concordaram: 2 });
    const query = fakeState.consultas.find((c) => c.tabela === "messages");
    expect(query?.eq).toContainEqual(["metadata->>sentiment_engine", "llm"]);
  });

  it("agreement: each message is cut by the threshold STORED on it, with the default for old ones", async () => {
    fakeState.mensagens = [
      { nota: 0.2, nota_do_jev: 0.05, limiar: 0.1 }, // agent at 0,1: disagreement
      { nota: 0.05, nota_do_jev: 0.02, limiar: 0.1 }, // agent at 0.1: both below, they agree
      { nota: 0.2, nota_do_jev: 0.05 }, // old message: no key, default 0.3, they agree
      { nota: 0.8, nota_do_jev: 0.7, limiar: "0.1" }, // corrupted setting: default threshold, agreement
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.observacao).toEqual({ dias: 30, comparadas: 4, concordaram: 3 });
    // The route has to ASK the database for the key: without the alias in `select`, the read
    // comes back `undefined` and the count falls to the default for every message, new or not.
    const query = fakeState.consultas.find((c) => c.tabela === "messages");
    expect(query?.colunas).toContain("limiar:metadata->sentiment_threshold");
  });

  it("angry clients: each message's cut also comes from the stored threshold", async () => {
    fakeState.mensagens = [
      { conversa: "c1", nota_do_jev: 0.2, limiar: 0.1 }, // above 0.1: does NOT count (against 0.3 it would)
      { conversa: "c2", nota_do_jev: 0.05, limiar: 0.1 }, // below 0.1: counts
      { conversa: "c3", nota_do_jev: 0.2 }, // old message: default 0.3, below: counts
      { conversa: "c4", nota_do_jev: 0.8, limiar: 0.1 }, // above 0,1: excluded
    ];
    const { corpo: body } = await readRoute();
    expect(body.data.numeros.irritados).toBe(2);
    const queries = fakeState.consultas.filter((x) => x.tabela === "messages");
    expect(queries[1]?.colunas).toContain("limiar:metadata->sentiment_threshold");
  });
});

describe("PATCH /api/v1/ai/jev", () => {
  it("requires admin: a manager reads the card, but doesn't turn it on", async () => {
    role = "manager";
    fakeState.credenciais = [credencial()];
    expect((await readRoute()).status).toBe(200);
    const { status } = await patch({ ligado: true, aceite_lgpd: true });
    expect(status).toBe(403);
    expect(writes()).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("turning it on without a validated key is refused with its own code", async () => {
    fakeState.credenciais = [credencial({ validated_at: null })];
    const { status, corpo: body } = await patch({ ligado: true, aceite_lgpd: true });
    expect(status).toBe(422);
    expect(body.error.code).toBe("jev_exige_chave_validada");
    expect(writes()).toEqual([]);
  });

  it("ANOTHER organization's validated key doesn't turn on this one's Jev", async () => {
    // The read goes through the admin client, which goes over RLS: the
    // organization filter is the only fence, and without this case deleting it went green.
    fakeState.credenciais = [credencial({ organization_id: OTHER_ORG })];
    const { status, corpo: body } = await patch({ ligado: true, aceite_lgpd: true });
    expect(status).toBe(422);
    expect(body.error.code).toBe("jev_exige_chave_validada");
    expect(writes()).toEqual([]);
  });

  it("turning it on for the first time without consent is refused with its own code", async () => {
    fakeState.credenciais = [credencial()];
    const { status, corpo: body } = await patch({ ligado: true });
    expect(status).toBe(422);
    expect(body.error.code).toBe("jev_exige_aceite");
    expect(body.error.message).toMatch(/Turning on Jev sends each client message, one at a time and without the rest of the conversation, to TypeSafe AI, in the United States\./);
    expect(writes()).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("both activation refusals fall back to English for a legacy es locale", async () => {
    const legacyLocale = {
      ok: true,
      user: { id: USER_ID, idioma: "es" },
      org: { orgId: ORG, role: "admin" },
    } as unknown as Awaited<ReturnType<typeof requireRole>>;

    vi.mocked(requireRole).mockResolvedValueOnce(legacyLocale);
    const withoutKey = await patch({ ligado: true, aceite_lgpd: true });
    expect(withoutKey.corpo.error.message).toMatch(/^To turn on Jev, paste its key in Credentials and wait for the key test to pass\./);

    fakeState.credenciais = [credencial()];
    vi.mocked(requireRole).mockResolvedValueOnce(legacyLocale);
    const withoutConsent = await patch({ ligado: true });
    expect(withoutConsent.corpo.error.message).toMatch(/^Turning on Jev sends each client message, one at a time and without the rest of the conversation, to TypeSafe AI, in the United States\./);
  });

  it("turns on with key and consent: records who consented, through the admin client, without erasing the rest, and audits", async () => {
    fakeState.credenciais = [credencial()];
    const { status, corpo: body } = await patch({ ligado: true, aceite_lgpd: true });

    expect(status).toBe(200);
    expect(body.data.alterado).toBe(true);
    expect(body.data.config.ligado).toBe(true);
    expect(body.data.config.aceite.por).toBe(USER_ID);

    const [write] = writes();
    expect(write?.cliente).toBe("admin");
    expect(write?.eq).toContainEqual(["id", ORG]);
    expect(fakeState.settings.branding).toEqual({ app_name: "Store" });
    expect(fakeState.settings.llm).toEqual({ provider: "anthropic" });
    expect(fakeState.settings.jev).toMatchObject({ ligado: true, aceite: { por: USER_ID } });

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.jev.ligado",
        organizationId: ORG,
        actorUserId: USER_ID,
        resourceId: ORG,
        metadata: expect.objectContaining({ aceite_registrado: true }),
      }),
    );
  });

  it("idempotent: asking again for the state that already holds writes nothing and audits nothing", async () => {
    fakeState.credenciais = [credencial()];
    await patch({ ligado: true, aceite_lgpd: true });
    const storedConsent = (fakeState.settings.jev as Row).aceite;
    vi.mocked(audit).mockClear();
    const before = writes().length;

    const { status, corpo: body } = await patch({ ligado: true, aceite_lgpd: true });

    expect(status).toBe(200);
    expect(body.data.alterado).toBe(false);
    expect(writes().length).toBe(before);
    expect(audit).not.toHaveBeenCalled();
    // The first-time consent isn't rewritten with a new date.
    expect((fakeState.settings.jev as Row).aceite).toEqual(storedConsent);
  });

  it("turning it back on after turning it off doesn't ask for consent again", async () => {
    fakeState.credenciais = [credencial()];
    fakeState.settings = { jev: { ligado: false, modo: "observacao", aceite: OLD_CONSENT } };
    const { status, corpo: body } = await patch({ ligado: true });
    expect(status).toBe(200);
    expect(body.data.config.aceite).toEqual(OLD_CONSENT);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ aceite_registrado: false }) }),
    );
  });

  it("organization_id in the body is refused, and nothing is written in any organization", async () => {
    fakeState.credenciais = [credencial()];
    const { status } = await patch({ ligado: true, aceite_lgpd: true, organization_id: OTHER_ORG });
    expect(status).toBe(422);
    expect(writes()).toEqual([]);
  });

  it("turning it off and switching the mode each audit with their own action", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };

    await patch({ modo: "decide" });
    expect(audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "ai.jev.modo_alterado",
        metadata: expect.objectContaining({ modo: "decide", modo_anterior: "observacao" }),
      }),
    );

    await patch({ ligado: false });
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: "ai.jev.desligado" }));
    expect((fakeState.settings.jev as Row).ligado).toBe(false);
    // Turning it off doesn't erase the consent: it records what was consented to, and when.
    expect((fakeState.settings.jev as Row).aceite).toEqual(OLD_CONSENT);
  });

  it("a body with nothing to change is refused", async () => {
    expect((await patch({})).status).toBe(422);
    expect((await patch({ aceite_lgpd: true })).status).toBe(422);
  });
});

describe("PATCH — switching the origin to OpenRouter with consent already recorded (#2964)", () => {
  beforeEach(() => {
    fakeState.credenciais = [credencial({ provider: "openrouter", label: "Conversation" })];
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
  });

  it("without aceite_lgpd, the switch is refused with jev_exige_aceite and nothing is written", async () => {
    const { status, corpo: body } = await patch({ origem: "openrouter" });
    expect(status).toBe(422);
    expect(body.error.code).toBe("jev_exige_aceite");
    expect(body.error.message).toMatch(/Through OpenRouter, each customer message goes, one at a time and without the rest of the conversation, to TypeSafe AI, through OpenRouter, in the United States\./);
    expect(writes()).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("with aceite_lgpd, it switches and re-records the consent with who and when", async () => {
    const { status, corpo: body } = await patch({ origem: "openrouter", aceite_lgpd: true });
    expect(status).toBe(200);
    const jev = fakeState.settings.jev as Row;
    expect(jev.origem).toBe("openrouter");
    expect(body.data.config.aceite.por).toBe(USER_ID);
    expect(body.data.config.aceite.em).not.toBe(OLD_CONSENT.em);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.jev.origem_alterada",
        metadata: expect.objectContaining({ aceite_registrado: true }),
      }),
    );
  });
});

describe("Jev per task in the route", () => {
  it("GET: each task with the state that holds now — mood, through `modo`, with nothing stored", async () => {
    expect((await readRoute()).corpo.data.por_tarefa).toEqual([
      expect.objectContaining({ id: "clima", ponto: "sentiment_classify", estado: "desligada", novo: false }),
      expect.objectContaining({ id: "manipulacao", ponto: "jailbreak_detect", estado: "desligada", novo: false }),
      expect.objectContaining({ id: "roteador", ponto: "intent_router", estado: "desligada", novo: false }),
      // The cascading ones have no point: they follow a rule without AI.
      expect.objectContaining({ id: "humano", ponto: null, estado: "desligada", novo: false }),
      expect.objectContaining({ id: "opt_out", ponto: null, estado: "desligada", novo: false }),
      expect.objectContaining({ id: "followup", ponto: "followup_classify", estado: "desligada", novo: false }),
      // The field check (#2234) has "conversation" scope: it starts off until its own consent.
      expect.objectContaining({ id: "campo_do_negocio", ponto: null, estado: "desligada", novo: false }),
      // The held message's urgency signal (#2232): also cascading, also with no point.
      expect.objectContaining({ id: "sinal_de_urgencia", ponto: null, estado: "desligada", novo: false }),
      // The fact check (#2231) fits each message's consent, but with Jev off nothing runs.
      expect.objectContaining({ id: "afirmacao_de_fato", ponto: "afirmacao_de_fato", estado: "desligada", novo: false }),
    ]);

    fakeState.settings = { jev: { ligado: true, modo: "decide", aceite: OLD_CONSENT } };
    const [mood] = (await readRoute()).corpo.data.por_tarefa;
    expect(mood).toMatchObject({ id: "clima", estado: "decidindo", novo: false, rotulo: "Measure the conversation's mood" });
  });

  it("GET: with Jev off, `ao_ligar` says how each task comes back — mood that was turned off doesn't come back through `modo`", async () => {
    fakeState.settings = { jev: { ligado: false, modo: "decide", aceite: OLD_CONSENT } };
    expect((await readRoute()).corpo.data.por_tarefa[0]).toMatchObject({ estado: "desligada", ao_ligar: "decidindo" });

    fakeState.settings = {
      jev: { ligado: false, modo: "decide", aceite: OLD_CONSENT, tarefas: { clima: { estado: "desligada" } } },
    };
    expect((await readRoute()).corpo.data.por_tarefa[0]).toMatchObject({ estado: "desligada", ao_ligar: "desligada" });
  });

  it("GET: `tarefas` keeps the wave-1 shape (the page open during the update reads it)", async () => {
    expect((await readRoute()).corpo.data.tarefas).toEqual([
      expect.objectContaining({ id: "sentiment_classify", rotulo: "Measure the conversation's mood" }),
      expect.objectContaining({ id: "jailbreak_detect", rotulo: "Detect manipulation attempts" }),
      expect.objectContaining({ id: "intent_router", rotulo: "Choose which agent handles it" }),
      expect.objectContaining({ id: "followup_classify", rotulo: "Read the follow-up reply" }),
      expect.objectContaining({ id: "afirmacao_de_fato", rotulo: "Check factual claims in the reply" }),
    ]);
  });

  it("GET: manipulation, when new, starts out observing alone with Jev turned on under each message's consent (R7)", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "decide", aceite: OLD_CONSENT } };
    const manipulation = (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "manipulacao");
    // Mood deciding doesn't make the new task decide.
    expect(manipulation).toMatchObject({ estado: "observando", novo: true });
  });

  it("GET: mood agreement declares the sample cap when it hits it — and only then", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    fakeState.mensagens = Array.from({ length: 500 }, () => ({ nota: 0.9, nota_do_jev: 0.8 }));
    const full = (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "clima");
    expect(full.observacao).toMatchObject({ comparadas: 500, teto_da_amostra: 500 });
    fakeState.mensagens = Array.from({ length: 499 }, () => ({ nota: 0.9, nota_do_jev: 0.8 }));
    const below = (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "clima");
    expect(below.observacao).not.toHaveProperty("teto_da_amostra");
  });

  it("GET: manipulation agreement comes from jev_observacoes, with no pair out of the count", async () => {
    const obs = (concordou: boolean | null, organization_id = ORG, labels: Row = {}): Row => ({
      organization_id,
      tarefa: "manipulacao",
      concordou,
      rotulo_jev: "none",
      rotulo_atual: concordou === null ? null : "none",
      ...labels,
    });
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    fakeState.observacoes = [
      obs(true),
      obs(true),
      // Only Jev raised the strong one: that's what deciding changes in manipulation.
      obs(false, ORG, { rotulo_jev: "high", rotulo_atual: "low" }),
      // No pair: counts for nothing.
      obs(null, ORG, { rotulo_jev: "high" }),
      obs(true, OTHER_ORG),
    ];

    const d = (await readRoute()).corpo.data;
    const manipulation = d.por_tarefa.find((t: { id: string }) => t.id === "manipulacao");
    expect(manipulation.observacao).toEqual({ dias: 30, comparadas: 3, concordaram: 2, so_o_jev_alto: 1 });
    // The router doesn't have this count: deciding on it swaps the choice, it doesn't add an alert.
    const router = d.por_tarefa.find((t: { id: string }) => t.id === "roteador");
    expect(router.observacao).not.toHaveProperty("so_o_jev_alto");
    // The mood one is still the one from the scores, also in `numeros` (the wave-1 shape).
    const mood = d.por_tarefa.find((t: { id: string }) => t.id === "clima");
    expect(mood.observacao).toEqual(d.numeros.observacao);
    const jevReads = fakeState.consultas.filter((c) => c.tabela === "jev_observacoes");
    expect(jevReads.every((c) => c.cliente === "sessao" && c.eq.some(([col, v]) => col === "organization_id" && v === ORG))).toBe(true);
    expect(jevReads.every((c) => c.gte.some(([col]) => col === "created_at"))).toBe(true);
  });

  it("GET: manipulation with the anti-manipulation layer turned off by the organization says it doesn't run", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    const withoutLayer = async () =>
      (await readRoute()).corpo.data.por_tarefa.map((t: { id: string; sem_camada: boolean }) => [t.id, t.sem_camada]);
    // With no choice from the organization, the worker's default holds: the layer runs.
    expect(await withoutLayer()).toEqual([
      ["clima", false],
      ["manipulacao", false],
      ["roteador", false],
      ["humano", false],
      ["opt_out", false],
      ["followup", false],
      ["campo_do_negocio", false],
      ["sinal_de_urgencia", false],
      ["afirmacao_de_fato", false],
    ]);
    fakeState.camadas = [
      { organization_id: ORG, layer: "jailbreak", enabled: false },
      { organization_id: OTHER_ORG, layer: "jailbreak", enabled: true },
    ];
    expect(await withoutLayer()).toEqual([
      ["clima", false],
      ["manipulacao", true],
      ["roteador", false],
      ["humano", false],
      ["opt_out", false],
      ["followup", false],
      ["campo_do_negocio", false],
      ["sinal_de_urgencia", false],
      ["afirmacao_de_fato", false],
    ]);
  });

  it("GET: the router, in a company with no active intent router, says it doesn't run", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    const withoutRouter = async () =>
      (await readRoute()).corpo.data.por_tarefa.map((t: { id: string; sem_roteador: boolean }) => [t.id, t.sem_roteador]);
    expect(await withoutRouter()).toEqual([
      ["clima", false],
      ["manipulacao", false],
      ["roteador", true],
      ["humano", false],
      ["opt_out", false],
      ["followup", false],
      ["campo_do_negocio", false],
      ["sinal_de_urgencia", false],
      ["afirmacao_de_fato", false],
    ]);
    // Another company's active one doesn't count — the filter is the session's.
    const intencoes = (n: number) => [{ count: n }];
    fakeState.roteadores = [{ organization_id: OTHER_ORG, is_active: true, id: "r-outra", intencoes: intencoes(2) }];
    expect(await withoutRouter()).toEqual([
      ["clima", false],
      ["manipulacao", false],
      ["roteador", true],
      ["humano", false],
      ["opt_out", false],
      ["followup", false],
      ["campo_do_negocio", false],
      ["sinal_de_urgencia", false],
      ["afirmacao_de_fato", false],
    ]);
    fakeState.roteadores.push({ organization_id: ORG, is_active: true, id: "r-vazio", intencoes: intencoes(0) });
    expect((await withoutRouter())[2]).toEqual(["roteador", true]);
    fakeState.roteadores.push({ organization_id: ORG, is_active: true, id: "r-cheio", intencoes: intencoes(255) });
    expect((await withoutRouter())[2]).toEqual(["roteador", true]);
    fakeState.roteadores.push({ organization_id: ORG, is_active: true, id: "r-nossa", intencoes: intencoes(2) });
    expect(await withoutRouter()).toEqual([
      ["clima", false],
      ["manipulacao", false],
      ["roteador", false],
      ["humano", false],
      ["opt_out", false],
      ["followup", false],
      ["campo_do_negocio", false],
      ["sinal_de_urgencia", false],
      ["afirmacao_de_fato", false],
    ]);
    // And the card keeps saying the task observes: that's what it does when there's a router.
    const router = (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "roteador");
    expect(router).toMatchObject({ estado: "observando", novo: true });
  });

  it("GET: the follow-up one, with no published follow-up with the \"Classify (AI)\" step, says it doesn't run", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    const graph = (...tipos: string[]) => ({
      versao: {
        graph: { nodes: tipos.map((type, i) => ({ id: `n${i}`, type, config: { classes: ["quer", "não quer"] } })) },
      },
    });
    const withoutFlow = async () =>
      (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "followup").sem_fluxo;

    expect(await withoutFlow()).toBe(true);
    // Another company's doesn't count; ours without the step, or without an active version, doesn't either.
    fakeState.fluxos = [
      { organization_id: OTHER_ORG, status: "active", ...graph("trigger", "ai_classify") },
      { organization_id: ORG, status: "active", ...graph("trigger", "action", "end") },
      { organization_id: ORG, status: "active", versao: null },
    ];
    expect(await withoutFlow()).toBe(true);
    fakeState.fluxos.push({ organization_id: ORG, status: "active", ...graph("trigger", "action", "ai_classify") });
    expect(await withoutFlow()).toBe(false);
    // Only the follow-up one has this reason.
    const others = (await readRoute()).corpo.data.por_tarefa.filter((t: { id: string }) => t.id !== "followup");
    expect(others.every((t: { sem_fluxo: boolean }) => t.sem_fluxo === false)).toBe(true);
    // The read is the session's, of its organization, and only of the published one.
    const pointerReads = fakeState.consultas.filter((c) => c.tabela === "followup_flow_pointers");
    expect(pointerReads.length, "a leitura dos follow-ups (controle positivo)").toBeGreaterThan(0);
    expect(
      pointerReads.every(
        (c) =>
          c.cliente === "sessao" &&
          c.eq.some(([col, v]) => col === "organization_id" && v === ORG) &&
          c.eq.some(([col, v]) => col === "status" && v === "active"),
      ),
    ).toBe(true);
  });

  it("GET: the follow-up one RUNS while any enrollment is running on a version with the step, even with none published", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    const version = (...tipos: string[]) => ({
      graph: { nodes: tipos.map((type, i) => ({ id: `n${i}`, type, config: { classes: ["quer", "não quer"] } })) },
    });
    const withoutFlow = async () =>
      (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "followup").sem_fluxo;

    // The follow-up was disabled (none published); the enrollment keeps running on the version with the step.
    fakeState.versoesEmCurso = [{ organization_id: ORG, ...version("trigger", "action", "end") }];
    expect(await withoutFlow()).toBe(true);
    fakeState.versoesEmCurso.push({ organization_id: ORG, ...version("trigger", "action", "ai_classify") });
    expect(await withoutFlow()).toBe(false);

    // The read is the session's, of its organization, only of the enrollments still running.
    const versionReads = fakeState.consultas.filter((c) => c.tabela === "followup_flow_versions");
    expect(versionReads.length, "a leitura das versões em curso (controle positivo)").toBeGreaterThan(0);
    expect(
      versionReads.every(
        (c) =>
          c.cliente === "sessao" &&
          c.eq.some(([col, v]) => col === "organization_id" && v === ORG) &&
          c.nao.some(([col, v]) => col === "inscricoes.status" && v === "(completed,cancelled,dead)"),
      ),
    ).toBe(true);
  });

  it("GET: follow-up agreement comes from jev_observacoes, without the strong alert count", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    fakeState.observacoes = [
      { organization_id: ORG, tarefa: "followup", concordou: true, rotulo_jev: "quer", rotulo_atual: "quer" },
      { organization_id: ORG, tarefa: "followup", concordou: false, rotulo_jev: "quer", rotulo_atual: "não quer" },
      // No pair (the usual AI didn't classify): out of the count.
      { organization_id: ORG, tarefa: "followup", concordou: null, rotulo_jev: "quer", rotulo_atual: null },
      { organization_id: OTHER_ORG, tarefa: "followup", concordou: true, rotulo_jev: "quer", rotulo_atual: "quer" },
    ];
    const followup = (await readRoute()).corpo.data.por_tarefa.find((t: { id: string }) => t.id === "followup");
    expect(followup.observacao).toEqual({ dias: 30, comparadas: 2, concordaram: 1 });
    expect(followup).toMatchObject({ estado: "observando", novo: true, percebidos: null });
  });

  it("GET: in cascading tasks, the noticed requests and their conversations — never an agreement", async () => {
    const obs = (task: string, jevLabel: string, conversation: string, organization_id = ORG): Row => ({
      organization_id,
      tarefa: task,
      rotulo_jev: jevLabel,
      rotulo_atual: "nao",
      concordou: jevLabel === "nao",
      conversation_id: conversation,
      created_at: "2026-09-25T12:00:00.000Z",
    });
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    fakeState.observacoes = [
      // The most recent first, as the database's `order` returns.
      obs("humano", "sim", "c-1"),
      obs("humano", "sim", "c-1"),
      obs("humano", "sim", "c-2"),
      obs("humano", "sim", "c-3"),
      obs("humano", "sim", "c-4"),
      obs("humano", "sim", "c-5"),
      obs("humano", "sim", "c-6"),
      // Below the cut: not a noticed request.
      obs("humano", "nao", "c-7"),
      obs("opt_out", "sim", "c-8"),
      obs("humano", "sim", "c-9", OTHER_ORG),
    ];

    const d = (await readRoute()).corpo.data;
    const human = d.por_tarefa.find((t: { id: string }) => t.id === "humano");
    expect(human).toMatchObject({ estado: "observando", novo: true, observacao: null });
    expect(human.percebidos.dias).toBe(30);
    expect(human.percebidos.mensagens).toBe(7);
    expect(human.percebidos.conversas.map((c: { href: string }) => c.href)).toEqual([
      "/app/inbox/c-1",
      "/app/inbox/c-2",
      "/app/inbox/c-3",
      "/app/inbox/c-4",
      "/app/inbox/c-5",
    ]);
    const optOut = d.por_tarefa.find((t: { id: string }) => t.id === "opt_out");
    expect(optOut.percebidos).toMatchObject({ mensagens: 1, conversas: [{ href: "/app/inbox/c-8" }] });
    // The other tasks have no noticed requests.
    expect(d.por_tarefa.find((t: { id: string }) => t.id === "manipulacao").percebidos).toBeNull();
    const noticedReads = fakeState.consultas.filter((c) => c.tabela === "jev_observacoes" && !c.head);
    expect(noticedReads.length, "a leitura dos pedidos percebidos (controle positivo)").toBe(3);
    expect(
      noticedReads.every(
        (c) =>
          c.cliente === "sessao" &&
          c.eq.some(([col, v]) => col === "organization_id" && v === ORG) &&
          c.eq.some(([col, v]) => col === "rotulo_jev" && v === "sim") &&
          c.gte.some(([col]) => col === "created_at"),
      ),
    ).toBe(true);
  });

  it.each([
    ["ninguém no ar sem pausa", {}, false, "ninguem_no_ar"],
    ["o atendimento com um sistema de fora", { ai_dispatch_mode: "external" }, true, "externo"],
    ["há quem atenda (controle)", {}, true, null],
    ["o modo nativo dito por extenso, e há quem atenda (controle)", { ai_dispatch_mode: "native" }, true, null],
  ] as const)("GET: the reason request tasks do not run — %s", async (_case, settings, anyoneAnswering, motivo) => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT }, ...settings };
    vi.mocked(hasOrganizationCoverage).mockResolvedValue(anyoneAnswering);
    const d = (await readRoute()).corpo.data;
    const reasons = Object.fromEntries(d.por_tarefa.map((t: { id: string; sem_atendente: unknown }) => [t.id, t.sem_atendente]));
    expect(reasons).toEqual({
      clima: null,
      manipulacao: null,
      roteador: null,
      humano: motivo,
      opt_out: motivo,
      followup: null,
      campo_do_negocio: null,
      sinal_de_urgencia: motivo,
      afirmacao_de_fato: null,
    });
    // The organization is the session's, and the question is the worker gate's.
    expect(vi.mocked(hasOrganizationCoverage).mock.calls.map(([, org]) => org)).toEqual([ORG]);
  });

  it("GET: without knowing whether anyone answers (the database down), the card doesn't claim 'Doesn't run'", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    vi.mocked(getRequestPool).mockImplementationOnce(() => {
      throw new Error("SUPABASE_DB_URL ausente");
    });
    const { status, corpo: body } = await readRoute();
    expect(status).toBe(200);
    expect(body.data.por_tarefa.find((t: { id: string }) => t.id === "humano").sem_atendente).toBeNull();
  });

  it("GET: the requests call's failure shows with its name, not raw", async () => {
    fakeState.settings = { jev: { ligado: true, aceite: OLD_CONSENT } };
    fakeState.llmCalls = [call({ purpose: "jev_pedidos", status: "erro", error_code: "jev_sem_credito" })];
    expect((await readRoute()).corpo.data.ultima_falha).toMatchObject({
      motivo: "jev_sem_credito",
      tarefa: "Detect client requests",
    });
  });

  it("PATCH: the cascading task accepts deciding (Warn the team), stores only it and audits", async () => {
    fakeState.credenciais = [credencial()];
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    for (const task of ["humano", "opt_out"]) {
      const accepted = await patch({ tarefa: task, estado: "decidindo" });
      expect(accepted.status, task).toBe(200);
      expect(accepted.corpo.data.alterado, task).toBe(true);
    }
    expect(fakeState.settings.jev).toMatchObject({
      modo: "observacao",
      tarefas: { humano: { estado: "decidindo" }, opt_out: { estado: "decidindo" } },
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.jev.tarefa_alterada",
        metadata: expect.objectContaining({ tarefa: "opt_out", estado: "decidindo" }),
      }),
    );
    // And it goes back to only observing the same way.
    expect((await patch({ tarefa: "humano", estado: "observando" })).status).toBe(200);
    expect((fakeState.settings.jev as { tarefas: Row }).tarefas).toMatchObject({ humano: { estado: "observando" } });
  });

  it("PATCH: deciding on the follow-up one is refused (422, jev_tarefa_so_observa), without writing or auditing", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    const refused = await patch({ tarefa: "followup", estado: "decidindo" });
    expect(refused.status).toBe(422);
    expect(refused.corpo.error.code).toBe("jev_tarefa_so_observa");
    expect(refused.corpo.error.message).toBe(FOLLOWUP_TASK.soObserva);
    expect(writes()).toEqual([]);
    expect(audit).not.toHaveBeenCalled();

    // Pausing and going back to observing still hold.
    expect((await patch({ tarefa: "followup", estado: "desligada" })).status).toBe(200);
    expect((fakeState.settings.jev as { tarefas: Row }).tarefas).toMatchObject({ followup: { estado: "desligada" } });
    expect((await patch({ tarefa: "followup", estado: "observando" })).status).toBe(200);
    // And the others keep accepting deciding (control).
    expect((await patch({ tarefa: "roteador", estado: "decidindo" })).status).toBe(200);
  });

  it("PATCH: the follow-up refusal falls back to English for a legacy es locale", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    vi.mocked(requireRole).mockResolvedValueOnce({
      ok: true,
      user: { id: USER_ID, idioma: "es" },
      org: { orgId: ORG, role: "admin" },
    } as unknown as Awaited<ReturnType<typeof requireRole>>);
    const refused = await patch({ tarefa: "followup", estado: "decidindo" });
    expect(refused.status).toBe(422);
    expect(refused.corpo.error.message).toMatch(/^In this version, Jev only observes this task:/);
  });

  it("PATCH of one task: stores only it, mirrors mood into `modo` and audits with the task", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    const { status, corpo: body } = await patch({ tarefa: "clima", estado: "decidindo" });

    expect(status).toBe(200);
    expect(body.data.alterado).toBe(true);
    expect(fakeState.settings.jev).toMatchObject({
      ligado: true,
      modo: "decide",
      aceite: OLD_CONSENT,
      tarefas: { clima: { estado: "decidindo", alterado_por: USER_ID } },
    });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.jev.tarefa_alterada",
        organizationId: ORG,
        metadata: expect.objectContaining({
          tarefa: "clima",
          estado: "decidindo",
          estado_anterior: "observando",
          modo: "decide",
          modo_anterior: "observacao",
        }),
      }),
    );
  });

  it("PATCH of a task already in that state writes nothing and audits nothing", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "decide", aceite: OLD_CONSENT } };
    const { status, corpo: body } = await patch({ tarefa: "clima", estado: "decidindo" });
    expect(status).toBe(200);
    expect(body.data.alterado).toBe(false);
    expect(writes()).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("switching `modo` after storing per task takes the task along", async () => {
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    await patch({ tarefa: "clima", estado: "decidindo" });
    await patch({ modo: "observacao" });
    expect(fakeState.settings.jev).toMatchObject({ modo: "observacao", tarefas: { clima: { estado: "observando" } } });
    expect(audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "ai.jev.modo_alterado",
        metadata: expect.objectContaining({ tarefa: "clima", estado_anterior: "decidindo" }),
      }),
    );
  });

  it.each([
    ["tarefa sem estado", { tarefa: "clima" }],
    ["estado sem tarefa", { estado: "decidindo" }],
    ["tarefa e `modo` juntos", { tarefa: "clima", estado: "decidindo", modo: "decide" }],
    ["tarefa que não existe", { tarefa: "futura", estado: "observando" }],
    ["estado que não existe", { tarefa: "clima", estado: "turbo" }],
  ])("%s is rejected without writing", async (_case, body) => {
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    expect((await patch(body)).status).toBe(422);
    expect(writes()).toEqual([]);
  });

  it("a manager doesn't change a task", async () => {
    role = "manager";
    fakeState.settings = { jev: { ligado: true, modo: "observacao", aceite: OLD_CONSENT } };
    expect((await patch({ tarefa: "clima", estado: "decidindo" })).status).toBe(403);
    expect(writes()).toEqual([]);
  });

  it("the new consent records the scope the screen text describes: each message, alone", async () => {
    fakeState.credenciais = [credencial()];
    await patch({ ligado: true, aceite_lgpd: true });
    expect((fakeState.settings.jev as Row).aceite).toMatchObject({ por: USER_ID, alcance: "mensagem" });
  });
});


describe("Jev mode with on-demand backup", () => {
  it("an existing installation keeps comparing until the admin chooses, and the change is audited", async () => {
    fakeState.settings.jev = { ligado: true, aceite: OLD_CONSENT,
      tarefas: { roteador: { estado: "decidindo" } } };
    expect((await readRoute()).corpo.data.config.modo_roteador).toBe("comparacao");
    const didChange = await patch({ modo_roteador: "sob_demanda" });
    expect(didChange.status).toBe(200);
    expect(didChange.corpo.data.config.modo_roteador).toBe("sob_demanda");
    expect((await readRoute()).corpo.data.config.modo_roteador).toBe("sob_demanda");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ modo_roteador: "sob_demanda", modo_roteador_anterior: "comparacao" }),
    }));
    expect((await patch({ modo_roteador: "sob_demanda" })).corpo.data.alterado).toBe(false);
    expect((await patch({ modo_roteador: "comparacao" })).corpo.data.config.modo_roteador).toBe("comparacao");
  });

  it("without the usual AI (decision B), on-demand is refused with the reason, and the GET says it's missing", async () => {
    hasMainAi.mockResolvedValue(false);
    try {
      fakeState.settings.jev = { ligado: true, aceite: OLD_CONSENT, tarefas: { roteador: { estado: "decidindo" } } };
      const before = structuredClone(fakeState.settings);
      const refused = await patch({ modo_roteador: "sob_demanda" });
      expect(refused.status).toBe(422);
      expect(refused.corpo.error.code).toBe("jev_sem_ia_de_sempre");
      expect(refused.corpo.error.message).toContain("Without your usual AI, Jev doesn't choose the agent on its own:");
      expect(fakeState.settings).toEqual(before);
      expect(audit).not.toHaveBeenCalled();
      expect((await readRoute()).corpo.data.roteador_tem_ia_de_sempre).toBe(false);
      // Going back to comparing never depends on it.
      fakeState.settings.jev = { ...(fakeState.settings.jev as Row), modo_roteador: "sob_demanda" };
      expect((await patch({ modo_roteador: "comparacao" })).status).toBe(200);
    } finally {
      hasMainAi.mockResolvedValue(true);
    }
  });

  it("with the usual AI, the GET says it exists", async () => {
    expect((await readRoute()).corpo.data.roteador_tem_ia_de_sempre).toBe(true);
  });

  it("only admin changes the mode, and an unknown value isn't accepted", async () => {
    role = "manager";
    expect((await patch({ modo_roteador: "sob_demanda" })).status).toBe(403);
    role = "admin";
    expect((await patch({ modo_roteador: "mais_rapido" })).status).toBe(422);
    expect(audit).not.toHaveBeenCalled();
  });
});
