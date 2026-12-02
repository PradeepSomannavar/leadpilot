import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai/agents/first-publication", () => ({
  publishFirstVersion: vi.fn(async () => ({ published: true })),
}));
vi.mock("@/lib/ai/agents/legacy-notice", () => ({
  recordLegacyNotice: vi.fn(async () => undefined),
  legacyRecoveryCause: () => "pronto",
  legacyRecoveryMessage: () => "",
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, email: "u@example.com" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Org", role: "admin" })),
}));

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { publishFirstVersion } from "@/lib/ai/agents/first-publication";
import { mensagemDoEscopo, validarEscopoDaVersao } from "@/lib/ai/agents/escopo";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const USER = "11111111-1111-4111-8111-111111111111";
const AGENT = "33333333-3333-4333-8333-333333333333";
const AGENT_LEGACY = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VERSION = "44444444-4444-4444-8444-444444444444";
const CRED_MY = "55555555-5555-4555-8555-555555555555";
const CRED_ALHEIA = "66666666-6666-4666-8666-666666666666";
const CHANNEL_MY = "77777777-7777-4777-8777-777777777777";
const CHANNEL_ALHEIO = "88888888-8888-4888-8888-888888888888";
const NONEXISTENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, unknown>;


function databaseFalse(writes: Array<{ tabela: string; op: string; valor: Row }>) {
  const tables: Record<string, Row[]> = {
    ai_provider_credentials: [
      { id: CRED_MY, organization_id: ORG },
      { id: CRED_ALHEIA, organization_id: OTHER_ORG },
    ],
    channel_sessions: [
      { id: CHANNEL_MY, organization_id: ORG },
      { id: CHANNEL_ALHEIO, organization_id: OTHER_ORG },
    ],
    ai_agents: [
      {
        id: AGENT_LEGACY,
        organization_id: ORG,
        kind: "rag_bot",
        system_prompt: "x",
        published_version_id: null,
        archived_at: null,
      },
    ],
    ai_agent_versions: [
      { id: VERSION, organization_id: ORG, agent_id: AGENT, status: "draft", followup: {} },
    ],
  };
  return {
    from(table: string) {
      const filters: Array<(l: Row) => boolean> = [];
      let load: Row | null = null;
      const rows = () => (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((l) => l[c] === v), q),
        in: (c: string, vs: unknown[]) => (filters.push((l) => vs.includes(l[c])), q),
        limit: () => q,
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () =>
          load && table === "ai_agents"
            ? { data: { id: AGENT }, error: null }
            : { data: { ...(rows()[0] ?? {}), ...(load ?? {}) }, error: null },
        update: (v: Row) => ((load = v), writes.push({ tabela: table, op: "update", valor: v }), q),
        insert: (v: Row) => ((load = v), writes.push({ tabela: table, op: "insert", valor: v }), q),
        then: (r: (x: unknown) => unknown) => r({ data: load ? null : rows(), error: null }),
      };
      return q;
    },
  };
}

const writes: Array<{ tabela: string; op: string; valor: Row }> = [];

beforeEach(() => {
  writes.length = 0;
  vi.mocked(publishFirstVersion).mockClear();
  vi.mocked(createAdminClient).mockReturnValue(databaseFalse(writes) as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
});

describe("validateVersionScope — unique references", () => {
  const db = () => databaseFalse([]) as never;

  it("accepts credentials and channels from the organization itself, and null", async () => {
    expect(
      await validarEscopoDaVersao(db(), ORG, {
        credential_id: CRED_MY,
        channel_session_id: CHANNEL_MY,
      }),
    ).toEqual({ ok: true });
    expect(
      await validarEscopoDaVersao(db(), ORG, { credential_id: null, channel_session_id: null }),
    ).toEqual({ ok: true });
  });

  it("refusal of credentials from another organization with the same non-existent response", async () => {
    const alheia = await validarEscopoDaVersao(db(), ORG, { credential_id: CRED_ALHEIA });
    const nonexistent = await validarEscopoDaVersao(db(), ORG, { credential_id: NONEXISTENT });
    expect(alheia).toEqual({ ok: false, campo: "credential_id", ausentes: [CRED_ALHEIA] });
    expect(nonexistent.ok).toBe(false);
    if (alheia.ok || nonexistent.ok) return;
    expect(mensagemDoEscopo(alheia)).toBe(mensagemDoEscopo(nonexistent));
  });

  it("refuses channel from another organization", async () => {
    expect(await validarEscopoDaVersao(db(), ORG, { channel_session_id: CHANNEL_ALHEIO })).toEqual({
      ok: false,
      campo: "channel_session_id",
      ausentes: [CHANNEL_ALHEIO],
    });
  });
});

describe("PATCH /ai/agents/:id/versions/:vid", () => {
  async function patch(body: Row) {
    const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/versions/[vid]/route");
    return PATCH(
      new NextRequest("http://localhost/api/v1/ai/agents/x/versions/y", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: AGENT, vid: VERSION }) },
    );
  }

  it("records the organization's own credentials and channel", async () => {
    const r = await patch({ credential_id: CRED_MY, channel_session_id: CHANNEL_MY });
    expect(r.status).toBe(200);
    expect(writes).toEqual([
      {
        tabela: "ai_agent_versions",
        op: "update",
        valor: { credential_id: CRED_MY, channel_session_id: CHANNEL_MY },
      },
    ]);
  });

  it("refusing credentials from another organization without recording anything", async () => {
    const r = await patch({ credential_id: CRED_ALHEIA });
    expect(r.status).toBe(422);
    expect((await r.json()).error.code).toBe("validation_failed");
    expect(writes).toEqual([]);
  });

  it("refuse another organization's channel without recording anything", async () => {
    const r = await patch({ channel_session_id: CHANNEL_ALHEIO });
    expect(r.status).toBe(422);
    expect(writes).toEqual([]);
  });
});

describe("createMcpAgentAction (screen /ai/agents/new)", () => {
  const body = (channel: string) => ({
    name: "Recepção",
    version: {
      system_prompt: "Atenda bem.",
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      credential_id: null,
      channel_session_id: channel,
    },
  });

  it("refuse channel from another organization before creating the agent", async () => {
    const { createMcpAgentAction } = await import("@/app/app/ai/agents/[id]/_actions");
    const r = await createMcpAgentAction(body(CHANNEL_ALHEIO));
    expect(r).toEqual({
      ok: false,
      error: "validation_failed",
      message: mensagemDoEscopo({ ok: false, campo: "channel_session_id", ausentes: [] }),
    });
    expect(writes).toEqual([]);
  });

  it("creates with the organization's own channel", async () => {
    const { createMcpAgentAction } = await import("@/app/app/ai/agents/[id]/_actions");
    const r = await createMcpAgentAction(body(CHANNEL_MY));
    expect(r.ok).toBe(true);
    expect(writes.map((e) => `${e.tabela}:${e.op}`)).toEqual([
      "ai_agents:insert",
      "ai_agent_versions:insert",
    ]);
  });
});

describe("POST /ai/agents/:id/reconcile (legacy agent recovery)", () => {
  async function reconcile(credential: string) {
    const { POST } = await import("@/app/api/v1/ai/agents/[id]/reconcile/route");
    return POST(
      new NextRequest("http://localhost/api/v1/ai/agents/x/reconcile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel_id: CHANNEL_MY,
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          credential_id: credential,
        }),
      }),
      { params: Promise.resolve({ id: AGENT_LEGACY }) },
    );
  }

  it("refusing credentials from another organization without drafting version", async () => {
    const r = await reconcile(CRED_ALHEIA);
    expect(r.status).toBe(422);
    expect(publishFirstVersion).not.toHaveBeenCalled();
  });

  it("comes with credentials from the organization itself", async () => {
    const r = await reconcile(CRED_MY);
    expect(r.status).toBe(200);
    expect(publishFirstVersion).toHaveBeenCalledOnce();
  });
});
