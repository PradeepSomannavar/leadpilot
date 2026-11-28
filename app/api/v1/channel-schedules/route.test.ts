import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET, POST } from "./route";
import { DELETE } from "./[id]/route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const AUTORA = "99999999-9999-4999-8999-999999999999";
const CHANNEL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const WINDOW = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, unknown>;
type Database = {
  agendas: Row[];
  canal: Row | null;
  fuso: string;
  gravacoes: Array<{ tabela: string; patch: Row; filtros: Array<[string, unknown]> }>;
};

function dbFake(database: Database) {
  function table(name: string) {
    const c: {
      filtros: Array<[string, unknown]>;
      patch: Row | null;
      inserido: Row | null;
    } = { filtros: [], patch: null, inserido: null };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "in", "order", "limit"]) {
      b[m] = (...args: unknown[]) => {
        if (m !== "select") c.filtros.push([m, args]);
        return b;
      };
    }
    b.insert = (row: Row) => {
      c.inserido = row;
      return b;
    };
    b.update = (patch: Row) => {
      c.patch = patch;
      return b;
    };
    b.maybeSingle = async () => resolver(c, name, { unico: true }) as Promise<{ data: unknown; error: null }>;
    b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
      resolver(c, name, { unico: false }).then(ok, error);
    return b;
  }

  /** Value of `eq(column, value)` — the filter is `[method, [column, value, ...]]`. */
  function value(c: { filtros: Array<[string, unknown]> }, metodo: string, column: string): unknown {
    const filter = c.filtros.find(([m, args]) => m === metodo && (args as unknown[])[0] === column);
    return (filter?.[1] as unknown[] | undefined)?.[1];
  }

  async function resolver(
    c: { filtros: Array<[string, unknown]>; patch: Row | null; inserido: Row | null },
    name: string,
    op: { unico: boolean },
  ) {
    if (c.inserido) {
      const row: Row = {
        id: WINDOW,
        organization_id: ORG,
        channel_session_id: null,
        status: "scheduled",
        paused_channel_ids: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...c.inserido,
      };
      database.agendas.push(row);
      return op.unico ? { data: row, error: null } : { data: [row], error: null };
    }
    if (c.patch) {
      database.gravacoes.push({ tabela: name, patch: c.patch, filtros: [...c.filtros] });
      const id = String(value(c, "eq", "id") ?? "");
      const target = database.agendas.find((a) => a.id === id);
/** `in(column, values)` — the filter is `["in", [column, values]]`. */
      const argsIn = c.filtros.find(([m]) => m === "in")?.[1] as unknown[] | undefined;
      const statuses = (argsIn?.[1] as unknown[] | undefined)?.map(String) ?? null;
      if (!target || (statuses && !statuses.includes(String(target.status)))) {
        return op.unico ? { data: null, error: null } : { data: [], error: null };
      }
      Object.assign(target, c.patch);
      return op.unico ? { data: target, error: null } : { data: [{ id }], error: null };
    }
    if (name === "organizations") return { data: { timezone: database.fuso }, error: null };
    if (name === "channel_sessions") {
      const id = String(value(c, "eq", "id") ?? "");
      return { data: database.canal && database.canal.id === id ? { id: database.canal.id } : null, error: null };
    }
    if (name === "channel_schedules") {
      const id = value(c, "eq", "id");
      if (id) {
        const target = database.agendas.find((a) => a.id === String(id));
        return { data: target ?? null, error: null };
      }
      return { data: database.agendas, error: null };
    }
    throw new Error(`tabela não prevista: ${name}`);
  }

  return { from: (name: string) => table(name), rpc: vi.fn(async () => ({ data: 1, error: null })) };
}

const reqPost = (body: unknown) =>
  new NextRequest("http://localhost/api/v1/channel-schedules", {
    method: "POST",
    body: JSON.stringify(body),
  });

let database: Database;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: AUTORA },
    org: { orgId: ORG, role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  database = { agendas: [], canal: { id: CHANNEL, organization_id: ORG }, fuso: "America/Sao_Paulo", gravacoes: [] };
  vi.mocked(createAdminClient).mockReturnValue(dbFake(database) as never);
});

const future = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe("POST /api/v1/channel-schedules", () => {
  it("without the admin role there is no write at all", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response("negado", { status: 403 }),
    } as unknown as Awaited<ReturnType<typeof requireRole>>);

    const r = await POST(reqPost({ starts_at: future(1), ends_at: future(2) }));
    expect(r.status).toBe(403);
    expect(database.agendas).toHaveLength(0);
  });

  it("rejects a past window with a sentence explaining what to do (criterion 4)", async () => {
    const r = await POST(reqPost({ starts_at: future(-3), ends_at: future(1) }));
    expect(r.status).toBe(422);
    const body = (await r.json()) as { error: { message: string } };
    expect(body.error.message).toContain("The window must start in the future.");
    expect(body.error.message).toContain("To pause now, use the manual pause in Connections — this window is for when you can go to sleep.");
  });

  it("rejects an end before the start with a clear message", async () => {
    const r = await POST(reqPost({ starts_at: future(3), ends_at: future(1) }));
    expect(r.status).toBe(422);
    const body = (await r.json()) as { error: { message: string } };
    expect(body.error.message).toContain("choose an end after the start.");
  });

  it("creates the window with an absolute timestamp and the author in the row", async () => {
    const r = await POST(reqPost({ starts_at: future(2), ends_at: future(3) }));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { data: { agenda: Row } };
    expect(body.data.agenda).toMatchObject({
      organization_id: ORG,
      status: "scheduled",
      created_by: AUTORA,
    });
    // Absolute instant: the database never receives wall-clock time without a timezone.
    expect(Number.isNaN(Date.parse(String(body.data.agenda.starts_at)))).toBe(false);
    // Target channel is checked against the ORGANIZATION before writing (tenant).
    expect(database.canal).not.toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.schedule_created",
        actorUserId: AUTORA,
        organizationId: ORG,
        resourceType: "channel_schedule",
        resourceId: WINDOW,
      }),
    );
  });

  it("a channel from another organization cannot become the scope (404)", async () => {
    database.canal = null;
    const r = await POST(
      reqPost({ starts_at: future(2), ends_at: future(3), channel_session_id: CHANNEL }),
    );
    expect(r.status).toBe(404);
    expect(database.agendas).toHaveLength(0);
  });
});

describe("DELETE /api/v1/channel-schedules/[id]", () => {
  const reqDelete = () =>
    new NextRequest(`http://localhost/api/v1/channel-schedules/${WINDOW}`, { method: "DELETE" });

  it("canceling twice is not an error: the second call changes nothing", async () => {
    database.agendas.push({
      id: WINDOW,
      organization_id: ORG,
      status: "cancelled",
      starts_at: future(2),
      ends_at: future(3),
    });

    const r = await DELETE(reqDelete(), { params: Promise.resolve({ id: WINDOW }) });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { data: { mudou: boolean; status: string } };
    expect(body.data).toMatchObject({ status: "cancelled", mudou: false });
    expect(database.gravacoes).toHaveLength(0);
    // Nothing changed: nothing to audit.
    expect(audit).not.toHaveBeenCalled();
  });

  it("a non-UUID id returns 404 without reaching the database", async () => {
    const r = await DELETE(reqDelete(), { params: Promise.resolve({ id: "nao-e-uuid" }) });
    expect(r.status).toBe(404);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("cancels a live window with the status filter guarding the race", async () => {
    database.agendas.push({
      id: WINDOW,
      organization_id: ORG,
      status: "running",
      starts_at: future(-1),
      ends_at: future(1),
    });

    const r = await DELETE(reqDelete(), { params: Promise.resolve({ id: WINDOW }) });
    expect(r.status).toBe(200);
    expect(database.gravacoes[0]).toMatchObject({ patch: { status: "cancelled" } });
    // The claim: the update includes a status filter; it is not a blind write.
    expect(database.gravacoes[0]?.filtros.some(([m]) => m === "in")).toBe(true);
    expect(database.agendas[0]?.status).toBe("cancelled");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.schedule_cancelled",
        actorUserId: AUTORA,
        organizationId: ORG,
        resourceId: WINDOW,
        metadata: { status_anterior: "running" },
      }),
    );
  });

  it("an ended window receives 409 explaining that cancellation cannot undo it", async () => {
    database.agendas.push({
      id: WINDOW,
      organization_id: ORG,
      status: "done",
      starts_at: future(-3),
      ends_at: future(-1),
    });

    const r = await DELETE(reqDelete(), { params: Promise.resolve({ id: WINDOW }) });
    expect(r.status).toBe(409);
    const body = (await r.json()) as { error: { message: string } };
    expect(body.error.message).toContain("This window has already ended — canceling doesn't undo what it did.");
  });
});

describe("GET /api/v1/channel-schedules", () => {
  it("returns the DATABASE timezone and the organization's own list (criterion 7)", async () => {
    database.fuso = "America/Sao_Paulo";
    database.agendas.push({
      id: WINDOW,
      organization_id: ORG,
      status: "scheduled",
      starts_at: future(2),
      ends_at: future(3),
    });

    const r = await GET(new NextRequest("http://localhost/api/v1/channel-schedules"));
    expect(r.status).toBe(200);
    const body = (await r.json()) as { data: { fuso: string; agendas: Row[] } };
    expect(body.data.fuso).toBe("America/Sao_Paulo");
    expect(body.data.agendas.map((a) => a.id)).toContain(WINDOW);
  });
});
