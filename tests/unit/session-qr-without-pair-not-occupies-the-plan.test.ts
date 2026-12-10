import { beforeEach, describe, expect, it, vi } from "vitest";

import { discardNeverPairedSession } from "@/lib/channels/discard-without-pair";
import { listDisconnectedConnections } from "@/lib/channels/health";
import { loadOnboardingChannel } from "@/lib/channels/onboarding-session";
import { readOrganizationUsage } from "@/lib/billing/usage";
import { dispatchWahaEvent } from "@/lib/waha/ingest";

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

const ORG = "00000000-0000-4000-8000-000000000001";
const SESSION = "11111111-1111-4111-8111-111111111111";
const PAIRED = "22222222-2222-4222-8222-222222222222";

function database() {
  let beforeOfArchive: (() => void) | undefined;
  let archivingWithoutReceipt = false;
  const state = {
    tabelas: {} as Record<string, Row[]>,
    ops: [] as { tabela: string; op: string; payload?: unknown }[],
  };
  const rowsOf = (table: string): Row[] => (state.tabelas[table] ??= []);
  const record = (table: string, op: string, payload?: unknown) => {
    state.ops.push({ tabela: table, op, payload });
  };

  const projetar = (columns: string | undefined, row: Row): Row => {
    if (!columns || columns.trim() === "" || columns.trim() === "*") return { ...row };
    return Object.fromEntries(
      columns
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
        .map((k) => [k, row[k]]),
    );
  };

  const homeOr = (expression: string, row: Row): boolean =>
    (expression.match(/[^,(]+(?:\([^)]*\))?/g) ?? []).some((piece) => {
      const [field, ...parts] = piece.split(".");
      const denied = parts[0] === "not";
      const [operator, ...rest] = denied ? parts.slice(1) : parts;
      const expected = rest.join(".");
      const value = (field ?? "")
        .split("->>")
        .reduce<unknown>(
          (current, part) =>
            current && typeof current === "object" ? (current as Row)[part] : undefined,
          row,
        );
      let home: boolean;
      if (operator === "eq") home = String(value ?? "") === expected;
      else if (operator === "neq") home = String(value ?? "") !== expected;
      else if (operator === "is" && expected === "null") home = value == null;
      else if (operator === "in") home = expected.replace(/^\(|\)$/g, "").split(",").includes(String(value ?? ""));
      else return false;
      return denied ? !home : home;
    });

  function from(name: string) {
    const order = {
      mutacao: null as null | { op: string; payload?: unknown },
      filtros: [] as Filter[],
      colunas: undefined as string | undefined,
      limite: null as number | null,
      ordem: null as { col: string; asc: boolean } | null,
      contagem: false,
    };

    const select = (unique: boolean): { data: unknown; error: null; count?: number } => {
      let achadas = rowsOf(name).filter((l) => order.filtros.every((f) => f(l)));
      if (order.ordem) {
        const { col, asc } = order.ordem;
        achadas = [...achadas].sort((a, b) => {
          const x = String(a[col] ?? "");
          const y = String(b[col] ?? "");
          return asc ? x.localeCompare(y) : y.localeCompare(x);
        });
      }
      if (order.contagem) return { data: null, error: null, count: achadas.length };
      const projetadas = achadas.map((l) => projetar(order.colunas, l));
      if (unique) return { data: projetadas[0] ?? null, error: null };
      return {
        data: order.limite === null ? projetadas : projetadas.slice(0, order.limite),
        error: null,
      };
    };

    const run = (): { data: unknown; error: { message: string } | null } => {
      const m = order.mutacao;
      if (m) {
        if (name === "channel_sessions" && m.op === "update" && (m.payload as Row).archived_at) {
          beforeOfArchive?.();
          if (archivingWithoutReceipt) return { data: [], error: null };
        }
        const target = rowsOf(name).filter((l) => order.filtros.every((f) => f(l)));
        if (m.op === "update") target.forEach((l) => Object.assign(l, m.payload));
        else if (m.op === "insert") {
          const newValue = Array.isArray(m.payload) ? m.payload : [m.payload];
          newValue.forEach((l) => rowsOf(name).push({ ...(l as Row) }));
        } else if (m.op === "upsert") {
          const payload = { ...(m.payload as Row) };
          const existing = rowsOf(name).find((l) =>
            ["organization_id", "channel_session_id"].every((k) => l[k] === payload[k]),
          );
          if (existing) Object.assign(existing, payload);
          else rowsOf(name).push(payload);
        } else if (m.op === "delete") {
          state.tabelas[name] = rowsOf(name).filter(
            (l) => !order.filtros.every((f) => f(l)),
          );
        }

        return { data: order.colunas ? target.map((l) => projetar(order.colunas, l)) : null, error: null };
      }
      return select(false);
    };

    const api = {
      select(columns?: string, opts?: { count?: string }) {
        order.colunas = columns;
        order.contagem = opts?.count === "exact";
        return api;
      },
      eq(col: string, value: unknown) {
        order.filtros.push((l) => l[col] === value);
        return api;
      },
      neq(col: string, value: unknown) {
        order.filtros.push((l) => l[col] !== value);
        return api;
      },
      is(col: string, value: unknown) {
        order.filtros.push((l) => (value === null ? l[col] == null : l[col] === value));
        return api;
      },
      in(col: string, values: readonly unknown[]) {
        order.filtros.push((l) => (values as unknown[]).includes(l[col]));
        return api;
      },
      or(expression: string) {
        order.filtros.push((l) => homeOr(expression, l));
        return api;
      },
      not() {
        return api;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        order.ordem = { col, asc: opts?.ascending !== false };
        return api;
      },
      limit(n: number) {
        order.limite = n;
        return api;
      },
      update(payload: unknown) {
        record(name, "update", payload);
        order.mutacao = { op: "update", payload };
        return api;
      },
      delete() {
        record(name, "delete");
        order.mutacao = { op: "delete" };
        return api;
      },
      insert(payload: unknown) {
        record(name, "insert", payload);
        order.mutacao = { op: "insert", payload };
        return api;
      },
      upsert(payload: unknown) {
        record(name, "upsert", payload);
        order.mutacao = { op: "upsert", payload };
        return api;
      },
      maybeSingle() {
        return Promise.resolve(select(true));
      },
      then<T = unknown>(
        cumprido?: (v: { data: unknown; error: { message: string } | null }) => T | PromiseLike<T>,
        refused?: (reason: unknown) => T | PromiseLike<T>,
      ): Promise<T> {
        return Promise.resolve(run()).then(cumprido, refused);
      },
    };
    return api;
  }

  return {
    admin: { from } as never,
    aoArquivar(action: () => void) { beforeOfArchive = action; },
    semReciboDeArquivamento() { archivingWithoutReceipt = true; },
    semear(table: string, rows: Row[]) {
      state.tabelas[table] = rows.map((l) => ({ ...l }));
    },
    linhas(table: string) {
      return rowsOf(table);
    },
    escritas(table: string, op: string) {
      return state.ops.filter((o) => o.tabela === table && o.op === op);
    },
  };
}

vi.mock("@/lib/logger", () => ({
  logger: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => b.admin }));


vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  requireAuth: vi.fn(async () => ({ user: { id: "user-1" } })),
  loadAuthUser: vi.fn(async () => ({ id: "user-1", idioma: "pt-BR" })),
  activeOrganizationWithoutGate: vi.fn(async () => ({ orgId: ORG })),
}));
vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  apiActiveOrganization: vi.fn(async () => ({ ok: true, org: { orgId: ORG } })),
  requireRole: vi.fn(async () => ({ ok: true, org: { orgId: ORG }, user: { id: "user-1" } })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => b.admin) }));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: vi.fn(() => ({ getVerifiedSession: vi.fn(async () => null) })),
  wahaFriendlyError: (message: string) => message,
}));

let b = database();


function sessionDoEvent(id: string) {
  return { id, organization_id: ORG, is_warmup_complete: null, warmup_started_at: null };
}

async function event(status: string, id: string = SESSION) {
  await dispatchWahaEvent(
    b.admin,
    sessionDoEvent(id) as never,
    { event: "session.status", payload: { status } },
    "req-3416",
  );
}

function rowWithoutNumber(extra: Row = {}): Row {
  return {
    id: SESSION,
    organization_id: ORG,
    provider: "waha",

    waha_session_name: "org_00000000_a1b2c3d4",
    display_name: null,
    phone_number: null,
    status: "SCAN_QR_CODE",
    archived_at: null,
    created_at: "2026-10-25T10:00:00.000Z",
    metadata: { onboarding: true },
    ...extra,
  };
}

function rowPaired(extra: Row = {}): Row {
  return rowWithoutNumber({
    id: PAIRED,
    display_name: "Comercial",
    phone_number: "+5511999998888",
    status: "WORKING",
    ...extra,
  });
}

beforeEach(() => {
  b = database();
});

describe("scenario A — opened the QR, did not read it, expired", () => {
  it("⭐ asking for the QR does not open a critical warning in the Center", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);

    await event("SCAN_QR_CODE");

    expect(b.escritas("agent_inbox_items", "insert")).toEqual([]);
    expect(b.linhas("channel_sessions")).toHaveLength(1);
  });

  it("⭐ expiring without pairing DOES NOT become FAILED: the line is archived and the Control Panel remains silent", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);

    await event("FAILED");

    const row = b.linhas("channel_sessions")[0]!;
    expect(row, "a sessão sem número sumiu em vez de virar histórico").toBeTruthy();
    expect(row.status, "a linha virou uma sessão FAILED").not.toBe("FAILED");
    expect(row.status).toBe("STOPPED");
    expect(row.archived_at, "fora da UI sem arquivar").toEqual(expect.any(String));
    expect(b.escritas("agent_inbox_items", "insert")).toEqual([]);
  });

  it("⭐ the plan counter is released — this is what the subscription screen shows", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);

    expect((await readOrganizationUsage(b.admin as never, ORG))?.canais).toBe(1);

    await event("FAILED");

    expect(await readOrganizationUsage(b.admin as never, ORG)).toEqual({ assentos: 0, canais: 0 });
  });

  it("⭐ the red band does not appear after expiration", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);

    await event("FAILED");

    expect(await listDisconnectedConnections(b.admin as never, ORG)).toEqual([]);
  });

  it("⭐ the reopened assistant returns to NOT_STARTED, with the line waiting for pairing", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);

    await event("FAILED");

    const { GET } = await import("@/app/api/v1/onboarding/whatsapp/session/route");
    const response = await GET();
    const body = (await response.json()) as { data: { status: string } };

    expect(response.status).toBe(200);


    expect(body.data.status, "o assistente continuou com a sessão que expirou").toBe(
      "NOT_STARTED",
    );
    expect(b.linhas("channel_sessions")).toHaveLength(1);
    expect(await loadOnboardingChannel(b.admin as never, ORG)).toMatchObject({
      archived_at: expect.any(String),
    });
  });
});

describe("scenario B — the session that has already paired continues as today", () => {
  it("⭐ continues to COUNT on the plane and appears on the track when it falls", async () => {
    b.semear("channel_sessions", [rowPaired({ status: "FAILED" })]);

    expect(await readOrganizationUsage(b.admin as never, ORG)).toEqual({ assentos: 0, canais: 1 });
    expect(await listDisconnectedConnections(b.admin as never, ORG)).toEqual([
      { id: PAIRED, apelido: "Comercial", status: "FAILED" },
    ]);
  });

  it("⭐ continues WARNING: the drop in a number becomes critical in the Central", async () => {
    b.semear("channel_sessions", [rowPaired({ status: "WORKING" })]);

    await event("FAILED", PAIRED);

    const row = b.linhas("channel_sessions")[0]!;
    expect(row).toMatchObject({ status: "FAILED", phone_number: "+5511999998888" });

    const notice = b.escritas("agent_inbox_items", "insert")[0];
    expect(notice, "a conexão pareada parou de avisar").toBeTruthy();
    expect(notice?.payload).toMatchObject({
      kind: "channel_number_alert",
      severity: "critical",
      ref_kind: "channel_session",
      ref_id: row.id,
    });
  });

  it("the QR of an ALREADY paired number keeps asking for rescan — it's reconnection, not a defect", async () => {
    b.semear("channel_sessions", [rowPaired({ status: "FAILED" })]);

    await event("SCAN_QR_CODE", PAIRED);

    const notice = b.escritas("agent_inbox_items", "insert")[0];
    expect(notice?.payload).toMatchObject({ kind: "qr_rescan", severity: "critical" });
  });
});

describe("the track — session without number is not a dropped connection", () => {
  it("⭐ does not render 'WhatsApp without name is logged out' for session without number", async () => {


    b.semear("channel_sessions", [
      rowWithoutNumber({ id: "33333333-3333-4333-8333-333333333333", status: "FAILED" }),
      rowPaired({ status: "FAILED" }),
    ]);

    const falls = await listDisconnectedConnections(b.admin as never, ORG);

    expect(falls.map((c) => c.id)).toEqual([PAIRED]);
    expect(falls.every((c) => c.apelido !== "no name")).toBe(true);
  });

  it("⭐ fallen channel WITH nickname and no recorded number CONTINUES in the track", async () => {
    b.semear("channel_sessions", [
      rowWithoutNumber({
        id: "66666666-6666-4666-8666-666666666666",
        status: "FAILED",
        display_name: "Caído sem número",
      }),
    ]);

    const falls = await listDisconnectedConnections(b.admin as never, ORG);

    expect(falls).toEqual([
      {
        id: "66666666-6666-4666-8666-666666666666",
        apelido: "Caído sem número",
        status: "FAILED",
      },
    ]);
  });
});

describe("as cercas do arquivamento", () => {
  it("running reservation is NOT touched — the connection the person just requested continues", async () => {
    b.semear("channel_sessions", [rowWithoutNumber({ status: "STARTING" })]);
    b.semear("channel_connection_requests", [
      {
        id: "44444444-4444-4444-8444-444444444444",
        organization_id: ORG,
        channel_session_id: SESSION,
        state: "processing",
        lease_until: new Date(Date.now() + 60_000).toISOString(),
      },
    ]);

    await event("FAILED");



    expect(b.linhas("channel_sessions")).toHaveLength(1);
    expect(b.linhas("channel_sessions")[0]).toMatchObject({
      status: "FAILED",
      archived_at: null,
    });
    expect(b.escritas("agent_inbox_items", "insert")).toEqual([]);
  });

  it("COM session number is never archived by this path", async () => {
    b.semear("channel_sessions", [rowPaired({ status: "WORKING" })]);

    await event("FAILED", PAIRED);

    expect(b.linhas("channel_sessions")[0]).toMatchObject({ archived_at: null, status: "FAILED" });
  });

  it("archiving does not take history with it — the conversation on the line remains", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);
    b.semear("conversations", [
      {
        id: "55555555-5555-4555-8555-555555555555",
        organization_id: ORG,
        channel_session_id: SESSION,
      },
    ]);

    await event("FAILED");

    expect(b.linhas("channel_sessions")[0]).toMatchObject({ archived_at: expect.any(String) });
    expect(b.linhas("conversations")).toHaveLength(1);
  });
});


describe("pairing concurrent with QR expiration", () => {
  it("a number arrives after reading: neither archiving nor fallback drops the pairing", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);
    b.aoArquivar(() => {
      Object.assign(b.linhas("channel_sessions")[0]!, {
        phone_number: "+5511999998888", status: "WORKING", display_name: "Comercial",
      });
    });
    await event("FAILED");
    expect(b.linhas("channel_sessions")[0]).toMatchObject({
      phone_number: "+5511999998888", status: "WORKING", archived_at: null,
    });
    expect(b.escritas("agent_inbox_items", "update")).toEqual([]);
    expect(b.escritas("agent_inbox_items", "insert")).toEqual([]);
  });

  it("WORKING has already been confirmed, even without a mirrored phone: it does not archive or return to FAILED", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);
    b.aoArquivar(() => { b.linhas("channel_sessions")[0]!.status = "WORKING"; });
    await event("FAILED");
    expect(b.linhas("channel_sessions")[0]).toMatchObject({ status: "WORKING", archived_at: null });
    expect(b.escritas("agent_inbox_items", "update")).toEqual([]);
  });

  it("zero lines archived does not close warnings as if the session had been removed", async () => {
    b.semear("channel_sessions", [rowWithoutNumber()]);
    b.semear("agent_inbox_items", [{
      id: "aviso-aberto", organization_id: ORG, ref_kind: "channel_session", ref_id: SESSION,
      status: "open", kind: "channel_number_alert",
    }]);
    b.semear("channel_session_health", [{
      organization_id: ORG, channel_session_id: SESSION, escalated_status: "FAILED",
    }]);
    b.semReciboDeArquivamento();


    const outcome = await discardNeverPairedSession(b.admin, {
      id: SESSION, organization_id: ORG, status: "FAILED", phone_number: null,
    });
    expect(outcome).toBe("preservada");
    expect(b.linhas("channel_sessions")[0]!.archived_at).toBeNull();
    expect(b.escritas("agent_inbox_items", "update")).toEqual([]);
    expect(b.linhas("agent_inbox_items")[0]!.status).toBe("open");
    expect(b.linhas("channel_session_health")[0]!.escalated_status).toBe("FAILED");
    expect(b.escritas("channel_session_health", "update")).toEqual([]);
  });
});
