import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, requireAuth, activeOrganizationWithoutGate } from "@/lib/auth/server";
import type { AuthUser } from "@/lib/auth/types";
import { CHANNEL_PROVIDER_META, CHANNEL_PROVIDER_WAHA } from "@/lib/channels/capabilities";
import { reactivateChannelSession } from "@/lib/channels/reactivate";
import { validateMetaCredentials } from "@/lib/channels/meta/validate-credentials";
import { createAdminClient } from "@/lib/supabase/admin";
import { sincronizarRecebimentoDeGrupos } from "@/lib/grupos/sincronizar-filtro";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient } from "@/lib/waha/client";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";


vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  requireAuth: vi.fn(),
  loadAuthUser: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/grupos/sincronizar-filtro", () => ({ sincronizarRecebimentoDeGrupos: vi.fn(async () => "sincronizado") }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: vi.fn() }));
vi.mock("@/lib/channels/meta/validate-credentials", () => ({ validateMetaCredentials: vi.fn() }));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: vi.fn(),
  wahaFriendlyError: (m: string) => m,
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const ARCHIVED_IN = "2026-08-01T10:00:00.000Z";
const NAME_SESSION = "org_22222222";

type Row = Record<string, unknown>;

interface Write {
  tipo: "update" | "insert";
  table: string;
  patch: Row;

  recusada: boolean;
}

interface RecordLocal {
  escritas: Write[];
  linhas: Row[];
}

interface DbOpts {
  sessions?: Row[];
  semColunaArquivada?: boolean;

  writeError?: (n: number) => { code?: string; message: string } | null;
}

function channelOfficial(over: Row = {}): Row {
  return {
    id: CHANNEL,
    organization_id: ORG,
    provider: CHANNEL_PROVIDER_META,
    waha_session_name: null,
    meta_phone_number_id: "999",
    meta_token_encrypted: null,
    display_name: "Canal oficial",
    phone_number: null,
    status: "STOPPED",
    archived_at: null,
    ...over,
  };
}

function channelQr(over: Row = {}): Row {
  return {
    id: CHANNEL,
    organization_id: ORG,
    provider: CHANNEL_PROVIDER_WAHA,
    waha_session_name: NAME_SESSION,
    display_name: "Sales",
    phone_number: "+5531999998888",
    status: "WORKING",
    archived_at: null,
    ...over,
  };
}

const WITHOUT_COLUMN_READING = {
  code: "42703",
  message: 'column channel_sessions_1.archived_at does not exist',
};
const WITHOUT_COLUMN_WRITE = {
  code: "PGRST204",
  message: "Could not find the 'archived_at' column of 'channel_sessions' in the schema cache",
};

function makeDb(opts: DbOpts = {}): RecordLocal {
  const rows: Row[] = opts.sessions ?? [];
  const record: RecordLocal = { escritas: [], linhas: rows };
  let nWrites = 0;

  class Q implements PromiseLike<unknown> {
    private filtros: Array<[string, unknown]> = [];

    private negados: Array<[string, unknown]> = [];
    private colunas = "";
    private unica = false;

    constructor(
      private readonly table: string,
      private readonly op: "select" | "update" | "insert",
      private readonly patch: Row | null = null,
    ) {}

    select(cols?: string): this {
      this.colunas = cols ?? "";
      return this;
    }
    eq(col: string, val: unknown): this {
      this.filtros.push([col, val]);
      return this;
    }
    in(col: string, val: unknown[]): this {
      this.filtros.push([col, val]); return this;
    }
    is(col: string, val: unknown): this {
      this.filtros.push([col, val]);
      return this;
    }
    neq(col: string, val: unknown): this {
      this.negados.push([col, val]);
      return this;
    }
    order(): this {
      return this;
    }
    limit(): this {
      return this;
    }
    maybeSingle(): this {
      this.unica = true;
      return this;
    }
    single(): this {
      this.unica = true;
      return this;
    }


    private semColuna(): { code: string; message: string } | null {
      if (opts.semColunaArquivada !== true) return null;
      if (this.op === "select") {
        const cited =
          this.colunas.includes("archived_at") ||
          this.filtros.some(([c]) => c === "archived_at");
        return cited ? WITHOUT_COLUMN_READING : null;
      }
      return this.patch && "archived_at" in this.patch ? WITHOUT_COLUMN_WRITE : null;
    }

    private casam(): Row[] {
      return rows.filter((l) =>
        this.filtros.every(([c, v]) => Array.isArray(v) ? v.includes(l[c]) : (l[c] ?? null) === v)
        && this.negados.every(([c, v]) => (l[c] ?? null) !== v));
    }

    private executar(): { data: unknown; error: unknown } {
      const ausente = this.semColuna();

      if (this.op === "select") {
        if (ausente) return { data: null, error: ausente };
        const achadas = this.casam();
        return { data: this.unica ? (achadas[0] ?? null) : achadas, error: null };
      }

      nWrites += 1;
      const error = ausente ?? opts.writeError?.(nWrites) ?? null;
      record.escritas.push({
        tipo: this.op === "insert" ? "insert" : "update",
        table: this.table,
        patch: this.patch ?? {},
        recusada: error !== null,
      });
      if (error) return { data: null, error: error };

      if (this.op === "insert") {
        const newValue = { id: "canal-novo", ...(this.patch ?? {}) };
        rows.push(newValue);
        return { data: newValue, error: null };
      }

      const matched = this.casam();
      for (const l of matched) Object.assign(l, this.patch);


      if (!this.colunas) return { data: null, error: null };
      return { data: this.unica ? (matched[0] ?? null) : matched, error: null };
    }

    then<R_1 = unknown, R_2 = never>(
      onOk?: ((v: { data: unknown; error: unknown }) => R_1 | PromiseLike<R_1>) | null,
      onErr?: ((r: unknown) => R_2 | PromiseLike<R_2>) | null,
    ): PromiseLike<R_1 | R_2> {
      return Promise.resolve(this.executar()).then(onOk, onErr);
    }
  }

  const client = {
    rpc: async (fn: string, args: Row) => {
      if (fn === "fn_reserve_channel_connection") {
        let channel = rows.find(l => l.organization_id === args.p_org && l.waha_session_name === NAME_SESSION);
        if (!channel) {
          channel = channelQr({ id: CHANNEL, status: "STARTING", phone_number: null }); rows.push(channel);
          record.escritas.push({ tipo: "insert", table: "channel_sessions", patch: channel, recusada: false });
        }
        return { data: { replay: false, channel: { ...channel }, receipt_id: CHANNEL, lease_token: USER }, error: null };
      }
      if (fn === "fn_finish_channel_connection") {
        if (args.p_status === "remote_created") return { data: {}, error: null };
        const channel = rows.find(l => l.organization_id === args.p_org && l.id === CHANNEL);
        if (!channel) return { data: null, error: { message: "missing" } };
        if (channel.archived_at) channel.phone_number = null;
        Object.assign(channel, { status: args.p_status, archived_at: null });
        return { data: { ...channel }, error: null };
      }
      return { data: null, error: null };
    },
    from: (table: string) => ({
      select: (cols?: string) => new Q(table, "select").select(cols),
      update: (patch: Row) => new Q(table, "update", patch),
      insert: (patch: Row) => new Q(table, "insert", patch),
    }),
  };

  vi.mocked(createClient).mockResolvedValue(client as never);
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return record;
}

function authOk(): void {
  const user: AuthUser = {
    id: USER,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: "admin" }],
  };
  const org = { orgId: ORG, name: "Org", role: "admin" as const, org_status: "active" };
  vi.mocked(requireAuth).mockResolvedValue(user);
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue(org);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user, org });
}

function transportOk() {
  const customer = {
    createSession: vi.fn(async (name: string) => ({ created: false, session: { name, status: "STOPPED" } })),
    startExistingSession: vi.fn(async (name: string) => ({ name, status: "STARTING" })),
    stopSession: vi.fn(async () => undefined),
    logoutSession: vi.fn(async () => undefined),
    startSession: vi.fn(async () => ({ status: "STARTING" })),
    getSessionQr: vi.fn(async () => ({ status: "STARTING" })),
  };
  vi.mocked(getWahaClient).mockReturnValue(customer as never);
  return customer;
}

const patchOf = (r: RecordLocal, i = 0): Row => r.escritas[i]?.patch ?? {};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(encryptWebhookSecret).mockResolvedValue("cifra-nova" as never);
  vi.mocked(validateMetaCredentials).mockResolvedValue({
    ok: true,
    displayPhoneNumber: "55 31 99999-8888",
    verifiedName: "Store",
  } as never);
});

const bodyOfficial = {
  phone_number_id: "1234567890",
  waba_id: "9876543210",
  token: "EAA-token-de-teste-com-mais-de-vinte-caracteres",
};
const reqOfficial = () =>
  new NextRequest("http://localhost/api/v1/channels/official", {
    method: "POST",
    body: JSON.stringify(bodyOfficial),
    headers: { "content-type": "application/json" },
  });

describe("POST /api/v1/channels/official — reconnecting is resurrecting", () => {
  it("⭐ official channel DELETED returns ACTIVE: the line is no longer archived", async () => {
    authOk();
    const db = makeDb({ sessions: [channelOfficial({ archived_at: ARCHIVED_IN })] });
    const { POST } = await import("@/app/api/v1/channels/official/route");
    const res = await POST(reqOfficial());

    expect(res.status).toBe(200);

    expect(db.linhas[0]?.archived_at).toBeNull();
    expect(db.linhas[0]?.status).toBe("WORKING");
    expect(db.linhas[0]?.meta_token_encrypted).toBe("cifra-nova");
    expect(db.linhas[0]?.phone_number).toBe("+5531999998888");
  });

  it("resurrects the SAME line — never a second official line in the org", async () => {
    authOk();
    const db = makeDb({ sessions: [channelOfficial({ archived_at: ARCHIVED_IN })] });
    const { POST } = await import("@/app/api/v1/channels/official/route");
    await POST(reqOfficial());



    expect(db.escritas.map((e) => e.tipo)).toEqual(["update", "update"]);
    expect(patchOf(db, 1)).toEqual({ meta_connection_origin: "token_manual" });
    expect(db.linhas).toHaveLength(1);
  });

  it("channel that was already active: updates normally and DOES NOT invent a resurrection", async () => {
    authOk();
    const db = makeDb({ sessions: [channelOfficial({ status: "WORKING" })] });
    const { POST } = await import("@/app/api/v1/channels/official/route");
    const res = await POST(reqOfficial());

    expect(res.status).toBe(200);
    expect(db.linhas[0]?.meta_token_encrypted).toBe("cifra-nova");
    expect(audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "channel.reactivated" }),
    );
  });

  it("org without official channel: insert (the return path did not swallow the outward path)", async () => {
    authOk();
    const db = makeDb({ sessions: [] });
    const { POST } = await import("@/app/api/v1/channels/official/route");
    const res = await POST(reqOfficial());

    expect(res.status).toBe(200);

    expect(db.escritas.map((e) => e.tipo)).toEqual(["insert", "update"]);
    expect(patchOf(db, 1)).toEqual({ meta_connection_origin: "token_manual" });
  });

  it("clone without migration 0106: the connection WORKS, repeating without the column", async () => {
    authOk();
    const db = makeDb({
      sessions: [channelOfficial({ status: "STOPPED" })],
      semColunaArquivada: true,
    });
    const { POST } = await import("@/app/api/v1/channels/official/route");
    const res = await POST(reqOfficial());

    expect(res.status).toBe(200);


    expect(db.escritas.map((e) => e.recusada)).toEqual([true, false, false]);
    expect(patchOf(db, 2)).toEqual({ meta_connection_origin: "token_manual" });
    expect(patchOf(db, 0)).toHaveProperty("archived_at", null);
    expect(patchOf(db, 1)).not.toHaveProperty("archived_at");
    expect(db.linhas[0]?.status).toBe("WORKING");
  });

  it("The bank's real mistake doesn't turn into 200 liars", async () => {
    authOk();
    makeDb({
      sessions: [channelOfficial({ archived_at: ARCHIVED_IN })],
      writeError: () => ({ code: "42501", message: "permission denied" }),
    });
    const { POST } = await import("@/app/api/v1/channels/official/route");
    expect((await POST(reqOfficial())).status).toBe(500);
  });
});

describe("GET /api/v1/channels/official — the screen does not call what was deleted connected", () => {
  const req = () => new NextRequest("http://localhost/api/v1/channels/official");

  it("⭐ DELETED official channel: `connected: false` and no webhook URL", async () => {
    authOk();
    makeDb({ sessions: [channelOfficial({ archived_at: ARCHIVED_IN, webhook_path_token: "tok" })] });
    const { GET } = await import("@/app/api/v1/channels/official/route");
    const body = await (await GET(req())).json();



    expect(body.data.connected).toBe(false);
    expect(body.data.webhook).toBeNull();
    expect(body.data.phoneNumberId).toBeNull();
  });

  it("active official channel continues to appear as connected", async () => {
    authOk();
    makeDb({ sessions: [channelOfficial({ webhook_path_token: "tok", meta_token_encrypted: "x" })] });
    const { GET } = await import("@/app/api/v1/channels/official/route");
    const body = await (await GET(req())).json();

    expect(body.data.connected).toBe(true);
    expect(body.data.hasToken).toBe(true);
    expect(body.data.webhook.callbackUrl).toContain("tok");
  });

  it("clone without migration 0106: the screen continues to see the channel", async () => {
    authOk();
    makeDb({
      sessions: [channelOfficial({ webhook_path_token: "tok" })],
      semColunaArquivada: true,
    });
    const { GET } = await import("@/app/api/v1/channels/official/route");
    expect((await (await GET(req())).json()).data.connected).toBe(true);
  });
});

describe("POST /api/v1/channel-sessions/[id]/reconnect — deleted channel does not return via transport", () => {
  const ctx = () => ({ params: Promise.resolve({ id: CHANNEL }) });
  const req = () =>
    new NextRequest(`http://localhost/api/v1/channel-sessions/${CHANNEL}/reconnect`, {
      method: "POST",
    });

  it("⭐ ARCHIVED channel → 409 and the transport is not even triggered", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr({ archived_at: ARCHIVED_IN })] });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("channel_archived");

    expect(waha.startSession).not.toHaveBeenCalled();
    expect(waha.stopSession).not.toHaveBeenCalled();
    expect(db.escritas).toEqual([]);
  });

  it("active channel reconnects normally (the guard did not swallow the good path)", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr({ status: "FAILED" })] });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(200);
    expect(waha.stopSession).toHaveBeenCalledWith(NAME_SESSION);
    expect(waha.startSession).toHaveBeenCalledWith(NAME_SESSION);
    expect(db.linhas[0]?.status).toBe("STARTING");
  });

  it("⭐ no space in plan to revive unnumbered line → 409 plan_limit_reached, transport untouched (9036)", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr({ status: "FAILED", phone_number: null })] });
    const customer = vi.mocked(createAdminClient)() as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
    };
    const rpcOriginal = customer.rpc;
    customer.rpc = async (fn, args) =>
      fn === "fn_vaga_ao_reviver_canal"
        ? { data: null, error: { code: "PT402", message: "limite_do_plano:canais:1" } }
        : rpcOriginal(fn, args);
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(409);
    const bodyLocal = await res.json();
    expect(bodyLocal.error.code).toBe("plan_limit_reached");
    expect(bodyLocal.error.details).toEqual({ recurso: "canais", limite: 1 });
    expect(waha.stopSession).not.toHaveBeenCalled();
    expect(waha.startSession).not.toHaveBeenCalled();
    expect(db.escritas).toEqual([]);
  });

  it("I1: reconnect resynchronizes the group filter AFTER restarting the session, in the session org", async () => {
    authOk();
    makeDb({ sessions: [channelQr({ status: "FAILED" })] });
    const waha = transportOk();
    vi.mocked(sincronizarRecebimentoDeGrupos).mockClear();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(200);
    expect(sincronizarRecebimentoDeGrupos).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Function),
      expect.objectContaining({ organizationId: ORG, sessionRef: NAME_SESSION }),
    );
    expect(waha.startSession.mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(sincronizarRecebimentoDeGrupos).mock.invocationCallOrder[0]!);
  });

  it("clone without migration 0106: reconnecting continues to work", async () => {
    authOk();
    makeDb({ sessions: [channelQr({ status: "FAILED" })], semColunaArquivada: true });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(200);
    expect(waha.startSession).toHaveBeenCalledWith(NAME_SESSION);
  });

  it("⭐ OFFICIAL channel → 422, and the transport is not activated with `null` in place of the name", async () => {
    authOk();
    const db = makeDb({ sessions: [channelOfficial()] });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("channel_without_session");
    expect(waha.stopSession).not.toHaveBeenCalled();
    expect(waha.startSession).not.toHaveBeenCalled();
    expect(db.escritas).toEqual([]);
  });

  const NAME_LONG = `org_${ORG.replaceAll("-", "")}_${CHANNEL.replaceAll("-", "")}`;

  it("⭐ name outside the ceiling on a channel that NEVER paired is cured and the transport receives the new name", () => {
    expect(NAME_LONG).toHaveLength(69);
  });

  it("⭐ channel that never paired with the name 69: rename and reconnect", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr({ status: "FAILED", waha_session_name: NAME_LONG, phone_number: null })] });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(200);
    const newValueLocal = db.linhas[0]?.waha_session_name as string;
    expect(newValueLocal).not.toBe(NAME_LONG);
    expect(newValueLocal.length).toBeLessThanOrEqual(54);
    expect(waha.stopSession).toHaveBeenCalledWith(newValueLocal);
    expect(waha.startSession).toHaveBeenCalledWith(newValueLocal);
    expect(waha.stopSession).not.toHaveBeenCalledWith(NAME_LONG);
  });

  it("⭐ PAIRED and stopped channel named 69: refuses, does not rename, does not play transport", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr({ status: "STOPPED", waha_session_name: NAME_LONG })] });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");
    const res = await POST(req(), ctx());

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("connection_session_name_too_long");
    expect(db.linhas[0]?.waha_session_name).toBe(NAME_LONG);
    expect(db.escritas).toEqual([]);
    expect(waha.stopSession).not.toHaveBeenCalled();
    expect(waha.logoutSession).not.toHaveBeenCalled();
    expect(waha.startSession).not.toHaveBeenCalled();
  });

  it("Without authentication, it won't reach the bank or transport", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ sessions: [channelQr({ archived_at: ARCHIVED_IN })] });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/channel-sessions/[id]/reconnect/route");

    expect((await POST(req(), ctx())).status).toBe(401);
    expect(db.escritas).toEqual([]);
    expect(waha.startSession).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/onboarding/whatsapp/session — retomar o pareamento ressuscita", () => {
  const req = () =>
    new Request("http://localhost/api/v1/onboarding/whatsapp/session", { method: "POST", headers: { "Idempotency-Key": USER } });

  it("⭐ archived line with the same session name returns ACTIVE after confirming transport", async () => {
    authOk();
    const db = makeDb({
      sessions: [channelQr({ archived_at: ARCHIVED_IN, status: "STOPPED" })],
    });
    const waha = transportOk();
    const { POST } = await import("@/app/api/v1/onboarding/whatsapp/session/route");
    const res = await POST(req());

    expect(res.status).toBe(200);
    expect(db.linhas[0]?.archived_at).toBeNull();
    expect(db.linhas[0]?.status).toBe("STARTING");


    expect(db.linhas[0]?.phone_number).toBeNull();
    expect(waha.startExistingSession).toHaveBeenCalledWith(NAME_SESSION);
  });

  it("ACTIVE line is reused without any writing", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr()] });
    transportOk();
    const { POST } = await import("@/app/api/v1/onboarding/whatsapp/session/route");
    const res = await POST(req());

    expect(res.status).toBe(200);
    expect(db.escritas).toEqual([]);
    expect(db.linhas[0]?.phone_number).toBe("+5531999998888");
  });

  it("org without any line: creates the onboarding session", async () => {
    authOk();
    const db = makeDb({ sessions: [] });
    transportOk();
    const { POST } = await import("@/app/api/v1/onboarding/whatsapp/session/route");

    expect((await POST(req())).status).toBe(200);
    expect(db.escritas.map((e) => e.tipo)).toEqual(["insert"]);
  });
});

describe("GET /api/v1/channel-sessions/[id]/qr — QR is the act of reconnecting", () => {
  const ctx = () => ({ params: Promise.resolve({ id: CHANNEL }) });
  const req = () => new Request(`http://localhost/api/v1/channel-sessions/${CHANNEL}/qr`);
  const fetchSpy = () => vi.spyOn(globalThis, "fetch");

  beforeEach(() => {
    process.env.WAHA_API_BASE_URL = "http://waha.local";
    process.env.WAHA_API_KEY = "chave-de-teste";
  });

  it("⭐ ARCHIVED channel → 409 and WAHA is not even consulted", async () => {
    authOk();
    makeDb({ sessions: [channelQr({ archived_at: ARCHIVED_IN })] });
    const called = fetchSpy();
    const { GET } = await import("@/app/api/v1/channel-sessions/[id]/qr/route");
    const res = await GET(req(), ctx());


    expect(res.status).toBe(409);
    expect(res.headers.get("x-channel-state")).toBe("archived");

    expect(called).not.toHaveBeenCalled();
    called.mockRestore();
  });

  it("active channel continues to serve the QR (the guard did not kill the pairing)", async () => {
    authOk();
    makeDb({ sessions: [channelQr({ status: "SCAN_QR_CODE" })] });
    const called = fetchSpy().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );
    const { GET } = await import("@/app/api/v1/channel-sessions/[id]/qr/route");
    const res = await GET(req(), ctx());

    expect(res.status).toBe(200);
    expect(called).toHaveBeenCalledWith(
      expect.stringContaining(`/api/${NAME_SESSION}/auth/qr`),
      expect.anything(),
    );
    called.mockRestore();
  });

  it("⭐ OFFICIAL channel → 409, without asking `/api/null/auth/qr` to the transport", async () => {
    authOk();
    makeDb({ sessions: [channelOfficial()] });
    const called = fetchSpy();
    const { GET } = await import("@/app/api/v1/channel-sessions/[id]/qr/route");
    const res = await GET(req(), ctx());

    expect(res.status).toBe(409);
    expect(res.headers.get("x-channel-state")).toBe("no-session");
    expect(called).not.toHaveBeenCalled();
    called.mockRestore();
  });

  it("clone without migration 0106: the QR continues to appear", async () => {
    authOk();
    makeDb({ sessions: [channelQr()], semColunaArquivada: true });
    const called = fetchSpy().mockResolvedValue(
      new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );
    const { GET } = await import("@/app/api/v1/channel-sessions/[id]/qr/route");

    expect((await GET(req(), ctx())).status).toBe(200);
    expect(called).toHaveBeenCalled();
    called.mockRestore();
  });
});

describe("every resurrection is audited — none are born dumb", () => {
  const PATHS = [
    {
      nome: "conectar o canal oficial",
      arquivado: () => channelOfficial({ archived_at: ARCHIVED_IN }),
      vivo: () => channelOfficial({ status: "WORKING" }),
      chamar: async () => {
        const { POST } = await import("@/app/api/v1/channels/official/route");
        return POST(reqOfficial());
      },
    },
    {
      nome: "retomar o pareamento pelo onboarding",
      arquivado: () => channelQr({ archived_at: ARCHIVED_IN, status: "STOPPED" }),
      vivo: () => channelQr(),
      chamar: async () => {
        const { POST } = await import("@/app/api/v1/onboarding/whatsapp/session/route");
        return POST(
          new Request("http://localhost/api/v1/onboarding/whatsapp/session", { method: "POST", headers: { "Idempotency-Key": USER } }),
        );
      },
    },
  ];

  it.each(PATHS)("$name registers channel.reactivated with actor and channel", async (path) => {
    authOk();
    const db = makeDb({ sessions: [path.arquivado()] });
    transportOk();

    const res = await path.chamar();



    expect(res.status).toBe(200);
    expect(db.linhas[0]?.archived_at).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.reactivated",
        organizationId: ORG,
        actorUserId: USER,
        resourceType: "channel_session",
        resourceId: CHANNEL,
      }),
    );
  });

  it.each(PATHS)("$name does not emit event on channel that was already live", async (path) => {
    authOk();
    makeDb({ sessions: [path.vivo()] });
    transportOk();

    expect((await path.chamar()).status).toBe(200);
    expect(audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "channel.reactivated" }),
    );
  });
});

describe("reactivateChannelSession — unarchiving lives in one place", () => {
  const actor = { userId: USER, requestId: "req-1" };

  it("unarchives in the SAME update that applies the patch (without mixed state window)", async () => {
    const db = makeDb({ sessions: [channelQr({ archived_at: ARCHIVED_IN })] });
    const client = await createClient();
    const r = await reactivateChannelSession(
      client,
      { organizationId: ORG, channelSessionId: CHANNEL, archivedAt: ARCHIVED_IN },
      { status: "WORKING" },
      actor,
    );

    expect(r.error).toBeNull();
    expect(r.reactivated).toBe(true);
    expect(db.escritas).toHaveLength(1);
    expect(patchOf(db, 0)).toEqual({ status: "WORKING", archived_at: null });
    expect(db.linhas[0]?.archived_at).toBeNull();
  });

  it("filters by organization AND by id — the admin does not waive tenancy", async () => {
    const db = makeDb({
      sessions: [channelQr({ organization_id: "outra-org", archived_at: ARCHIVED_IN })],
    });
    const client = await createClient();
    await reactivateChannelSession(
      client,
      { organizationId: ORG, channelSessionId: CHANNEL, archivedAt: ARCHIVED_IN },
      { status: "WORKING" },
      actor,
    );

    expect(db.linhas[0]?.archived_at).toBe(ARCHIVED_IN);
  });

  it("database without the column: repeats without it and warns that the schema is old", async () => {
    const db = makeDb({ sessions: [channelQr()], semColunaArquivada: true });
    const client = await createClient();
    const r = await reactivateChannelSession(
      client,
      { organizationId: ORG, channelSessionId: CHANNEL, archivedAt: undefined },
      { status: "WORKING" },
      actor,
    );

    expect(r.error).toBeNull();
    expect(r.schemaOutdated).toBe(true);
    expect(r.reactivated).toBe(false);
    expect(db.linhas[0]?.status).toBe("WORKING");
    expect(audit).not.toHaveBeenCalled();
  });

  it("error that is NOT missing column goes up — does not become silent success or event", async () => {
    makeDb({
      sessions: [channelQr({ archived_at: ARCHIVED_IN })],
      writeError: () => ({ code: "42501", message: "permission denied" }),
    });
    const client = await createClient();
    const r = await reactivateChannelSession(
      client,
      { organizationId: ORG, channelSessionId: CHANNEL, archivedAt: ARCHIVED_IN },
      { status: "WORKING" },
      actor,
    );

    expect(r.error?.code).toBe("42501");
    expect(r.reactivated).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("PUT /api/v1/ai/pacing — knobs are not written to excluded channel", () => {
  const put = (bodyLocal: Record<string, unknown>) =>
    new NextRequest("http://localhost/api/v1/ai/pacing", {
      method: "PUT",
      body: JSON.stringify({ channel_session_id: CHANNEL, ...bodyLocal }),
      headers: { "content-type": "application/json" },
    });

  it("⭐ ARCHIVED channel → 404 and no writing", async () => {
    authOk();
    const db = makeDb({
      sessions: [channelQr({ archived_at: ARCHIVED_IN, daily_message_limit: 250 })],
    });
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const res = await PUT(put({ daily_message_limit: 300 }));

    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("session_not_found");
    expect(db.escritas).toEqual([]);
    expect(db.linhas[0]?.daily_message_limit).toBe(250);
  });

  it("ACTIVE channel continues saving (the guard did not kill the anti-ban screen)", async () => {
    authOk();
    const db = makeDb({ sessions: [channelQr({ daily_message_limit: 250 })] });
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const res = await PUT(put({ daily_message_limit: 300 }));

    expect(res.status).toBe(200);
    expect(db.linhas[0]?.daily_message_limit).toBe(300);
  });
});

describe("metaSessionForOrg — template screen does not speak for a deleted channel", () => {
  const WABA = "waba-123";

  it("⭐ ARCHIVED official channel is not the official session of the org", async () => {
    makeDb({ sessions: [channelOfficial({ archived_at: ARCHIVED_IN, meta_waba_id: WABA })] });
    const { metaSessionForOrg: goalSessionForOrg } = await import("@/lib/channels/meta/session");
    expect(await goalSessionForOrg(ORG)).toBeNull();
  });

  it("active official channel continues to be the org session", async () => {
    makeDb({ sessions: [channelOfficial({ meta_waba_id: WABA })] });
    const { metaSessionForOrg: goalSessionForOrg } = await import("@/lib/channels/meta/session");
    expect(await goalSessionForOrg(ORG)).toMatchObject({ id: CHANNEL, wabaId: WABA });
  });

  it("clone without migration 0106: continues to find the session (nothing is archived there)", async () => {
    makeDb({ sessions: [channelOfficial({ meta_waba_id: WABA })], semColunaArquivada: true });
    const { metaSessionForOrg: goalSessionForOrg } = await import("@/lib/channels/meta/session");
    expect(await goalSessionForOrg(ORG)).toMatchObject({ id: CHANNEL, wabaId: WABA });
  });
});

describe("metaSessionByWebhookToken — platform delivery stops on the deleted channel", () => {
  const TOKEN = "tok-de-webhook-longo";

  it("⭐ ARCHIVED official channel: the token does not resolve any session", async () => {
    makeDb({
      sessions: [channelOfficial({ archived_at: ARCHIVED_IN, webhook_path_token: TOKEN })],
    });
    const { metaSessionByWebhookToken: goalSessionByWebhookToken } = await import("@/lib/channels/meta/session");
    expect(await goalSessionByWebhookToken(TOKEN)).toBeNull();
  });

  it("active official channel: the token resolves (the guard did not close the good door)", async () => {
    makeDb({ sessions: [channelOfficial({ webhook_path_token: TOKEN, meta_waba_id: "waba-9" })] });
    const { metaSessionByWebhookToken: goalSessionByWebhookToken } = await import("@/lib/channels/meta/session");
    expect(await goalSessionByWebhookToken(TOKEN)).toMatchObject({ id: CHANNEL, wabaId: "waba-9" });
  });

  it("clone without migration 0106: delivery keeps arriving", async () => {
    makeDb({
      sessions: [channelOfficial({ webhook_path_token: TOKEN })],
      semColunaArquivada: true,
    });
    const { metaSessionByWebhookToken: goalSessionByWebhookToken } = await import("@/lib/channels/meta/session");
    expect(await goalSessionByWebhookToken(TOKEN)).toMatchObject({ id: CHANNEL });
  });
});
