import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWahaClient } from "@/lib/waha/client";
import { deleteSocialSubscription } from "@/lib/channels/social/store";
import { logger } from "@/lib/logger";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

// `orgAtivaDaApi` is REAL (over the mocked `activeOrganizationWithoutGate`): it decides the 403 for a suspended organization.
vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),
  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: vi.fn(),
  wahaFriendlyError: (m: string) => m,
}));
vi.mock("@/lib/channels/social/store", () => ({ deleteSocialSubscription: vi.fn() }));
// The row's credential arrives ENCRYPTED: this only checks that the route asks to
// decrypt the untouched column — actual decryption belongs to the module, not this route.
vi.mock("@/lib/webhooks/secrets", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return { ...real, decryptWebhookSecret: vi.fn() };
});

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown>;

interface Write {
  tipo: "update" | "delete";
  table: string;
  patch: Row | null;
  filtros: Array<[string, unknown]>;
}

interface DbRecord {
  escritas: Write[];
  /** Observable order of EVERYTHING with side effects (transport + database). */
  eventos: string[];
  linhas: (table: string) => Row[];
}

interface DbOpts {
  /** `channel_sessions` rows. Default: one QR-paired channel from the ORG. */
  sessions?: Row[];
  /** Other tables, by name — this is what the impact count reads. */
  rows?: Record<string, Row[]>;
  readError?: (table: string) => { code?: string; message: string } | null;
  /** Database error on the nth write (1-based), as PostgREST would return it. */
  writeError?: (n: number, table: string) => { code?: string; message: string } | null;
}

function channel(over: Row = {}): Row {
  return {
    id: CHANNEL,
    organization_id: ORG,
    provider: "waha",
    waha_session_name: "org_2222_abc",
    display_name: "Comercial",
    phone_number: "+5531999998888",
    status: "WORKING",
    archived_at: null,
    ...over,
  };
}

function makeDb(opts: DbOpts = {}): DbRecord {
  const record: DbRecord = {
    escritas: [],
    eventos: [],
    linhas: (t) => tables[t] ?? [],
  };
  const tables: Record<string, Row[]> = {
    channel_sessions: opts.sessions ?? [channel()],
    ...(opts.rows ?? {}),
  };
  let writeCount = 0;

  class Q implements PromiseLike<unknown> {
    private filtros: Array<[string, unknown]> = [];
    private inclusoes: Array<[string, unknown[]]> = [];
    private limite: number | undefined;
    private ordenacao: { col: string; ascending: boolean } | undefined;
    private head = false;
    private contar = false;
    private single = false;

    constructor(
      private readonly table: string,
      private readonly op: "select" | "update" | "delete",
      private readonly patch: Row | null = null,
    ) {}

    select(_cols?: string, o?: { count?: string; head?: boolean }): this {
      this.head = o?.head === true;
      this.contar = o?.count !== undefined;
      return this;
    }
    eq(col: string, val: unknown): this {
      this.filtros.push([col, val]);
      return this;
    }
    is(col: string, val: unknown): this {
      this.filtros.push([col, val]);
      return this;
    }
    in(col: string, values: unknown[]): this {
      this.inclusoes.push([col, values]);
      return this;
    }
    order(col: string, options?: { ascending?: boolean }): this {
      this.ordenacao = { col, ascending: options?.ascending !== false };
      return this;
    }
    limit(n: number): this {
      this.limite = n;
      return this;
    }
    maybeSingle(): this {
      this.single = true;
      return this;
    }

    private casam(): Row[] {
      const rows = tables[this.table] ?? [];
      return rows.filter((l) => this.filtros.every(([c, v]) => (l[c] ?? null) === v)
        && this.inclusoes.every(([c, values]) => values.includes(l[c])));
    }

    private executar(): { data: unknown; error: unknown; count?: number } {
      if (this.op === "select") {
        const error = opts.readError?.(this.table);
        if (error) return { data: null, error };
        let achadas = this.casam();
        const order = this.ordenacao;
        if (order) achadas.sort((a, b) => String(a[order.col]).localeCompare(String(b[order.col])) * (order.ascending ? 1 : -1));
        if (this.limite !== undefined) achadas = achadas.slice(0, this.limite);
        if (this.contar) return { data: null, error: null, count: achadas.length };
        if (this.head) return { data: null, error: null };
        return { data: this.single ? (achadas[0] ?? null) : achadas, error: null };
      }

      writeCount += 1;
      const error = opts.writeError?.(writeCount, this.table) ?? null;
      record.escritas.push({
        tipo: this.op,
        table: this.table,
        patch: this.patch,
        filtros: this.filtros,
      });
      record.eventos.push(`${this.op}:${this.table}`);
      if (error) return { data: null, error: error };

      const target = this.casam();
      if (this.op === "delete") {
        tables[this.table] = (tables[this.table] ?? []).filter((l) => !target.includes(l));
      } else {
        for (const l of target) Object.assign(l, this.patch);
      }
      return { data: null, error: null };
    }

    then<R1 = unknown, R2 = never>(
      onOk?: ((v: { data: unknown; error: unknown; count?: number }) => R1 | PromiseLike<R1>) | null,
      onErr?: ((r: unknown) => R2 | PromiseLike<R2>) | null,
    ): PromiseLike<R1 | R2> {
      return Promise.resolve(this.executar()).then(onOk, onErr);
    }
  }

  const client = {
    from: (table: string) => ({
      select: (cols?: string, o?: { count?: string; head?: boolean }) =>
        new Q(table, "select").select(cols, o),
      update: (patch: Row) => new Q(table, "update", patch),
      delete: () => new Q(table, "delete"),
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
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG, name: "Org", role: "admin" },
  });
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG, name: "Org", role: "admin", org_status: "active" });
}

/** Transport for the QR-paired channel, recording order alongside the database. */
function wahaOk(record: DbRecord) {
  const client = {
    logoutSession: vi.fn(async () => {
      record.eventos.push("waha:logout");
    }),
    deleteSession: vi.fn(async () => {
      record.eventos.push("waha:delete");
    }),
    getVerifiedSession: vi.fn(async () => ({ name: "org_2222_abc", status: "WORKING", me: { id: "5531999998888@c.us" } })),
  };
  vi.mocked(getWahaClient).mockReturnValue(client as never);
  return client;
}

const ctx = (id = CHANNEL) => ({ params: Promise.resolve({ id }) });
const reqDelete = (id = CHANNEL) =>
  new NextRequest(`http://localhost/api/v1/channel-sessions/${id}`, { method: "DELETE" });
const reqGet = (qs = "", id = CHANNEL) =>
  new NextRequest(`http://localhost/api/v1/channel-sessions/${id}${qs}`);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DELETE /api/v1/channel-sessions/[id]", () => {
  it("requires admin", async () => {
    authOk();
    const db = makeDb();
    wahaOk(db);
    const { DELETE } = await import("./route");
    await DELETE(reqDelete(), ctx());
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("admin");
  });

  it("without auth, passes through the response without writing or revoking", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb();
    const waha = wahaOk(db);
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(401);
    expect(db.escritas).toEqual([]);
    expect(waha.logoutSession).not.toHaveBeenCalled();
  });

  it("an UNUSED channel deletes the row and emits channel.deleted", async () => {
    authOk();
    const db = makeDb();
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect((await res.json()).data.archived).toBe(false);
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]).toMatchObject({ tipo: "delete", table: "channel_sessions" });
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.deleted" }));
  });

  it("revokes on the transport BEFORE touching the database", async () => {
    authOk();
    const db = makeDb();
    wahaOk(db);
    const { DELETE } = await import("./route");
    await DELETE(reqDelete(), ctx());
    // Reversing the order would leave an active orphan session in the transport, receiving webhooks
    // from a channel the UI no longer shows.
    expect(db.eventos).toEqual(["waha:logout", "waha:delete", "delete:channel_sessions"]);
  });

  it("a channel WITH CONVERSATIONS is archived, NOT deleted, and emits channel.archived", async () => {
    authOk();
    const db = makeDb({
      rows: { conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }] },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect((await res.json()).data.archived).toBe(true);
    expect(db.escritas.map((e) => e.tipo)).toEqual(["update"]);
    expect(db.escritas[0]?.patch).toMatchObject({ status: "STOPPED" });
    expect(db.escritas[0]?.patch?.archived_at).toEqual(expect.any(String));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.archived" }));
  });

  it("a channel with an AI ROUTER is archived; the router remains active", async () => {
    authOk();
    const db = makeDb({
      rows: {
        ai_routers: [{ id: "r1", organization_id: ORG, channel_session_id: CHANNEL }],
      },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.archived).toBe(true);
    expect(body.data.impact.configuration.ai_routers).toBe(1);
    expect(db.escritas.map((e) => e.tipo)).toEqual(["update"]);
  });

  it("the operator's anti-ban setting (channel_knobs) also prevents hard deletion", async () => {
    authOk();
    const db = makeDb({
      rows: { channel_knobs: [{ organization_id: ORG, channel_session_id: CHANNEL }] },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(200);
    expect(db.escritas.map((e) => e.tipo)).toEqual(["update"]);
  });

  it("a dependency from ANOTHER organization is not counted — counts are tenant-scoped", async () => {
    authOk();
    const db = makeDb({
      rows: { ai_routers: [{ id: "r1", organization_id: OTHER_ORG, channel_session_id: CHANNEL }] },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    expect((await res.json()).data.archived).toBe(false);
    expect(db.escritas.map((e) => e.tipo)).toEqual(["delete"]);
  });

  it("an OFFICIAL channel revokes its credential and rotates the webhook without contacting the transport", async () => {
    authOk();
    const db = makeDb({
      sessions: [
        channel({
          provider: "meta_cloud",
          waha_session_name: null,
          meta_phone_number_id: "123456",
          webhook_path_token: "tokenantigo",
        }),
      ],
      rows: { conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }] },
    });
    const waha = wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect(waha.logoutSession).not.toHaveBeenCalled();
    const patch = db.escritas[0]?.patch as Row;
    expect(patch.meta_token_encrypted).toBeNull();
    expect(patch.webhook_path_token).toEqual(expect.any(String));
    expect(patch.webhook_path_token).not.toBe("tokenantigo");
  });

  it("an official channel does NOT require the transport to be online", async () => {
    authOk();
    makeDb({
      sessions: [
        channel({ provider: "meta_cloud", waha_session_name: null, meta_phone_number_id: "123456" }),
      ],
    });
    vi.mocked(getWahaClient).mockReturnValue(null);
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(200);
  });

  /** FAIL-CLOSED: returning 200 without revoking would promise a disconnection that did not happen. */
  it("a QR channel with the transport offline returns 503 with NO writes", async () => {
    authOk();
    const db = makeDb();
    vi.mocked(getWahaClient).mockReturnValue(null);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(503);
    expect(db.escritas).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("if the transport refuses revocation, returns 502, preserves the channel, and records FAILED", async () => {
    authOk();
    const db = makeDb();
    const waha = wahaOk(db);
    waha.logoutSession.mockRejectedValue(new Error("waha_logout_500"));
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(502);
    expect(waha.logoutSession).toHaveBeenCalledWith("org_2222_abc");
    expect(waha.deleteSession).not.toHaveBeenCalled();
    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]).toMatchObject({ tipo: "update", table: "channel_sessions",
      patch: { status: "FAILED", status_reason: "connection_repair_required" } });
    expect(db.escritas[0]?.patch).not.toHaveProperty("archived_at");
    expect(db.escritas[0]?.filtros).toContainEqual(["organization_id", ORG]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("an active lease for the same organization and channel blocks deletion without side effects", async () => {
    authOk();
    const db = makeDb({ rows: { channel_connection_requests: [
      { id: "expired", organization_id: ORG, channel_session_id: CHANNEL, state: "processing", lease_until: new Date(Date.now() - 60000).toISOString() },
      { id: "busy", organization_id: ORG, channel_session_id: CHANNEL, state: "processing", lease_until: new Date(Date.now() + 60000).toISOString() },
    ] } });
    const waha = wahaOk(db); const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    expect(res.status).toBe(409);expect((await res.json()).error.code).toBe("connection_in_progress");
    expect(db.escritas).toEqual([]);expect(waha.logoutSession).not.toHaveBeenCalled();expect(waha.deleteSession).not.toHaveBeenCalled();
  });

  it.each(["other_tenant", "other_channel", "failed", "expired"])("receipt %s does not block authorized deletion", async (scenario) => {
    authOk();
    const receipt = { id: "r1", organization_id: scenario === "other_tenant" ? OTHER_ORG : ORG,
      channel_session_id: scenario === "other_channel" ? USER : CHANNEL,
      state: scenario === "failed" ? "failed" : "processing",
      lease_until: new Date(Date.now() + (scenario === "expired" ? -60000 : 60000)).toISOString() };
    const db = makeDb({ rows: { channel_connection_requests: [receipt] } });
    const waha = wahaOk(db);const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(200);
    expect(waha.logoutSession).toHaveBeenCalledWith("org_2222_abc");expect(waha.deleteSession).toHaveBeenCalledWith("org_2222_abc");
  });

  it("an error checking the lease returns 503 without revoking or writing", async () => {
    authOk();const db = makeDb({ readError: (table) => table === "channel_connection_requests" ? { message: "DB unavailable" } : null });
    const waha = wahaOk(db);const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(503);
    expect(db.escritas).toEqual([]);expect(waha.logoutSession).not.toHaveBeenCalled();expect(waha.deleteSession).not.toHaveBeenCalled();
  });

  it("a channel from another organization returns 404 with no writes or revocation", async () => {
    authOk();
    const db = makeDb({ sessions: [channel({ organization_id: OTHER_ORG })] });
    const waha = wahaOk(db);
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(404);
    expect(db.escritas).toEqual([]);
    expect(waha.logoutSession).not.toHaveBeenCalled();
  });

  it("a database error while archiving returns 500 (never a misleading 200)", async () => {
    authOk();
    const db = makeDb({
      rows: { messages: [{ id: "m1", organization_id: ORG, channel_session_id: CHANNEL }] },
      writeError: () => ({ code: "42501", message: "permission denied" }),
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    expect((await DELETE(reqDelete(), ctx())).status).toBe(500);
  });

  describe("a SOCIAL channel deletes the Zernio subscription BEFORE modifying the row", () => {
    const social = (over: Row = {}) =>
      channel({ provider: "zernio_social", waha_session_name: null, ...over });

    it("deletes the subscription before writing and records it in the audit", async () => {
      authOk();
      const db = makeDb({ sessions: [social({ webhook_path_token: "tokenantigo" })] });
      vi.mocked(deleteSocialSubscription).mockImplementation(async () => {
        db.eventos.push("social:apagar-assinatura");
        return "apagada";
      });
      const waha = wahaOk(db);
      const { DELETE } = await import("./route");
      const res = await DELETE(reqDelete(), ctx());

      expect(res.status).toBe(200);
      expect(deleteSocialSubscription).toHaveBeenCalledWith(expect.anything(), ORG, CHANNEL);
      // Revoke BEFORE touching the database — if the order were reversed, reconciliation
      // by token URL would no longer find the subscription.
      expect(db.eventos[0]).toBe("social:apagar-assinatura");
      expect(waha.logoutSession).not.toHaveBeenCalled();
      expect(vi.mocked(decryptWebhookSecret)).not.toHaveBeenCalled();
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ social_webhook: "apagada" }),
        }),
      );
    });

    it("when the provider is offline, best-effort returns 200 and records the failure in the audit", async () => {
      authOk();
      const db = makeDb({ sessions: [social()] });
      vi.mocked(deleteSocialSubscription).mockRejectedValue(new Error("zernio_500"));
      wahaOk(db);
      const { DELETE } = await import("./route");
      const res = await DELETE(reqDelete(), ctx());

      expect(res.status).toBe(200);
      expect(db.escritas).not.toHaveLength(0);
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ social_webhook: "falhou" }),
        }),
      );
    });

    it("archiving rotates the URL token without touching the Meta credential", async () => {
      authOk();
      const db = makeDb({
        sessions: [social({ webhook_path_token: "tokenantigo" })],
        rows: { conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }] },
      });
      vi.mocked(deleteSocialSubscription).mockResolvedValue("apagada");
      wahaOk(db);
      const { DELETE } = await import("./route");
      const res = await DELETE(reqDelete(), ctx());

      expect((await res.json()).data.archived).toBe(true);
      const patch = db.escritas[0]?.patch as Row;
      expect(patch.webhook_path_token).toMatch(/^[a-f0-9]{32}$/);
      expect(patch.webhook_path_token).not.toBe("tokenantigo");
      expect(patch).not.toHaveProperty("meta_token_encrypted");
    });
  });
});

describe("GET /api/v1/channel-sessions/[id]", () => {
  it("an identity/transport error does not publish status or save health", async () => {
    authOk();const db = makeDb();const waha = wahaOk(db);
    waha.getVerifiedSession.mockRejectedValue(new Error("session_identity_mismatch"));
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx());
    expect(res.status).toBe(502);expect((await res.json()).error.code).toBe("connection_status_failed");
    expect(waha.getVerifiedSession).toHaveBeenCalledWith("org_2222_abc");expect(db.escritas).toEqual([]);
  });

  it("?impact=1 returns the preflight — the dialog knows the outcome BEFORE the click", async () => {
    authOk();
    const db = makeDb({
      rows: {
        conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }],
        ai_routers: [{ id: "r1", organization_id: ORG, channel_session_id: CHANNEL }],
        voice_calls: [
          { id: "v1", organization_id: ORG, channel_session_id: CHANNEL },
          { id: "v2", organization_id: ORG, channel_session_id: CHANNEL },
        ],
      },
    });
    wahaOk(db);
    const { GET } = await import("./route");
    const body = await (await GET(reqGet("?impact=1"), ctx())).json();

    expect(body.data.deletion_impact).toEqual({
      outcome: "archive",
      history: { conversations: 1, messages: 0, agent_versions: 0, voice_calls: 2 },
      configuration: { ai_routers: 1, channel_knobs: 0, before_send_traces: 0 },
    });
  });

  it("without ?impact=1, skips the counts — the route is polled while waiting for the QR", async () => {
    authOk();
    const db = makeDb();
    wahaOk(db);
    const { GET } = await import("./route");
    const body = await (await GET(reqGet(), ctx())).json();
    expect(body.data.deletion_impact).toBeUndefined();
  });

  it("a number already used by another active channel is saved without the phone and the conflict is NAMED", async () => {
    authOk();
    const db = makeDb({
      sessions: [channel({ phone_number: null })],
      writeError: (n) => (n === 1 ? { code: "23505", message: "duplicate key" } : null),
    });
    wahaOk(db);
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.phone_number_conflict).toBe(true);
    expect(body.data.phone_number).toBeNull();
    expect(db.escritas).toHaveLength(2);
    expect(db.escritas[1]?.patch).not.toHaveProperty("phone_number");
  });

  it("a database error that is NOT a number conflict returns 500 and is never swallowed", async () => {
    authOk();
    const db = makeDb({
      sessions: [channel({ phone_number: null })],
      writeError: () => ({ code: "42501", message: "permission denied" }),
    });
    wahaOk(db);
    const { GET } = await import("./route");
    expect((await GET(reqGet(), ctx())).status).toBe(500);
    // Only one attempt: 42501 is not a number conflict, so there is nothing to retry.
    expect(db.escritas).toHaveLength(1);
  });

  it("an OFFICIAL channel does not query the transport — it has no session there", async () => {
    authOk();
    const db = makeDb({
      sessions: [
        channel({ provider: "meta_cloud", waha_session_name: null, meta_phone_number_id: "123456" }),
      ],
    });
    const waha = wahaOk(db);
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx());

    expect(res.status).toBe(200);
    expect(waha.getVerifiedSession).not.toHaveBeenCalled();
    expect((await res.json()).data.waha_configured).toBe(false);
  });
});

  describe("#1023 — a removed connection closes its own notice", () => {
  const openNotice = (refId: string, id = "i1"): Row => ({
    id,
    organization_id: ORG,
    kind: "channel_number_alert",
    severity: "critical",
    title: "WhatsApp fora do ar (STOPPED)",
    ref_kind: "channel_session",
    ref_id: refId,
    status: "open",
  });

  it("⭐ an ARCHIVED channel with an open critical notice resolves the notice and clears the episode", async () => {
    authOk();
    const db = makeDb({
      rows: {
        conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }],
        agent_inbox_items: [openNotice(CHANNEL)],
        channel_session_health: [
          { organization_id: ORG, channel_session_id: CHANNEL, escalated_status: "FAILED" },
        ],
      },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect(db.linhas("agent_inbox_items")[0]?.status).toBe("resolved");
    expect(db.linhas("channel_session_health")[0]?.escalated_status).toBe(null);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.archived",
        metadata: expect.objectContaining({ avisos_fechados: "resolvido" }),
      }),
    );
  });

  it("⭐ a PERMANENTLY DELETED channel with an open notice leaves no notice for that connection", async () => {
    authOk();
    const db = makeDb({
      rows: {
        agent_inbox_items: [
          openNotice(CHANNEL, "i1"),
          openNotice("99999999-9999-4999-8999-999999999999", "i2"),
        ],
      },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());
    const body = await res.json();

    expect(res.status).toBe(200);
    // Actual hard delete: the row disappears; no one receives `archived_at`.
    expect(body.data.archived).toBe(false);
    expect(db.linhas("channel_sessions")).toEqual([]);
    // The close runs AFTER deletion — that is what distinguishes this branch from archiving.
    expect(db.eventos).toEqual([
      "waha:logout",
      "waha:delete",
      "delete:channel_sessions",
      "update:agent_inbox_items",
    ]);
    expect(
      db.linhas("agent_inbox_items").filter((l) => l.ref_id === CHANNEL && l.status === "open"),
    ).toEqual([]);
    // The notice for ANOTHER connection remains open: closing is by `ref_id`, never by organization.
    expect(db.linhas("agent_inbox_items").find((l) => l.id === "i2")?.status).toBe("open");
    // The audit says what happened, not merely that deletion succeeded.
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.deleted",
        metadata: expect.objectContaining({ avisos_fechados: "resolvido" }),
      }),
    );
  });

  it("⭐ an UNUSED channel (the common case) performs no extra writes", async () => {
    authOk();
    const db = makeDb();
    wahaOk(db);
    const { DELETE } = await import("./route");
    await DELETE(reqDelete(), ctx());

    // Only the channel row. With no open notice or episode, there is no update.
    expect(db.escritas.map((e) => `${e.tipo}:${e.table}`)).toEqual([
      "delete:channel_sessions",
    ]);
  });

  it("the notice for ANOTHER connection remains open — that connection may still be down", async () => {
    authOk();
    const db = makeDb({
      rows: {
        conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }],
        agent_inbox_items: [
          openNotice(CHANNEL, "i1"),
          openNotice("99999999-9999-4999-8999-999999999999", "i2"),
        ],
      },
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    await DELETE(reqDelete(), ctx());

    const other = db.linhas("agent_inbox_items").find((l) => l.id === "i2");
    expect(other?.status).toBe("open");
  });

  it("an error READING notices does not undo the deletion requested by the operator", async () => {
    authOk();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const db = makeDb({
      rows: {
        conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }],
        agent_inbox_items: [openNotice(CHANNEL)],
      },
      readError: (table) => (table === "agent_inbox_items" ? { message: "boom" } : null),
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    // The channel has already left the transport and the row has changed: best-effort cleanup
    // must not turn a successful deletion into an operator-facing error.
    expect(res.status).toBe(200);
    expect(db.linhas("channel_sessions")[0]?.archived_at).toEqual(expect.any(String));
    expect(db.linhas("agent_inbox_items")[0]?.status).toBe("open");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ avisos_fechados: "falhou" }),
      }),
    );
    expect(warn).toHaveBeenCalledWith(
      "Falha ao fechar os avisos de saúde da conexão removida",
      expect.objectContaining({ channel_session_id: CHANNEL, organization_id: ORG }),
    );
  });

  it("an error RESOLVING notices makes the audit say \"failed\", not \"resolved\"", async () => {
    authOk();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const db = makeDb({
      rows: {
        conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }],
        agent_inbox_items: [openNotice(CHANNEL)],
      },
      writeError: (_n, table) =>
        table === "agent_inbox_items" ? { code: "57014", message: "boom" } : null,
    });
    wahaOk(db);
    const { DELETE } = await import("./route");
    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect(db.linhas("channel_sessions")[0]?.archived_at).toEqual(expect.any(String));
    expect(db.linhas("agent_inbox_items")[0]?.status).toBe("open");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.archived",
        metadata: expect.objectContaining({ avisos_fechados: "falhou" }),
      }),
    );
    expect(warn).toHaveBeenCalledWith(
      "Falha ao fechar os avisos de saúde da conexão removida",
      expect.objectContaining({ erro: expect.stringContaining("57014") }),
    );
  });
});

  describe("#1334 — the official connection returns the number's webhook to Meta", () => {
  const OFFICIAL = (): Row =>
    channel({
      provider: "meta_cloud",
      waha_session_name: null,
      meta_phone_number_id: "1234567890",
      meta_token_encrypted: "cifra-da-credencial",
    });

  /** With history, the outcome is ARCHIVE; with none, the row is permanently removed. */
  const history = {
    conversations: [{ id: "c1", organization_id: ORG, channel_session_id: CHANNEL }],
  };

  interface GraphCall {
    url: string;
    corpo: Record<string, unknown>;
    autorizacao: string | undefined;
  }

  function graphDublado(
    record: DbRecord,
    response?: { status: number; body: unknown },
  ): GraphCall[] {
    const calls: GraphCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: { body?: string; headers?: unknown }) => {
        const target = String(url);
        calls.push({
          url: target,
          corpo: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
          autorizacao: (init?.headers as Record<string, string> | undefined)?.Authorization,
        });
        // Mark it in the SAME order record as the database mock: this makes precedence
        // an assertion, not decoration.
        if (target.includes("graph.facebook.com")) record.eventos.push("meta:override");
        return new Response(JSON.stringify(response?.body ?? { success: true }), {
          status: response?.status ?? 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    return calls;
  }

  beforeEach(() => {
    vi.mocked(decryptWebhookSecret).mockResolvedValue("token-da-linha");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(decryptWebhookSecret).mockReset();
  });

  it("⭐ ARCHIVED → Graph receives an empty override BEFORE the credential is deleted", async () => {
    authOk();
    const db = makeDb({ sessions: [OFFICIAL()], rows: history });
    wahaOk(db);
    const calls = graphDublado(db);
    const { DELETE } = await import("./route");

    const res = await DELETE(reqDelete(), ctx());
    const body = (await res.json()) as { data: { archived: boolean } };

    expect(res.status).toBe(200);
    expect(body.data.archived).toBe(true);
    // (a) The restore: the session number is returned to the app URL.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("/1234567890");
    expect(calls[0]?.corpo).toEqual({
      webhook_configuration: { override_callback_uri: "" },
    });
    // The row's intact, decrypted credential authorizes the call.
    expect(calls[0]?.autorizacao).toBe("Bearer token-da-linha");
    expect(decryptWebhookSecret).toHaveBeenCalledWith(expect.anything(), "cifra-da-credencial");

    // (b) The order: without the intact row there is no token, so the restore becomes a
    // call that never happens — the issue's bug.
    const graph = db.eventos.indexOf("meta:override");
    const patch = db.eventos.indexOf("update:channel_sessions");
    expect(graph).toBeGreaterThanOrEqual(0);
    expect(patch).toBeGreaterThanOrEqual(0);
    expect(graph).toBeLessThan(patch);
    expect(db.escritas.at(-1)?.patch?.meta_token_encrypted).toBeNull();

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.archived",
        metadata: expect.objectContaining({ webhook_override: "desfeito" }),
      }),
    );
  });

  it("⭐ PERMANENTLY DELETED → the override is undone before the row disappears", async () => {
    authOk();
    const db = makeDb({ sessions: [OFFICIAL()] });
    wahaOk(db);
    const calls = graphDublado(db);
    const { DELETE } = await import("./route");

    const res = await DELETE(reqDelete(), ctx());
    const body = (await res.json()) as { data: { archived: boolean } };

    expect(res.status).toBe(200);
    expect(body.data.archived).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.corpo).toEqual({
      webhook_configuration: { override_callback_uri: "" },
    });

    const graph = db.eventos.indexOf("meta:override");
    const deleted = db.eventos.indexOf("delete:channel_sessions");
    expect(graph).toBeGreaterThanOrEqual(0);
    expect(graph).toBeLessThan(deleted);

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.deleted",
        metadata: expect.objectContaining({ webhook_override: "desfeito" }),
      }),
    );
  });

  it("⭐ Meta refuses the undo → deletion continues and the failure is recorded", async () => {
    authOk();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const db = makeDb({ sessions: [OFFICIAL()], rows: history });
    wahaOk(db);
    graphDublado(db, { status: 400, body: { error: { message: "token inválido" } } });
    const { DELETE } = await import("./route");

    const res = await DELETE(reqDelete(), ctx());

    // Best-effort: a channel that does not return the webhook remains archived —
    // rejecting deletion would replace one problem with two.
    expect(res.status).toBe(200);
    expect(db.linhas("channel_sessions")[0]?.archived_at).toEqual(expect.any(String));
    expect(db.escritas.at(-1)?.patch?.meta_token_encrypted).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "A Meta recusou desfazer o override do webhook do número",
      expect.objectContaining({
        channel_session_id: CHANNEL,
        organization_id: ORG,
        phone_number_id: "1234567890",
        etapa: "configuracao_do_numero",
        motivo: "token inválido",
      }),
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.archived",
        metadata: expect.objectContaining({ webhook_override: "falhou" }),
      }),
    );
    warn.mockRestore();
  });

  it("an official channel without a credential does not call Graph and explains why", async () => {
    authOk();
    const db = makeDb({
      sessions: [channel({ provider: "meta_cloud", waha_session_name: null, meta_phone_number_id: "1234567890", meta_token_encrypted: null })],
      rows: history,
    });
    wahaOk(db);
    const calls = graphDublado(db);
    const { DELETE } = await import("./route");

    const res = await DELETE(reqDelete(), ctx());

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
    expect(decryptWebhookSecret).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ webhook_override: "sem_credencial" }),
      }),
    );
  });
});
