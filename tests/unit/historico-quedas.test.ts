import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tabelas: {} as Record<string, Row[]>,
  consultas: [] as Array<{ tabela: string; filtros: Record<string, unknown> }>,
  verificar: vi.fn(),
  waha: true,
}));

const auditSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ audit: auditSpy }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const noticeSpy = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/channels/historico/avisos-da-queda", () => ({
  avisarResumoDaRecuperacao: noticeSpy,
  fecharAvisosDeClienteRespondido: vi.fn(async () => 0),
}));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: () => (h.waha ? { getVerifiedSession: h.verificar } : null),
}));

const { abrirRecuperacoesDasQuedas: openRecoveriesFalls, prepararRecuperacoesAguardando: prepareRecoveriesWaiting, quedasDosEventos: fallsOfEvents, DURACAO_MINIMA_MS: DURATION_MINIMAL_MS, MARGEM_ANTES_MS: MARGEM_BEFORE_MS, OLHAR_PARA_TRAS_MS: LOOK_TO_BEHIND_MS } =
  await import("@/lib/channels/historico/quedas");

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const CONNECTION = "22222222-2222-4222-8222-222222222222";
const CONNECTION_OF_OTHER = "44444444-4444-4444-8444-444444444444";
const CONNECTION_OFFICIAL = "55555555-5555-4555-8555-555555555555";
const NOW = new Date("2026-10-28T12:00:00.000Z");
const minutes = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();


function event(id: string, inValue: string, ofValue: string, to: string, connection = CONNECTION, org = ORG): Row {
  return {
    id,
    organization_id: org,
    event_type: "channel_session.status_changed",
    created_at: inValue,
    payload: { channel_session_id: connection, from_status: ofValue, to_status: to, phone_number: "5531998966398" },
  };
}


function fallPattern(idOutput = "ev-saida", idReturns = "ev-volta"): Row[] {
  return [event(idOutput, minutes(120), "WORKING", "FAILED"), event(idReturns, minutes(60), "STOPPED", "WORKING")];
}

function session(id: string, extra: Row = {}): Row {
  return { id, organization_id: ORG, provider: "waha", phone_number: "553198966398", metadata: { guardar_historico: true }, archived_at: null, waha_session_name: "sessao-1", ...extra };
}


function admin() {
  return {
    from(table: string) {
      const target = () => (h.tabelas[table] ??= []);
      let op: "select" | "insert" | "update" = "select";
      let payload: Row = {};
      const filters: Array<(r: Row) => boolean> = [];
      const seen: Record<string, unknown> = {};
      const order: Array<(a: Row, b: Row) => number> = [];
      let range: [number, number] | null = null;
      let limit: number | null = null;

      const run = (single: boolean): { data: unknown; error: { code: string; message: string } | null } => {
        h.consultas.push({ tabela: table, filtros: { ...seen } });
        const rows = target().filter((r) => filters.every((f) => f(r)));
        if (op === "insert") {
          if (table === "importacoes_de_historico" && target().some((r) => r.evento_de_saida_id === payload.evento_de_saida_id)) {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
          const newValue = { id: `imp-${target().length + 1}`, cursor: {}, erro: null, ...payload };
          target().push(newValue);
          return { data: single ? newValue : [newValue], error: null };
        }
        if (op === "update") {
          if (table === "importacoes_de_historico" && payload.status === "rodando") {
            const other = target().find((r) => r.status === "rodando" && rows.some((l) => l.channel_session_id === r.channel_session_id) && !rows.includes(r));
            if (other) return { data: null, error: { code: "23505", message: "uma_rodando" } };
          }
          rows.forEach((r) => Object.assign(r, payload));
          return { data: rows.map((r) => ({ id: r.id })), error: null };
        }
        let output = [...rows];
        for (const cmp of order) output = output.sort(cmp);
        if (range) output = output.slice(range[0], range[1] + 1);
        if (limit !== null) output = output.slice(0, limit);
        const copias = output.map((r) => ({ ...r }));
        return { data: single ? (copias[0] ?? null) : copias, error: null };
      };

      const q: Record<string, unknown> = {
        select: () => q,
        insert: (p: Row) => { op = "insert"; payload = p; return q; },
        update: (p: Row) => { op = "update"; payload = p; return q; },
        eq: (k: string, v: unknown) => { seen[k] = v; filters.push((r) => r[k] === v); return q; },
        in: (k: string, vs: unknown[]) => { seen[k] = vs; filters.push((r) => vs.includes(r[k])); return q; },
        is: (k: string, v: unknown) => { seen[k] = v; filters.push((r) => (r[k] ?? null) === v); return q; },
        gte: (k: string, v: string) => { seen[`>=${k}`] = v; filters.push((r) => String(r[k]) >= v); return q; },
        order: (k: string, { ascending = true }: { ascending?: boolean } = {}) => {
          order.push((a, b) => (String(a[k]) < String(b[k]) ? -1 : String(a[k]) > String(b[k]) ? 1 : 0) * (ascending ? 1 : -1));
          return q;
        },
        range: (ofValue: number, until: number) => { range = [ofValue, until]; return q; },
        limit: (n: number) => { limit = n; return q; },
        maybeSingle: () => Promise.resolve(run(true)),
        single: () => Promise.resolve(run(true)),
        then: (response: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run(false)).then(response, rej),
      };
      return q;
    },
  };
}


const imports = () => h.tabelas.importacoes_de_historico ?? [];

beforeEach(() => {
  h.tabelas = {
    organizations: [{ id: ORG, status: "active" }, { id: OTHER, status: "active" }],
    event_log: [],
    channel_sessions: [session(CONNECTION), session(CONNECTION_OFFICIAL, { provider: "zernio_social" }), session(CONNECTION_OF_OTHER, { organization_id: OTHER })],
    importacoes_de_historico: [],
  };
  h.consultas = [];
  h.waha = true;
  h.verificar.mockReset();
  auditSpy.mockReset();
  noticeSpy.mockClear();
});

describe("quedasDosEventos (Spec 32, item 2)", () => {
  it("4 min drop does not count: less than the minimum 5 min", () => {
    const ev = [
      { id: "s", created_at: "2026-10-28T10:00:00.000Z", payload: { from_status: "WORKING", to_status: "FAILED" } },
      { id: "v", created_at: "2026-10-28T10:04:00.000Z", payload: { from_status: "STOPPED", to_status: "WORKING" } },
    ];
    expect(fallsOfEvents(ev)).toEqual([]);
    expect(DURATION_MINIMAL_MS).toBe(5 * 60_000);
  });

  it("6 min drop becomes 1 with the right exit and return", () => {
    const ev = [
      { id: "s", created_at: "2026-10-28T10:00:00.000Z", payload: { from_status: "WORKING", to_status: "FAILED" } },
      { id: "v", created_at: "2026-10-28T10:06:00.000Z", payload: { from_status: "STOPPED", to_status: "WORKING" } },
    ];
    expect(fallsOfEvents(ev)).toEqual([
      { eventoDeSaidaId: "s", saidaEm: new Date("2026-10-28T10:00:00.000Z"), voltaEm: new Date("2026-10-28T10:06:00.000Z"), numeroNaSaida: null },
    ]);

  });

  it("exit without return generates nothing", () => {
    const ev = [{ id: "s", created_at: "2026-10-28T10:00:00.000Z", payload: { from_status: "WORKING", to_status: "FAILED" } }];
    expect(fallsOfEvents(ev)).toEqual([]);
  });

  it("two falls become two", () => {
    const ev = [
      { id: "s1", created_at: "2026-10-28T08:00:00.000Z", payload: { from_status: "WORKING", to_status: "FAILED" } },
      { id: "v1", created_at: "2026-10-28T08:30:00.000Z", payload: { from_status: "STOPPED", to_status: "WORKING" } },
      { id: "s2", created_at: "2026-10-28T09:00:00.000Z", payload: { from_status: "WORKING", to_status: "FAILED" } },
      { id: "v2", created_at: "2026-10-28T09:20:00.000Z", payload: { from_status: "STOPPED", to_status: "WORKING" } },
    ];
    expect(fallsOfEvents(ev).map((q) => q.eventoDeSaidaId)).toEqual(["s1", "s2"]);
  });
});

describe("abrirRecuperacoesDasQuedas (Spec 32, item 2)", () => {
  it("the expected number is that of the OUTPUT, not what the connection has after re-pairing with another device", async () => {
    h.tabelas.event_log = fallPattern();
    h.tabelas.channel_sessions = [session(CONNECTION, { phone_number: "5511912345678" })];
    await openRecoveriesFalls(admin() as never, NOW);
    expect(imports()[0]).toMatchObject({ numero_esperado: "5531998966398" });
  });

  it("creates 1 import waiting with since = exit − 10 min and until = return, and audits it as a system", async () => {
    h.tabelas.event_log = fallPattern();
    const r = await openRecoveriesFalls(admin() as never, NOW);
    expect(r).toEqual({ criadas: 1 });
    const [imp] = imports();
    expect(imp).toMatchObject({
      organization_id: ORG,
      channel_session_id: CONNECTION,
      status: "aguardando",
      dias: null,
      escopo: "so_crm",
      origem: "queda",
      evento_de_saida_id: "ev-saida",
      numero_esperado: "5531998966398",
      criada_por: null,
    });
    expect(imp!.desde).toBe(new Date(Date.parse(minutes(120)) - MARGEM_BEFORE_MS).toISOString());
    expect(imp!.ate).toBe(minutes(60));
    expect(LOOK_TO_BEHIND_MS).toBe(7 * 24 * 3_600_000);
    expect(auditSpy).toHaveBeenCalledTimes(1);
    const audit = auditSpy.mock.calls[0]![0] as Record<string, unknown>;
    expect(audit).toMatchObject({ action: "channel.historico_import_started", organizationId: ORG, bypassedRls: true });
    expect(audit.actorUserId).toBeUndefined();
    expect((audit.metadata as Record<string, unknown>).origem).toBe("queda");
  });

  it("23505 (the drop already has imports) does not count, does not audit and does not launch", async () => {
    h.tabelas.event_log = fallPattern();
    h.tabelas.importacoes_de_historico = [{ id: "ja", organization_id: ORG, evento_de_saida_id: "ev-saida", status: "aguardando" }];
    const r = await openRecoveriesFalls(admin() as never, NOW);
    expect(r).toEqual({ criadas: 0 });
    expect(imports()).toHaveLength(1);
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it("event that points to the connection of ANOTHER organization does not create anything", async () => {
    h.tabelas.event_log = [
      event("ev-saida", minutes(120), "WORKING", "FAILED", CONNECTION_OF_OTHER),
      event("ev-volta", minutes(60), "STOPPED", "WORKING", CONNECTION_OF_OTHER),
    ];
    expect((await openRecoveriesFalls(admin() as never, NOW)).criadas).toBe(0);
    expect(imports()).toHaveLength(0);
  });

  it("connection that is not WAHA (official, Zernio) does not fire", async () => {
    h.tabelas.event_log = [
      event("ev-saida", minutes(120), "WORKING", "FAILED", CONNECTION_OFFICIAL),
      event("ev-volta", minutes(60), "STOPPED", "WORKING", CONNECTION_OFFICIAL),
    ];
    expect((await openRecoveriesFalls(admin() as never, NOW)).criadas).toBe(0);
  });

  it("back 8 days ago and not recovered on its own", async () => {
    h.tabelas.event_log = [
      event("ev-saida", minutes(8 * 24 * 60 + 60), "WORKING", "FAILED"),
      event("ev-volta", minutes(8 * 24 * 60), "STOPPED", "WORKING"),
    ];
    expect((await openRecoveriesFalls(admin() as never, NOW)).criadas).toBe(0);
    expect(imports()).toHaveLength(0);
  });

  it("'Save history' off: does not create import, only warns if the lap was in the last 10 minutes", async () => {
    h.tabelas.channel_sessions = [session(CONNECTION, { metadata: {} })];
    h.tabelas.event_log = fallPattern();
    expect((await openRecoveriesFalls(admin() as never, NOW)).criadas).toBe(0);
    expect(imports()).toHaveLength(0);
    expect(noticeSpy).not.toHaveBeenCalled();

    h.tabelas.event_log = [event("ev-saida", minutes(30), "WORKING", "FAILED"), event("ev-volta", minutes(5), "STOPPED", "WORKING")];
    await openRecoveriesFalls(admin() as never, NOW);
    expect(noticeSpy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: ORG, channelSessionId: CONNECTION, motivo: "acervo_desligado" }));
  });

  it("every log and connection reading filters organization_id", async () => {
    h.tabelas.event_log = fallPattern();
    await openRecoveriesFalls(admin() as never, NOW);
    const read = h.consultas.filter((c) => c.tabela === "event_log" || c.tabela === "channel_sessions");
    expect(read.length).toBeGreaterThan(0);
    for (const c of read) {
      expect(c.filtros.organization_id).toBeDefined();
    }

  });
});

describe("prepararRecuperacoesAguardando (Spec 32, item 2)", () => {
  function waiting(extra: Row = {}): Row {
    return {
      id: "imp-1",
      organization_id: ORG,
      channel_session_id: CONNECTION,
      status: "aguardando",
      origem: "queda",
      numero_esperado: "553198966398",
      desde: minutes(130),
      ate: minutes(60),
      created_at: minutes(5),
      cursor: {},
      ...extra,
    };
  }
  const live = (number: string, status = "WORKING") => ({ name: "sessao-1", status, me: { id: `${number}@c.us` } });

  it("live number equal to expected (with and without the ninth digit) promotes running", async () => {
    h.tabelas.importacoes_de_historico = [waiting()];
    h.verificar.mockResolvedValue(live("5531998966398"));
    const r = await prepareRecoveriesWaiting(admin() as never, NOW);
    expect(r).toEqual({ promovidas: 1, canceladas: 0 });
    expect(imports()[0]!.status).toBe("rodando");

  });

  it("23505 in promotion (other running on connection): continues waiting, without launching and without counting", async () => {
    h.tabelas.importacoes_de_historico = [waiting(), { id: "outra", organization_id: ORG, channel_session_id: CONNECTION, status: "rodando", origem: "manual" }];
    h.verificar.mockResolvedValue(live("5531998966398"));
    const r = await prepareRecoveriesWaiting(admin() as never, NOW);
    expect(r).toEqual({ promovidas: 0, canceladas: 0 });
    expect(imports()[0]!.status).toBe("aguardando");
    expect(noticeSpy).not.toHaveBeenCalled();
  });

  it("different live number: canceled with reason and 1 warning number_changed", async () => {
    h.tabelas.importacoes_de_historico = [waiting()];
    h.verificar.mockResolvedValue(live("5521999990000"));
    const r = await prepareRecoveriesWaiting(admin() as never, NOW);
    expect(r).toEqual({ promovidas: 0, canceladas: 1 });
    expect(imports()[0]).toMatchObject({ status: "cancelada", erro: "the connection's number changed" });
    expect(noticeSpy).toHaveBeenCalledTimes(1);
    expect(noticeSpy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ motivo: "numero_mudou", organizationId: ORG }));

  });

  it("illegible for less than 60 minutes: continues waiting, without warning", async () => {
    h.tabelas.importacoes_de_historico = [waiting({ created_at: minutes(30) })];
    h.verificar.mockRejectedValue(new Error("canal fora do ar"));
    expect(await prepareRecoveriesWaiting(admin() as never, NOW)).toEqual({ promovidas: 0, canceladas: 0 });
    expect(imports()[0]!.status).toBe("aguardando");
    expect(noticeSpy).not.toHaveBeenCalled();
  });

  it("illegible for more than 60 minutes: canceled and warning number_not_confirmed", async () => {
    h.tabelas.importacoes_de_historico = [waiting({ created_at: minutes(90) })];
    h.verificar.mockResolvedValue(null);
    const r = await prepareRecoveriesWaiting(admin() as never, NOW);
    expect(r).toEqual({ promovidas: 0, canceladas: 1 });
    expect(imports()[0]).toMatchObject({ status: "cancelada", erro: "number not confirmed" });
    expect(noticeSpy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ motivo: "numero_nao_confirmado" }));
  });

  it("connection without recorded number is unreadable, not equal to anything", async () => {
    h.tabelas.importacoes_de_historico = [waiting({ numero_esperado: null, created_at: minutes(90) })];
    h.verificar.mockResolvedValue(live("5531998966398"));
    expect((await prepareRecoveriesWaiting(admin() as never, NOW)).promovidas).toBe(0);
    expect(imports()[0]!.status).toBe("cancelada");
  });
});
