import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  numeroTemConta: vi.fn<(i: { organizationId: string; sessionRef: string; phone: string }) => Promise<boolean | null>>(),
  provedores: ["canal-pareado"] as string[],
  temMetodo: true,
}));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/channels", () => ({
  provedoresQueConferemNumero: () => mocks.provedores,
  getAdapter: () => (mocks.temMetodo ? { numeroTemConta: mocks.numeroTemConta } : {}),
  resolveSessionRef: (c: { ref: string }) => c.ref,
}));

import {
  consultaPelaConexao,
  MOTIVO_SEM_WHATSAPP,
  motivoSemWhatsapp,
  PAUSA_ENTRE_CONSULTAS_MS,
  verificarWhatsappPendentes,
  type ConsultaWhatsapp,
} from "./whatsapp";

const ORG = "99999999-9999-4999-8999-999999999999";
const CAMP = "11111111-1111-4111-8111-111111111111";

function database(pendingItems: Array<{ id: string; phone: string }>) {
  const sqls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      sqls.push({ sql, params });
      if (sql.startsWith("select id, data->>'phone'")) return { rows: pendingItems.slice(0, Number(params[2])) };
      return { rows: [], rowCount: 1 };
    }),
  };
  return { db, sqls, gravacoes: () => sqls.filter((s) => s.sql.startsWith("update prospecting_candidates")) };
}

const withoutPause = vi.fn(async (_ms: number) => {});
const run = (db: unknown, queryLocal: ConsultaWhatsapp, limit = 15, deadline = Date.now() + 60_000) =>
  verificarWhatsappPendentes(db as never, ORG, "req-1", deadline, CAMP, limit, queryLocal, withoutPause);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.provedores = ["canal-pareado"];
  mocks.temMetodo = true;
});

describe("Check pending WhatsApp numbers", () => {
  it("Saves every verdict and deselects only numbers WITHOUT WhatsApp", async () => {
    const { db, gravacoes } = database([
      { id: "a", phone: "+5511987650001" },
      { id: "b", phone: "+551130000002" },
      { id: "c", phone: "+551132000003" },
    ]);
    const responses: Record<string, boolean> = { "+5511987650001": true, "+551130000002": false, "+551132000003": true };
    const r = await run(db, async (tel) => responses[tel]!);

    expect(r).toEqual({ verificados: 3, semWhatsapp: 1, interrompida: false });
    const g = gravacoes();
    expect(g.map((x) => [x.params[1], JSON.parse(String(x.params[2])).existe, x.params[3]])).toEqual([
      ["a", true, true],
      ["b", false, false],
      ["c", true, true],
    ]);
    expect(g[0]!.sql).toContain("selected = case when $4 then selected else false end");
    expect(g[0]!.sql).toContain("status = case when not $4 and status = 'queued' then 'skipped'");
    expect(g[1]!.params[4]).toBe(MOTIVO_SEM_WHATSAPP);
    expect(g[0]!.sql).toContain("data->'whatsapp' is null");
    expect(g[0]!.sql).toContain("status in ('new','queued')");
  });

  it("Server uncertainty discards nobody and stops the round without saving", async () => {
    const { db, gravacoes } = database([
      { id: "a", phone: "+5511987650001" },
      { id: "b", phone: "+5511987650002" },
      { id: "c", phone: "+5511987650003" },
    ]);
    const queryLocal2 = vi.fn<ConsultaWhatsapp>().mockResolvedValueOnce(true).mockResolvedValueOnce(null);
    const r = await run(db, queryLocal2);
    expect(r).toEqual({ verificados: 1, semWhatsapp: 0, interrompida: true });
    expect(queryLocal2).toHaveBeenCalledTimes(2);
    expect(gravacoes().map((x) => x.params[1])).toEqual(["a"]);
  });

  it("Respects round limits and spaces queries instead of bursting through customer numbers", async () => {
    const list = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, phone: `+55119876500${String(i).padStart(2, "0")}` }));
    const { db, sqls } = database(list);
    const queryLocal3 = vi.fn<ConsultaWhatsapp>().mockResolvedValue(true);
    await run(db, queryLocal3, 5);
    expect(sqls[0]!.params[2]).toBe(5);
    expect(queryLocal3).toHaveBeenCalledTimes(5);
    expect(withoutPause).toHaveBeenCalledTimes(4);
    expect(withoutPause.mock.calls.every(([ms]) => ms === PAUSA_ENTRE_CONSULTAS_MS)).toBe(true);
  });

  it("Expired deadline performs no queries; zero limit avoids database reads", async () => {
    const { db } = database([{ id: "a", phone: "+5511987650001" }]);
    const queryLocal4 = vi.fn<ConsultaWhatsapp>().mockResolvedValue(true);
    expect(await run(db, queryLocal4, 15, Date.now() - 1)).toMatchObject({ verificados: 0 });
    expect(queryLocal4).not.toHaveBeenCalled();
    expect(await run(db, queryLocal4, 0)).toMatchObject({ verificados: 0 });
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("Audits only effects with counts, never phones", async () => {
    const empty = database([]);
    await run(empty.db, async () => true);
    expect(mocks.audit).not.toHaveBeenCalled();

    const { db } = database([{ id: "a", phone: "+5511987650001" }, { id: "b", phone: "+551130000002" }]);
    await run(db, async (tel) => tel.startsWith("+55119"));
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    const arg = mocks.audit.mock.calls[0]![0];
    expect(arg).toMatchObject({
      action: "prospecting.whatsapp_checked",
      resourceId: CAMP,
      metadata: { verificados: 2, sem_whatsapp: 1 },
    });
    expect(JSON.stringify(arg)).not.toContain("+5511");
  });
});

describe("Query through the connection", () => {
  const channel = { id: "c1", provider: "canal-pareado", ref: "sessao-1" };
  const dbWith = (rows: unknown[]) => ({ query: vi.fn(async (_sql: string, _params: unknown[]) => ({ rows })) });

  it("No capable channel or connected capable session means no query or change", async () => {
    mocks.provedores = [];
    const db = dbWith([channel]);
    expect(await consultaPelaConexao(db as never, ORG, null)).toBeNull();
    expect(db.query).not.toHaveBeenCalled();
    mocks.provedores = ["canal-pareado"];
    expect(await consultaPelaConexao(dbWith([]) as never, ORG, null)).toBeNull();
    mocks.temMetodo = false;
    expect(await consultaPelaConexao(dbWith([channel]) as never, ORG, null)).toBeNull();
  });

  it("Prefers the campaign connection, filters capable channels and queries its session", async () => {
    mocks.numeroTemConta.mockResolvedValue(true);
    const db = dbWith([channel]);
    const queryLocal5 = await consultaPelaConexao(db as never, ORG, "c1");
    const [sql, params] = db.query.mock.calls[0]!;
    expect(sql).toContain("provider = any($2::text[])");
    expect(sql).toContain("status='WORKING'");
    expect(params).toEqual([ORG, ["canal-pareado"]]);
    expect(await queryLocal5!("+5511987650001")).toBe(true);
    expect(mocks.numeroTemConta).toHaveBeenCalledWith({
      organizationId: ORG,
      sessionRef: "sessao-1",
      phone: "+5511987650001",
    });
  });

  it("An incapable selected campaign connection does not query through another number", async () => {
    const otherByQr = { id: "qr-1", provider: "canal-pareado", ref: "sessao-qr" };
    expect(await consultaPelaConexao(dbWith([otherByQr]) as never, ORG, "oficial-1")).toBeNull();
    expect(mocks.numeroTemConta).not.toHaveBeenCalled();
    expect(await consultaPelaConexao(dbWith([otherByQr]) as never, ORG, null)).not.toBeNull();
  });

  it("Preserves channel no/unknown responses; channel exceptions also mean unknown", async () => {
    const queryLocal6 = (await consultaPelaConexao(dbWith([channel]) as never, ORG, null))!;
    mocks.numeroTemConta.mockResolvedValueOnce(false).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("http_502"));
    expect(await queryLocal6("+5511987650001")).toBe(false);
    expect(await queryLocal6("+5511987650001")).toBeNull();
    expect(await queryLocal6("+5511987650001")).toBeNull();
  });
});

describe("Reason for no WhatsApp", () => {
  it("Only a WhatsApp no becomes a reason; no verdict changes nothing", () => {
    expect(motivoSemWhatsapp({ whatsapp: { existe: false, verificado_em: "x" } })).toBe(MOTIVO_SEM_WHATSAPP);
    expect(motivoSemWhatsapp({ whatsapp: { existe: true, verificado_em: "x" } })).toBeNull();
    expect(motivoSemWhatsapp({ whatsapp: null })).toBeNull();
    expect(motivoSemWhatsapp({})).toBeNull();
    expect(motivoSemWhatsapp(null)).toBeNull();
  });
});
