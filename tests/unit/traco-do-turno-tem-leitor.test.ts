import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { AI_TELEMETRY_RETENTION_DAYS: undefined } }));

const { GET } = await import("@/app/api/v1/ai/turn-traces/route");
const { COLUNAS_DO_TRACO: COLUMNS_TRACO, LIMITE_MAXIMO: LIMIT_MAXIMUM } =
  await import("@/lib/agent-engine/agent/recibo-do-traco");
const { JANELA_PADRAO_DIAS: WINDOW_PATTERN_DAYS, janelaDaLeitura: windowOfReading } = await import("@/lib/retencao/janela-do-traco");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const JOB = "66666666-6666-4666-8666-666666666666";

type Call = { metodo: string; args: unknown[] };


function databaseFalse(rows: Record<string, unknown>[] = []) {
  const calls: Call[] = [];
  const functionObjectnativecode: Record<string, unknown> = {};
  for (const metodo of ["select", "eq", "gte", "lt", "order", "limit"]) {
    functionObjectnativecode[metodo] = (...args: unknown[]) => {
      calls.push({ metodo, args });
      return functionObjectnativecode;
    };
  }
  functionObjectnativecode.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(resolve);
  const customer = {
    from: (table: string) => {
      calls.push({ metodo: "from", args: [table] });
      return functionObjectnativecode;
    },
  };
  return { chamadas: calls, cliente: customer };
}

const callsOf = (calls: Call[], metodo: string) =>
  calls.filter((c) => c.metodo === metodo);
const argsOf = (calls: Call[], metodo: string) =>
  callsOf(calls, metodo).map((c) => c.args);

function session() {
  return {
    ok: true as const,
    user: { id: "11111111-1111-4111-8111-111111111111", idioma: "pt-BR" as const },
    org: { orgId: ORG_ID, role: "manager" as const },
  };
}

async function ask(qs = "") {
  return GET(new NextRequest(`http://localhost/api/v1/ai/turn-traces${qs}`));
}

const body = async (response: Response) =>
  ((await response.json()) as { data: Record<string, unknown> }).data;

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue(session() as never);
});

describe("the reader reads the session organization", () => {
  it("the query filters organization_id by session — never by order", async () => {
    const { chamadas: calls, cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const response = await ask(`?conversation_id=${CONVERSATION}`);
    expect(response.status).toBe(200);

    expect(argsOf(calls, "from")).toEqual([["agent_turn_traces"]]);
    expect(argsOf(calls, "eq")).toContainEqual(["organization_id", ORG_ID]);

    expect(argsOf(calls, "select")).toEqual([[COLUMNS_TRACO]]);
  });

  it("without a session, the gate response goes up entirely (does not consult the bank)", async () => {
    const denied = { ok: false as const, response: new Response("nope", { status: 403 }) };
    vi.mocked(requireRole).mockResolvedValue(denied as never);
    const { chamadas: calls, cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const response = await ask();
    expect(response.status).toBe(403);
    expect(callsOf(calls, "from")).toHaveLength(0);
  });
});

describe("screen filters become clauses", () => {
  it("conversation, contact, job, status and type of execution", async () => {
    const { chamadas: calls, cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);

    await ask(
      `?conversation_id=${CONVERSATION}&contact_id=${CONTACT}&job_id=${JOB}&status=failed&tipo=previa&limite=10`,
    );

    const eqs = argsOf(calls, "eq");
    expect(eqs).toContainEqual(["conversation_id", CONVERSATION]);
    expect(eqs).toContainEqual(["contact_id", CONTACT]);
    expect(eqs).toContainEqual(["job_id", JOB]);
    expect(eqs).toContainEqual(["status", "failed"]);

    expect(eqs).toContainEqual(["is_dry_run", true]);
    expect(argsOf(calls, "limit")).toEqual([[10]]);
    expect(argsOf(calls, "order")).toEqual([["created_at", { ascending: false }]]);
  });

  it("type=real and type=previous are not confused", async () => {
    const { chamadas: calls, cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);
    await ask("?tipo=real");
    expect(argsOf(calls, "eq")).toContainEqual(["is_dry_run", false]);
  });
});

describe("the limit is validated — Number() is not loose", () => {
  it.each(["0", "-5", "201", "abc", "1.5"])("limite=%s → 422", async (bruto) => {
    const { cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const response = await ask(`?limite=${bruto}`);
    expect(response.status).toBe(422);
    expect(LIMIT_MAXIMUM).toBe(200);
  });

  it("no limit, default is 50", async () => {
    const { chamadas: calls, cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);
    await ask();
    expect(argsOf(calls, "limit")).toEqual([[50]]);
  });
});

describe("the reader's window is the pruning window", () => {
  it("the default is the same default as AI_TELEMETRY_RETENTION_DAYS (400)", async () => {
    const { cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const data = await body(await ask());


    expect(data.retencao_dias).toBe(400);
    expect(data.truncado_pela_retencao).toBe(false);
    expect((data.janela as { dias: number }).dias).toBe(WINDOW_PATTERN_DAYS);
  });

  it("asking beyond retention is TRUNCATED and said, not silenced", async () => {
    const { chamadas: calls, cliente: customer } = databaseFalse();
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const data = await body(await ask("?desde=2024-01-01"));
    expect(data.truncado_pela_retencao).toBe(true);

    expect((data.janela as { de: string }).de > "2024-01-01").toBe(true);
    const [since] = argsOf(calls, "gte")[0] as [string];
    expect(since > "2024-01-01").toBe(true);
  });

  it("WindowOfReading is pure: same input, same output", () => {
    const now = new Date("2026-10-26T12:00:00.000Z");
    const a = windowOfReading({}, 400, now);
    const b = windowOfReading({}, 400, now);
    expect(a).toEqual(b);
    expect(a.dias).toBe(WINDOW_PATTERN_DAYS);

    expect(windowOfReading({ desde: "2026-10-16" }, 400, now).truncada).toBe(false);

    expect(windowOfReading({ desde: "2025-06-01" }, 400, now).truncada).toBe(true);
  });
});

describe("the empty case tells you why it is empty", () => {
  it("with no dash in the window: named reason, empty list and 200", async () => {
    const { cliente: customer } = databaseFalse([]);
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const response = await ask();
    expect(response.status).toBe(200);
    const data = await body(response);
    expect(data.tracos).toEqual([]);
    expect(data.total).toBe(0);
    expect(data.motivo_do_vazio).toBe("nenhum_turno_na_janela");
  });

  it("Truncated but still consultable window does not state that there was a purge", async () => {
    const { cliente: customer } = databaseFalse([]);
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const data = await body(await ask("?desde=2023-01-01"));
    expect(data.motivo_do_vazio).toBe("nenhum_turno_na_janela");
  });

  it("with a dash, the reason for the void is null (the opposite must also be measured)", async () => {
    const { cliente: customer } = databaseFalse([
      { id: "t1", status: "completed", created_at: "2026-10-26T10:00:00Z" },
    ]);
    vi.mocked(createClient).mockResolvedValue(customer as never);

    const data = await body(await ask());
    expect(data.motivo_do_vazio).toBeNull();
    expect(data.total).toBe(1);
    expect((data.tracos as unknown[])[0]).toMatchObject({ id: "t1" });
  });
});

describe("the reader does not invent PII", () => {
  it("projection is shift METADATA — no message text columns", () => {


    expect(COLUMNS_TRACO).toContain("ferramentas");
    expect(COLUMNS_TRACO).toContain("tokens_in");
    expect(COLUMNS_TRACO).toContain("created_at");
    expect(COLUMNS_TRACO).not.toMatch(/\bbody\b|message_body|conteudo|texto_da_mensagem/);
  });
});
