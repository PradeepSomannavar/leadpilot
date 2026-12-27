import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { calculatePreview, readHistorySession } from "@/lib/channels/history/preview";
import { GET, POST } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/channels/history/preview", () => ({ readHistorySession: vi.fn(), calculatePreview: vi.fn() }));

const org = "11111111-1111-4111-8111-111111111111";
const otherOrg = "33333333-3333-4333-8333-333333333333";
const channel = "22222222-2222-4222-8222-222222222222";
const previaOk = { conversas: 4, mensagens: 120, audios: 7, imagens: 9, desde: "2026-07-22T00:00:00.000Z", parcial: false };

type Row = Record<string, unknown>;
let tableRows: Row[] = [];
let seq = 0;
const writes: Array<{ op: string; payload: Row; filtros: Record<string, unknown> }> = [];
// The analysis-round preview (migration 9350) and the jobs summary. Enqueueing
// returns what fits: the smaller of the requested limit and the round's capacity.
const ANALYSIS_PREVIEW = {
  nesta_rodada: 50,
  restantes: 70,
  pulados_recusa: 3,
  pulados_mais_novos: 2,
  em_andamento: 0,
  teto_da_rodada: 50,
  estimativa_cents: 120.5,
  gasto_do_mes_cents: 900,
  teto_mensal_cents: 5000,
};
const ANALYSIS_SUMMARY = { total: 0, pending: 0, running: 0, done: 0, failed: 0, dead: 0, gasto_cents: 0 };
let analysisPreview = { ...ANALYSIS_PREVIEW };
let analysisSummary = { ...ANALYSIS_SUMMARY };
const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({
  data:
    name === "fn_history_analysis_summary"
      ? analysisSummary
      : name === "fn_history_analysis_preview"
        ? analysisPreview
        : Math.min(Number(args.p_limite), analysisPreview.nesta_rodada),
  error: null,
}));

function query(op: "select" | "insert" | "update", payload?: Row) {
  const filters: Array<(l: Row) => boolean> = [];
  const observed: Record<string, unknown> = {};
  const run = async (single: boolean) => {
    const target = tableRows.filter((l) => filters.every((f) => f(l)));
    if (op === "insert") {
      const newRow = { id: `00000000-0000-4000-8000-00000000000${++seq}`, created_at: `2026-10-20T00:00:0${seq}Z`, cursor: {}, error: null, ...payload };
      tableRows.push(newRow);
      writes.push({ op, payload: payload!, filtros: observed });
      return { data: single ? newRow : [newRow], error: null };
    }
    if (op === "update") {
      writes.push({ op, payload: payload!, filtros: observed });
      if (payload!.status === "running") {
        const sessionId = target[0]?.channel_session_id;
        if (tableRows.some((l) => l.status === "running" && l.channel_session_id === sessionId && !target.includes(l))) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        }
      }
      target.forEach((l) => Object.assign(l, payload));
      return { data: single ? (target[0] ?? null) : target, error: null };
    }
    const ord = [...target].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return { data: single ? (ord[0] ?? null) : ord, error: null };
  };
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (k: string, v: unknown) => { observed[k] = v; filters.push((l) => l[k] === v); return q; },
    in: (k: string, vs: unknown[]) => { observed[k] = vs; filters.push((l) => vs.includes(l[k])); return q; },
    order: () => q,
    limit: () => q,
    maybeSingle: () => run(true),
    single: () => run(true),
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run(false).then(res, rej),
  };
  return q;
}

const context = (id = channel) => ({ params: Promise.resolve({ id }) });
const req = (body: unknown = {}, method = "POST") =>
  new NextRequest(`http://localhost/api/v1/channel-sessions/${channel}/historico`, method === "GET" ? { method } : { method, body: JSON.stringify(body) });
const asAdmin = (orgId = org, role = "admin") =>
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: "u1" }, org: { orgId, role } } as Awaited<ReturnType<typeof requireRole>>);
const row = (extra: Row = {}): Row => {
  const l = { id: `00000000-0000-4000-8000-0000000000a${tableRows.length}`, organization_id: org, channel_session_id: channel, status: "preview", days: 90, origin: "manual", scope: "crm_only", preview: previaOk, cursor: {}, error: null, created_at: `2026-10-19T00:00:0${tableRows.length}Z`, ...extra };
  tableRows.push(l);
  return l;
};
const actions = () => vi.mocked(audit).mock.calls.map(([a]) => a.action);

beforeEach(() => {
  vi.clearAllMocks();
  tableRows = [];
  seq = 0;
  writes.length = 0;
  analysisPreview = { ...ANALYSIS_PREVIEW };
  analysisSummary = { ...ANALYSIS_SUMMARY };
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  asAdmin();
  vi.mocked(readHistorySession).mockImplementation(async (_db, orgId, id) =>
    orgId === org && id === channel ? { guardarHistorico: true, nomeNoCanal: "sessao-1" } : null,
  );
  vi.mocked(calculatePreview).mockResolvedValue(previaOk);
  vi.mocked(createAdminClient).mockReturnValue({
    rpc,
    from: (t: string) => {
      if (t !== "history_imports") throw new Error(`tabela inesperada: ${t}`);
      return { select: () => query("select"), insert: (p: Row) => query("insert", p), update: (p: Row) => query("update", p) };
    },
  } as unknown as ReturnType<typeof createAdminClient>);
});

describe("history import routes (#999)", () => {
  it("a new preview while an import is running for the same number returns 409 without counting or writing", async () => {
    row({ status: "running" });
    const r = await POST(req({ acao: "previa", dias: 90 }), context());
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe("state_conflict");
    expect(calculatePreview).not.toHaveBeenCalled();
    expect(writes.filter((e) => e.op === "insert")).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("an import running for ANOTHER number does not block the preview", async () => {
    row({ status: "running", channel_session_id: "44444444-4444-4444-8444-444444444444" });
    expect((await POST(req({ acao: "previa", dias: 90 }), context())).status).toBe(200);
  });

  it("all four periods are accepted, including 180 days", async () => {
    for (const days of [30, 90, 180, 365]) {
      expect((await POST(req({ acao: "previa", dias: days }), context())).status).toBe(200);
      expect(vi.mocked(calculatePreview)).toHaveBeenLastCalledWith(expect.anything(), org, "so_crm", "sessao-1", days);
    }
    const inseridas = writes.filter((e) => e.op === "insert").map((e) => (e.payload as { days?: number }).days);
    expect(inseridas).toContain(180);
  });

  it("agents and managers receive 403 without touching the database or auditing", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden", "Acesso negado.", 403) });
    expect((await GET(req({}, "GET"), context())).status).toBe(403);
    expect((await POST(req({ acao: "previa", dias: 90 }), context())).status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.objectContaining({ resource: "channel_sessions", allowPlatformAdmin: true }));
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("admin is the gate: POST checks support before writing, while platform GET is read-only", async () => {
    const order: string[] = [];
    vi.mocked(requireSupportWrite).mockImplementation(async () => { order.push("suporte"); return null; });
    vi.mocked(requireRole).mockImplementation(async () => {
      order.push("papel");
      return { ok: true, user: { id: "u1" }, org: { orgId: org, role: "admin" } } as Awaited<ReturnType<typeof requireRole>>;
    });
    await POST(req({ acao: "previa", dias: 90 }), context());
    expect(order).toEqual(["suporte", "papel"]);
    expect(requireRole).toHaveBeenLastCalledWith("admin", expect.objectContaining({ resource: "channel_sessions", allowPlatformAdmin: true }));
    await GET(req({}, "GET"), context());
    expect(requireRole).toHaveBeenLastCalledWith("admin", expect.objectContaining({ resource: "channel_sessions", allowPlatformAdmin: "leitura" }));
  });

  it("support without write access is blocked before role checks and database access", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(fail("forbidden", "Somente leitura.", 403));
    expect((await POST(req({ acao: "previa", dias: 90 }), context())).status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("a database error while reading the session returns 500 without writing or auditing", async () => {
    vi.mocked(readHistorySession).mockRejectedValue(new Error("sessao_leitura: timeout"));
    expect((await GET(req({}, "GET"), context())).status).toBe(500);
    const r = await POST(req({ acao: "previa", dias: 90 }), context());
    expect(r.status).toBe(500);
    expect((await r.json()).error.code).toBe("internal_error");
    expect(writes).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a session from another organization returns 404 without writing or auditing", async () => {
    asAdmin(otherOrg);
    row({ organization_id: org });
    expect((await GET(req({}, "GET"), context())).status).toBe(404);
    for (const body of [{ acao: "previa", dias: 90 }, { acao: "importar", importacaoId: tableRows[0]!.id }, { acao: "cancelar", importacaoId: tableRows[0]!.id }]) {
      expect((await POST(req(body), context())).status).toBe(404);
    }
    expect(writes).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("an invalid body returns 422 without writing", async () => {
    for (const body of [{}, { acao: "previa", dias: 60 }, { acao: "importar" }, { acao: "apagar", importacaoId: channel }]) {
      expect((await POST(req(body), context())).status).toBe(422);
    }
    expect((await POST(req({ acao: "previa", dias: 90 }), context("nao-e-uuid"))).status).toBe(422);
    expect(writes).toEqual([]);
  });

  it("preview with 'Keep history' disabled returns 409 with the screen's message", async () => {
    vi.mocked(readHistorySession).mockResolvedValue({ guardarHistorico: false, nomeNoCanal: "sessao-1" });
    const r = await POST(req({ acao: "previa", dias: 90 }), context());
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain("Turn on 'Keep history' and connect the number again");
    expect(calculatePreview).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("a successful preview saves status 'previa' with its data for the path's organization and number, and audits", async () => {
    const r = await POST(req({ acao: "previa", dias: 90, organization_id: otherOrg }), context());
    expect(r.status).toBe(200);
    expect(calculatePreview).toHaveBeenCalledWith(expect.anything(), org, "so_crm", "sessao-1", 90);
    expect(tableRows).toHaveLength(1);
    expect(tableRows[0]).toMatchObject({ organization_id: org, channel_session_id: channel, status: "preview", days: 90, scope: "crm_only", preview: previaOk, created_by: "u1" });
    expect((await r.json()).data.importacao).toMatchObject({ status: "preview", preview: previaOk });
    expect(actions()).toEqual(["channel.historico_previa"]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: org, resourceType: "channel_session", resourceId: channel }));
  });

  it("a preview the channel cannot answer returns 502 without writing", async () => {
    vi.mocked(calculatePreview).mockRejectedValue(new Error("canal_chats_500"));
    expect((await POST(req({ acao: "previa", dias: 30 }), context())).status).toBe(502);
    expect(writes).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("importing changes 'previa' to 'rodando' without executing a round, and audits", async () => {
    const l = row();
    const r = await POST(req({ acao: "importar", importacaoId: l.id }), context());
    expect(r.status).toBe(200);
    expect(l.status).toBe("running");
    expect(writes.at(-1)!.filtros).toMatchObject({ id: l.id, organization_id: org, channel_session_id: channel, status: ["preview"] });
    expect(actions()).toEqual(["channel.historico_import_started"]);
  });

  it("a second import for the same connection returns 409", async () => {
    const a = row();
    const b = row();
    expect((await POST(req({ acao: "importar", importacaoId: a.id }), context())).status).toBe(200);
    const r = await POST(req({ acao: "importar", importacaoId: b.id }), context());
    expect(r.status).toBe(409);
    expect(b.status).toBe("preview");
    // The same import cannot be imported again either: it is no longer in preview.
    expect((await POST(req({ acao: "importar", importacaoId: a.id }), context())).status).toBe(409);
    expect(actions()).toEqual(["channel.historico_import_started"]);
  });

  it("an import for another number in the same organization returns 404", async () => {
    const l = row({ channel_session_id: "44444444-4444-4444-8444-444444444444" });
    expect((await POST(req({ acao: "importar", importacaoId: l.id }), context())).status).toBe(404);
    expect(l.status).toBe("preview");
  });

  it("cancellation applies to preview, running, and error states, but not completed", async () => {
    for (const status of ["preview", "running", "error"]) {
      tableRows = [];
      const l = row({ status });
      expect((await POST(req({ acao: "cancelar", importacaoId: l.id }), context())).status).toBe(200);
      expect(l.status).toBe("cancelled");
    }
    tableRows = [];
    const completed = row({ status: "completed" });
    expect((await POST(req({ acao: "cancelar", importacaoId: completed.id }), context())).status).toBe(409);
    expect(completed.status).toBe("completed");
    expect(actions()).toEqual(["channel.historico_import_cancelled", "channel.historico_import_cancelled", "channel.historico_import_cancelled"]);
  });

  it("resuming changes 'erro' to 'rodando' and clears the error; other states return 409", async () => {
    const l = row({ status: "error", error: "canal_chats_500" });
    expect((await POST(req({ acao: "retomar", importacaoId: l.id }), context())).status).toBe(200);
    expect(l).toMatchObject({ status: "running", error: null });
    expect((await POST(req({ acao: "retomar", importacaoId: l.id }), context())).status).toBe(409);
    expect(actions()).toEqual(["channel.historico_import_resumed"]);
  });

  it("GET returns the number's latest import and history setting", async () => {
    row({ status: "completed" });
    const latest = row({ status: "running" });
    const r = await GET(req({}, "GET"), context());
    expect(r.status).toBe(200);
    const { data } = await r.json();
    expect(data).toMatchObject({ guardar_historico: true, importacao: { id: latest.id, status: "running" } });
    expect(requireRole).toHaveBeenCalledWith("admin", expect.objectContaining({ allowPlatformAdmin: "leitura" }));
  });

  it("Spec 32: preview defaults to so_crm; 'todos' is explicit; an unsupported scope returns 422", async () => {
    expect((await POST(req({ acao: "previa", dias: 30 }), context())).status).toBe(200);
    expect((await POST(req({ acao: "previa", dias: 30, escopo: "todos" }), context())).status).toBe(200);
    expect((await POST(req({ acao: "previa", dias: 30, escopo: "algum" }), context())).status).toBe(422);
    const scopes = writes.filter((e) => e.op === "insert").map((e) => (e.payload as { scope?: string }).scope);
    expect(scopes).toEqual(["crm_only", "all"]);
    expect(vi.mocked(calculatePreview).mock.calls.map((c) => c[2] as string)).toEqual(["so_crm", "todos"]);
  });

  it("Spec 32: while recovery is pending, manual preview and import return 409 without touching the database", async () => {
    row({ origin: "outage", status: "waiting", days: null, scope: "crm_only", channel_session_id: channel });
    const previa = row({ status: "preview" });
    const r = await POST(req({ acao: "previa", dias: 90 }), context());
    expect(r.status).toBe(409);
    expect(calculatePreview).not.toHaveBeenCalled();
    const imp = await POST(req({ acao: "importar", importacaoId: previa.id }), context());
    expect(imp.status).toBe(409);
    expect(previa.status).toBe("preview");
    expect(actions()).toEqual([]);
  });

  it("Spec 32: cancellation accepts 'aguardando' (recovery)", async () => {
    const l = row({ origin: "outage", status: "waiting", days: null });
    expect((await POST(req({ acao: "cancelar", importacaoId: l.id }), context())).status).toBe(200);
    expect(l.status).toBe("cancelled");
    expect(actions()).toEqual(["channel.historico_import_cancelled"]);
  });

  it("Spec 32: GET returns the latest manual import and, separately, the open recovery import", async () => {
    const manual = row({ status: "completed" });
    const recovery = row({ origin: "outage", status: "running", days: null, scope: "crm_only" });
    const r = await GET(req({}, "GET"), context());
    const { data } = await r.json();
    expect(data.importacao).toMatchObject({ id: manual.id, origin: "manual" });
    expect(data.recuperacao_da_queda).toMatchObject({ id: recovery.id, origin: "outage", status: "running" });
    expect(data.analise).toMatchObject({ total: 0, done: 0 });
  });

  it("analysis starts only for a completed manual import belonging to the organization", async () => {
    const completed = row({ status: "completed", origin: "manual" });
    const r = await POST(req({ acao: "analisar", importacaoId: completed.id, clientesConfirmados: 50 }), context());
    expect(r.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("fn_enqueue_history_analysis", {
      p_org: org,
      p_importacao: completed.id,
      p_limite: 50,
    });
    expect(actions()).toEqual(["channel.historico_analysis_started"]);
  });

  it("analysis rejects previews, errors, and recovery imports", async () => {
    for (const extra of [
      { status: "preview", origin: "manual" },
      { status: "error", origin: "manual" },
      { status: "completed", origin: "outage" },
    ]) {
      const imp = row(extra);
      const r = await POST(req({ acao: "analisar", importacaoId: imp.id, clientesConfirmados: 10 }), context());
      expect(r.status).toBe(409);
    }
    expect(rpc).not.toHaveBeenCalledWith("fn_enqueue_history_analysis", expect.anything());
  });

  it("analysis for another organization returns 404 without preview or enqueueing", async () => {
    const alheia = row({ status: "completed", organization_id: otherOrg });
    const r = await POST(req({ acao: "analisar", importacaoId: alheia.id, clientesConfirmados: 10 }), context());
    expect(r.status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("history analysis: the three guards from decision 315", () => {
  it("guard 1: GET provides the round count and estimate BEFORE any analysis", async () => {
    row({ status: "completed" });
    const { data } = await (await GET(req({}, "GET"), context())).json();
    expect(rpc).toHaveBeenCalledWith("fn_history_analysis_preview", expect.objectContaining({ p_org: org, p_limite: 50 }));
    expect(data.previa_analise).toMatchObject({
      nesta_rodada: 50,
      restantes: 70,
      estimativa_cents: 120.5,
      gasto_do_mes_cents: 900,
      teto_mensal_cents: 5000,
    });
    expect(rpc).not.toHaveBeenCalledWith("fn_enqueue_history_analysis", expect.anything());
  });

  it("guard 1: without a confirmed count, nothing is enqueued or audited", async () => {
    const completed = row({ status: "completed" });
    const r = await POST(req({ acao: "analisar", importacaoId: completed.id }), context());
    expect(r.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("guard 2: confirmation above the round cap is rejected", async () => {
    const completed = row({ status: "completed" });
    const r = await POST(req({ acao: "analisar", importacaoId: completed.id, clientesConfirmados: 51 }), context());
    expect(r.status).toBe(422);
    expect(rpc).not.toHaveBeenCalledWith("fn_enqueue_history_analysis", expect.anything());
  });

  it("guard 2: enqueues at most the confirmed count and leaves the rest for the next round", async () => {
    const completed = row({ status: "completed" });
    const r = await POST(req({ acao: "analisar", importacaoId: completed.id, clientesConfirmados: 30 }), context());
    expect(r.status).toBe(200);
    expect((await r.json()).data.clientes_na_rodada).toBe(30);
    expect(rpc).toHaveBeenCalledWith("fn_enqueue_history_analysis", expect.objectContaining({ p_limite: 30 }));
    const meta = vi.mocked(audit).mock.calls[0]![0].metadata;
    expect(meta).toMatchObject({ clientes_confirmados: 30, clientes_na_rodada: 30, clientes_para_a_proxima_rodada: 90 });
  });

  it("guard 2: only one round runs at a time; a new one is rejected while analysis is in progress", async () => {
    const completed = row({ status: "completed" });
    analysisPreview = { ...ANALYSIS_PREVIEW, em_andamento: 4 };
    const r = await POST(req({ acao: "analisar", importacaoId: completed.id, clientesConfirmados: 50 }), context());
    expect(r.status).toBe(409);
    expect(rpc).not.toHaveBeenCalledWith("fn_enqueue_history_analysis", expect.anything());
  });

  it("with no eligible contacts (all declined AI or have newer state), returns 409 without enqueueing", async () => {
    const completed = row({ status: "completed" });
    analysisPreview = { ...ANALYSIS_PREVIEW, nesta_rodada: 0, restantes: 0, pulados_recusa: 7 };
    const r = await POST(req({ acao: "analisar", importacaoId: completed.id, clientesConfirmados: 5 }), context());
    expect(r.status).toBe(409);
    expect(rpc).not.toHaveBeenCalledWith("fn_enqueue_history_analysis", expect.anything());
  });

  it("GET does not recalculate the preview during a round (the screen offers no new round)", async () => {
    row({ status: "completed" });
    analysisSummary = { ...ANALYSIS_SUMMARY, total: 10, pending: 4, running: 1, done: 5 };
    const { data } = await (await GET(req({}, "GET"), context())).json();
    expect(data.previa_analise).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith("fn_history_analysis_preview", expect.anything());
  });

  it("audits who started analysis, how many contacts, the estimate, and actual spend from earlier rounds", async () => {
    const completed = row({ status: "completed" });
    analysisSummary = { ...ANALYSIS_SUMMARY, total: 50, done: 50, gasto_cents: 42.25 };
    await POST(req({ acao: "analisar", importacaoId: completed.id, clientesConfirmados: 50 }), context());
    const call = vi.mocked(audit).mock.calls[0]![0];
    expect(call).toMatchObject({ action: "channel.historico_analysis_started", actorUserId: "u1", organizationId: org });
    expect(call.metadata).toMatchObject({
      importacao_id: completed.id,
      clientes_na_rodada: 50,
      pulados_por_recusa_de_ia: 3,
      pulados_por_estado_mais_novo: 2,
      estimativa_cents: 120.5,
      gasto_ate_aqui_cents: 42.25,
      gasto_do_mes_cents: 900,
      teto_mensal_cents: 5000,
    });
  });
});
