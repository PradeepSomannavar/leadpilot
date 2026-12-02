import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/channels/central-de-pausa", () => ({
  sincronizarAvisoDePausa: vi.fn(async () => "aberto"),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  CORPO_DO_AVISO_DO_AGENDADOR,
  sincronizarAvisoDoAgendador,
  TITULO_DO_AVISO_DO_AGENDADOR,
} from "@/lib/channels/aviso-do-agendador";
import { aplicarAgendas, aplicarAgendasEavisar } from "@/app/api/v1/cron/channel-pause-scheduler/route";
import { PATCH } from "@/app/api/v1/channel-schedules/[id]/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_2 = "22222222-2222-4222-8222-222222222222";
const AUTORA = "99999999-9999-4999-8999-999999999999";
const WINDOW = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHANNEL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Row = Record<string, unknown>;
type Filter = [string, unknown[]];
type Operation = { tabela: string; tipo: "select" | "insert" | "update"; valor: unknown; filtros: Filter[] };


const logFake = { info: vi.fn(), warn: vi.fn() };

function dbFalse(program: {
  agendas?: Row[];
  canais?: Row[];
  orgsParadas?: string[];
  todasAsOrgs?: string[];
  abertos?: string[];
  erroAgenda?: string | null;
  rpcRecusa?: boolean;
}) {
  const operations: Operation[] = [];

  function table(name: string) {
    const ctx: { filtros: Filter[]; tipo: "select" | "insert" | "update"; valor: unknown } = {
      filtros: [],
      tipo: "select",
      valor: null,
    };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "lte", "neq", "limit", "order"]) {
      b[m] = (...args: unknown[]) => {
        if (m !== "select") ctx.filtros.push([m, args]);
        return b;
      };
    }
    b.insert = (value: unknown) => {
      ctx.tipo = "insert";
      ctx.valor = value;
      return b;
    };
    b.update = (value: unknown) => {
      ctx.tipo = "update";
      ctx.valor = value;
      return b;
    };
    b.maybeSingle = () => resolve(ctx, name).then((r) => ({ ...r, data: unique(r.data) }));
    b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) => resolve(ctx, name).then(ok, error);
    return b;
  }

  const unique = (data: unknown) => (Array.isArray(data) ? (data[0] ?? null) : data);

  function functionvalueOfnativecode(filters: Filter[], metodo: string, column: string): unknown {
    return filters.find(([m, args]) => m === metodo && args[0] === column)?.[1]?.[1];
  }

  async function resolve(
    ctx: { filtros: Filter[]; tipo: "select" | "insert" | "update"; valor: unknown },
    name: string,
  ): Promise<{ data: unknown; error: { message: string } | null }> {
    operations.push({ tabela: name, tipo: ctx.tipo, valor: ctx.valor, filtros: [...ctx.filtros] });

    if (ctx.tipo === "insert") return { data: null, error: null };
    if (ctx.tipo === "update") return { data: null, error: null };

    if (name === "organizations") {
      const hasNeq = ctx.filtros.some(([m]) => m === "neq");
      if (hasNeq) return { data: (program.orgsParadas ?? []).map((id) => ({ id })), error: null };
      return { data: (program.todasAsOrgs ?? []).map((id) => ({ id })), error: null };
    }
    if (name === "channel_schedules") {
      if (program.erroAgenda) return { data: null, error: { message: program.erroAgenda } };
      return { data: program.agendas ?? [], error: null };
    }
    if (name === "channel_sessions") return { data: program.canais ?? [], error: null };
    if (name === "agent_inbox_items") {
      return { data: (program.abertos ?? []).map((id) => ({ organization_id: id })), error: null };
    }
    throw new Error(`tabela não prevista no banco falso: ${name}`);
  }

  return {
    from: (name: string) => table(name),
    rpc: vi.fn(async () =>
      program.rpcRecusa
        ? { data: null, error: { message: "canal arquivado na corrida" } }
        : { data: 1, error: null },
    ),
    operacoes: operations,
  };
}

const channel = (id: string, metadata: unknown = null): Row => ({
  id,
  organization_id: ORG,
  archived_at: null,
  metadata,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: AUTORA },
    org: { orgId: ORG, role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
});

describe("the scheduler failure becomes a warning at the Central (criterion 6 of #2388)", () => {
  it("opens ONE notice per organization, with a fixed body — never one per channel", async () => {
    const db = dbFalse({ todasAsOrgs: [ORG, ORG_2], abertos: [] });

    await sincronizarAvisoDoAgendador(
      db as never,
      { estado: "falhou", motivo: "reading the calendar: conexão recusada" },
      logFake as never,
    );

    const insert = db.operacoes.find((o) => o.tabela === "agent_inbox_items" && o.tipo === "insert");
    expect(insert).toBeDefined();
    const rows = insert?.valor as Array<Row>;

    expect(rows).toHaveLength(2);
    expect(rows.map((l) => l.organization_id)).toEqual([ORG, ORG_2]);
    expect(rows[0]).toMatchObject({ kind: "other", severity: "warn", title: TITULO_DO_AVISO_DO_AGENDADOR });

    expect(rows[0]?.body).toBe(CORPO_DO_AVISO_DO_AGENDADOR);
    expect(String(rows[0]?.body)).not.toContain("leitura da agenda");
    expect(logFake.info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ motivo: "reading the calendar: conexão recusada" }),
    );
  });

  it("does not reopen the notice for those who already have one open (dedup by title)", async () => {
    const db = dbFalse({ todasAsOrgs: [ORG, ORG_2], abertos: [ORG] });

    await sincronizarAvisoDoAgendador(
      db as never,
      { estado: "falhou", motivo: "escrita recusada" },
      logFake as never,
    );

    const rows = db.operacoes.find((o) => o.tipo === "insert")?.valor as Array<Row>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.organization_id).toBe(ORG_2);
  });

  it("Healthy Beat Closes Open Warning — Loopback (DoD 13)", async () => {
    const db = dbFalse({ abertos: [ORG] });

    await sincronizarAvisoDoAgendador(db as never, { estado: "saudavel" }, logFake as never);

    const update = db.operacoes.find((o) => o.tabela === "agent_inbox_items" && o.tipo === "update");
    expect(update).toBeDefined();
    expect(update?.valor).toMatchObject({ status: "resolved" });

    const filters = update?.filtros ?? [];
    expect(filters.some(([m, args]) => m === "eq" && args[1] === TITULO_DO_AVISO_DO_AGENDADOR)).toBe(true);
    expect(filters.some(([m, args]) => m === "eq" && args[1] === "open")).toBe(true);
  });

  it("the Central off-air does not drop the beat: it only logs in (best-effort)", async () => {
    const db = {
      from: () => {
        throw new Error("Central indisponível");
      },
    };

    await expect(
      sincronizarAvisoDoAgendador(db as never, { estado: "falhou", motivo: "x" }, logFake as never),
    ).resolves.toBeUndefined();
    expect(logFake.warn).toHaveBeenCalled();
  });

  it("cron that cannot apply the window opens the warning WITHOUT the reason in the body and continues to fail loudly", async () => {
    const db = dbFalse({ erroAgenda: "reading the calendar: conexão recusada", todasAsOrgs: [ORG] });

    await expect(aplicarAgendasEavisar(db as never, new Date("2026-10-10T03:00:00Z"))).rejects.toThrow(
      "reading the calendar: conexão recusada",
    );

    const rows = db.operacoes.find((o) => o.tipo === "insert")?.valor as Array<Row>;
    expect(rows).toHaveLength(1);
    expect(String(rows[0]?.body)).not.toContain("leitura da agenda");
    expect(rows[0]?.body).toBe(CORPO_DO_AVISO_DO_AGENDADOR);
  });

  it("Refused channel writing also becomes a warning, and the count goes to the log", async () => {
    const db = dbFalse({
      agendas: [
        {
          id: WINDOW,
          organization_id: ORG,
          channel_session_id: null,
          starts_at: "2026-10-10T03:00:00.000Z",
          ends_at: "2026-10-10T05:00:00.000Z",
          status: "scheduled",
          paused_channel_ids: [],
          created_by: AUTORA,
        },
      ],
      canais: [channel(CHANNEL)],
      todasAsOrgs: [ORG],
      rpcRecusa: true,
    });

    const summary = await aplicarAgendasEavisar(db as never, new Date("2026-10-10T03:00:00Z"));

    expect(summary.falhas).toBe(1);
    const rows = db.operacoes.find((o) => o.tipo === "insert")?.valor as Array<Row>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body).toBe(CORPO_DO_AVISO_DO_AGENDADOR);
    expect(String(rows[0]?.body)).not.toContain("escrita(s) recusada(s)");
  });
});

describe("edit the window: the clock respects the NEW time (criterion 2 of #2388)", () => {
  const fromHere = (hours: number) => new Date(Date.now() + hours * 3_600_000);
  const iso = (d: Date) => d.toISOString();

  function dbOfRoute(rows: Row[], afterDoSelect?: (row: Row) => void) {
    function table(name: string) {
      const ctx: { filtros: Filter[]; tipo: "select" | "update"; valor: unknown } = {
        filtros: [],
        tipo: "select",
        valor: null,
      };
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "in", "order", "limit"]) {
        b[m] = (...args: unknown[]) => {
          if (m !== "select") ctx.filtros.push([m, args]);
          return b;
        };
      }
      b.update = (value: unknown) => {
        ctx.tipo = "update";
        ctx.valor = value;
        return b;
      };
      b.maybeSingle = async () => resolve(ctx, name).then((r) => ({ ...r, data: unique(r.data) }));
      b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
        resolve(ctx, name).then(ok, error);
      return b;
    }
    const unique = (d: unknown) => (Array.isArray(d) ? (d[0] ?? null) : d);
    const functionvalueOfnativecode = (filters: Filter[], metodo: string, column: string): unknown =>
      filters.find(([m, args]) => m === metodo && args[0] === column)?.[1]?.[1];

    async function resolve(
      ctx: { filtros: Filter[]; tipo: "select" | "update"; valor: unknown },
      name: string,
    ): Promise<{ data: unknown; error: null }> {
      if (name !== "channel_schedules") throw new Error(`tabela não prevista: ${name}`);
      const id = String(functionvalueOfnativecode(ctx.filtros, "eq", "id") ?? "");
      const org = functionvalueOfnativecode(ctx.filtros, "eq", "organization_id");
      const target = rows.find((l) => l.id === id && (org === undefined || l.organization_id === org));
      if (ctx.tipo === "update") {
        const expected = functionvalueOfnativecode(ctx.filtros, "eq", "status");
        if (!target || (expected && target.status !== expected)) return { data: [], error: null };
        Object.assign(target, ctx.valor as Row);
        return { data: [{ id }], error: null };
      }
      if (!target) return { data: null, error: null };
      const read = { ...target };
      afterDoSelect?.(target);
      return { data: read, error: null };
    }

    return { from: (name: string) => table(name), rpc: vi.fn() };
  }

  const reqPatch = (id: string, body: unknown) =>
    new NextRequest(`http://localhost/api/v1/channel-schedules/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });

  it("records the new time and cron starts obeying the NEW one, not the old one", async () => {
    const old = fromHere(2);
    const newValue = fromHere(6);
    const end = fromHere(8);
    const row: Row = {
      id: WINDOW,
      organization_id: ORG,
      channel_session_id: null,
      status: "scheduled",
      starts_at: iso(old),
      ends_at: iso(fromHere(3)),
      paused_channel_ids: [],
      created_by: AUTORA,
    };
    vi.mocked(createAdminClient).mockReturnValue(dbOfRoute([row]) as never);

    const r = await PATCH(reqPatch(WINDOW, { starts_at: iso(newValue), ends_at: iso(end) }), {
      params: Promise.resolve({ id: WINDOW }),
    });

    expect(r.status).toBe(200);
    expect(row.starts_at).toBe(iso(newValue));
    expect(row.ends_at).toBe(iso(end));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "channel.schedule_updated", resourceId: WINDOW, organizationId: ORG }),
    );


    const dbOld = dbFalse({ agendas: [row], canais: [channel(CHANNEL)] });
    const summaryOld = await aplicarAgendas(dbOld as never, old);
    expect(summaryOld.pausadas).toBe(0);
    expect(dbOld.rpc).not.toHaveBeenCalled();


    const dbNew = dbFalse({ agendas: [row], canais: [channel(CHANNEL)] });
    const summaryNew = await aplicarAgendas(dbNew as never, newValue);
    expect(summaryNew.pausadas).toBe(1);
    expect(dbNew.rpc).toHaveBeenCalledWith(
      "fn_definir_pausa_de_canal",
      expect.objectContaining({ p_canal: CHANNEL, p_desativado: true, p_origem: "schedule" }),
    );
  });

  it("does not edit a window that has already started (409) — the past does not rewrite itself", async () => {
    const startOld = iso(fromHere(-1));
    const row: Row = {
      id: WINDOW,
      organization_id: ORG,
      status: "running",
      starts_at: startOld,
      ends_at: iso(fromHere(1)),
    };
    vi.mocked(createAdminClient).mockReturnValue(dbOfRoute([row]) as never);

    const r = await PATCH(reqPatch(WINDOW, { starts_at: iso(fromHere(2)), ends_at: iso(fromHere(3)) }), {
      params: Promise.resolve({ id: WINDOW }),
    });

    expect(r.status).toBe(409);
    const bodyLocal = (await r.json()) as { error: { message: string } };
    expect(bodyLocal.error.message).toContain("You can only edit a window that hasn't started yet — a window in progress has already paused connections, and a finished one is in the past.");
    expect(row.starts_at).toBe(startOld);
  });

  it("does not edit ANOTHER organization's window (404, nothing recorded)", async () => {
    const startOld = iso(fromHere(2));
    const row: Row = {
      id: WINDOW,
      organization_id: ORG_2,
      status: "scheduled",
      starts_at: startOld,
      ends_at: iso(fromHere(3)),
    };
    vi.mocked(createAdminClient).mockReturnValue(dbOfRoute([row]) as never);

    const r = await PATCH(reqPatch(WINDOW, { starts_at: iso(fromHere(6)), ends_at: iso(fromHere(8)) }), {
      params: Promise.resolve({ id: WINDOW }),
    });

    expect(r.status).toBe(404);
    expect(row.starts_at).toBe(startOld);
    expect(audit).not.toHaveBeenCalled();
  });

  it("loses the race to the cron that opened the window: 409 and nothing recorded", async () => {
    const startOld = iso(fromHere(2));
    const row: Row = {
      id: WINDOW,
      organization_id: ORG,
      status: "scheduled",
      starts_at: startOld,
      ends_at: iso(fromHere(3)),
    };

    vi.mocked(createAdminClient).mockReturnValue(
      dbOfRoute([row], (l) => {
        l.status = "running";
      }) as never,
    );

    const r = await PATCH(reqPatch(WINDOW, { starts_at: iso(fromHere(6)), ends_at: iso(fromHere(8)) }), {
      params: Promise.resolve({ id: WINDOW }),
    });

    expect(r.status).toBe(409);
    const bodyLocal = (await r.json()) as { error: { message: string } };
    expect(bodyLocal.error.message).toContain("The window changed status while you were editing — reload to see the current status.");
    expect(row.starts_at).toBe(startOld);
    expect(audit).not.toHaveBeenCalled();
  });

  it("without admin role there is no editing at all", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response("negado", { status: 403 }),
    } as unknown as Awaited<ReturnType<typeof requireRole>>);

    const r = await PATCH(reqPatch(WINDOW, { starts_at: iso(fromHere(2)), ends_at: iso(fromHere(3)) }), {
      params: Promise.resolve({ id: WINDOW }),
    });

    expect(r.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
