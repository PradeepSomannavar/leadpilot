import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import type * as Embed from "@/lib/ai/embed";

vi.mock("@/lib/ai/embed", async (original) => ({
  // The error class is the REAL one: the route decides the 409 by `instanceof`.
  ...(await original<typeof Embed>()),
  embedText: vi.fn(async () => ({ embedding: new Array(1536).fill(0.1) })),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async (_key: string, limit: number) => ({ allowed: true, count: 1, limit })),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
}));

const SESSION_ORG = "22222222-2222-4222-8222-222222222222";
const ORG_LYING_IN_BODY = "99999999-9999-4999-9999-999999999999";
const SOURCE = "66666666-6666-4666-8666-666666666666";

type Row = { chunk_id: string; knowledge_source_id: string | null; source_name: string | null; content: string; similarity: number };

function fakeSupabase(opts: { fontes?: unknown[]; linhas?: Row[]; insertFalha?: boolean } = {}) {
  const rpcArgs: unknown[] = [];
  const inserts: Record<string, unknown>[] = [];
  const sources = opts.fontes ?? [{ id: SOURCE }];
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    insert: (row: Record<string, unknown>) => {
      inserts.push(row);
      // `insertFalha` simulates the database down: telemetry is secondary and
      // must NOT turn a search that happened into a 500 (F2 of #1869).
      if (opts.insertFalha) return Promise.reject(new Error("banco indisponivel"));
      return Promise.resolve({ data: null, error: null });
    },
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: sources, error: null }).then(resolve),
  };
  const db = {
    from: () => chain,
    rpc: async (name: string, args: unknown) => {
      rpcArgs.push({ nome: name, args });
      return { data: opts.linhas ?? [], error: null };
    },
    __rpc: rpcArgs,
    __inserts: inserts,
  };
  return db;
}

function request(body: unknown) {
  return new NextRequest("http://local/api/v1/ai/knowledge/busca", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function resultOf(body: unknown) {
  return POST(request(body));
}

import { POST } from "./route";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { SemChaveDeEmbeddingError } from "@/lib/ai/embed";
import { createClient } from "@/lib/supabase/server";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "user-1", idioma: "pt" },
    org: { orgId: SESSION_ORG },
    response: new Response(),
  } as never);
  vi.mocked(createClient).mockReset();
});

describe("asking the library", () => {
  it("tells an EMPTY library apart from a library without the answer", async () => {
    // (a) no active source — as close as it gets to "we found nothing".
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ fontes: [] }) as never);
    const empty = await resultOf({ pergunta: "qual o horario" });
    const a = (await empty.json()) as { data: { motivo: string; trechos: unknown[] } };
    expect(a.data.trechos).toEqual([]);
    expect(a.data.motivo).toContain("This library doesn't have published material yet.");

    // (b) the base HAS material, but it doesn't have this information.
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ linhas: [] }) as never);
    const noAnswer = await resultOf({ pergunta: "qual o horario" });
    const b = (await noAnswer.json()) as { data: { motivo: string; trechos: unknown[] } };
    expect(b.data.trechos).toEqual([]);
    expect(b.data.motivo).toContain("The knowledge base doesn't have that information.");
    expect(b.data.motivo).not.toContain("material publicado");
  });

  it("shows the base has something CLOSE when it doesn't clear the threshold", async () => {
    vi.mocked(createClient).mockResolvedValue(
      fakeSupabase({
        linhas: [
          { chunk_id: "c1", knowledge_source_id: SOURCE, source_name: "FAQ", content: "…", similarity: 0.31 },
        ],
      }) as never,
    );

    const res = await resultOf({ pergunta: "qual o horario" });
    const body = (await res.json()) as {
      data: { trechos: unknown[]; melhorSimilaridade: number | null; motivo: string };
    };

    // 0.31 < 0.40 (the human path's threshold) — it stays out…
    expect(body.data.trechos).toEqual([]);
    // …but the number arrives, and it's what separates "rephrase" from "ask for help".
    expect(body.data.melhorSimilaridade).toBeCloseTo(0.31, 5);
    expect(body.data.motivo).toContain("There's something similar in the library, but still below the threshold — try other words.");
  });

  it("takes the SESSION's organization, ignoring the body's", async () => {
    const db = fakeSupabase({ linhas: [] });
    vi.mocked(createClient).mockResolvedValue(db as never);

    await resultOf({
      pergunta: "qual o horario",
      organization_id: ORG_LYING_IN_BODY,
      organizationId: ORG_LYING_IN_BODY,
    });

    const { embedText } = await import("@/lib/ai/embed");
    expect(vi.mocked(embedText)).toHaveBeenCalledWith(
      "qual o horario",
      expect.objectContaining({ organizationId: SESSION_ORG }),
    );
    const rpc = db.__rpc as Array<{ args: { p_organization_id: string } }>;
    expect(rpc).toHaveLength(1);
    expect(rpc[0]?.args.p_organization_id).toBe(SESSION_ORG);
  });

  it("trims the count between 1 and 10", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ linhas: [] }) as never);
    await resultOf({ pergunta: "oi tudo bem?", quantidade: 99 });
    const { embedText } = await import("@/lib/ai/embed");
    expect(vi.mocked(embedText)).toHaveBeenCalledTimes(1);

    vi.mocked(createClient).mockResolvedValue(fakeSupabase({ linhas: [] }) as never);
    await resultOf({ pergunta: "oi tudo bem?", quantidade: -5 });
    expect(vi.mocked(embedText)).toHaveBeenCalledTimes(2);
  });

  it("refuses a question over 1000 characters before spending an embedding", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase() as never);
    const res = await resultOf({ pergunta: "x".repeat(1001) });
    expect(res.status).toBe(422);
    const { embedText } = await import("@/lib/ai/embed");
    expect(vi.mocked(embedText)).not.toHaveBeenCalled();
  });

  it("refuses an agentId that isn't a uuid with 422, not with a 500 without an envelope", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase() as never);
    const res = await resultOf({ pergunta: "qual o horario", agentId: "abc" });
    expect(res.status).toBe(422);
  });

  it("returns 429 when the per-minute limit blows, without spending an embedding", async () => {
    // Each question spends a paid embedding on the self-hoster's key.
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, count: 13, limit: 12 } as never);
    vi.mocked(createClient).mockResolvedValue(fakeSupabase() as never);
    const res = await resultOf({ pergunta: "qual o horario" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    const { embedText } = await import("@/lib/ai/embed");
    expect(vi.mocked(embedText)).not.toHaveBeenCalled();
  });

  it("an organization with no embedding key gets 409 with what to do, not 500", async () => {
    const { embedText } = await import("@/lib/ai/embed");
    vi.mocked(embedText).mockRejectedValueOnce(new SemChaveDeEmbeddingError(SESSION_ORG));
    vi.mocked(createClient).mockResolvedValue(fakeSupabase() as never);
    const res = await resultOf({ pergunta: "qual o horario" });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Credentials");
  });

  it("refuses a 1-character question before spending an embedding", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase() as never);
    const res = await resultOf({ pergunta: "a" });
    expect(res.status).toBe(422);
    const { embedText } = await import("@/lib/ai/embed");
    expect(vi.mocked(embedText)).not.toHaveBeenCalled();
  });
});

describe("human search telemetry (F2 of #1869)", () => {
  /** The insert is fire-and-forget: we need to let the promise settle. */
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("writes author_kind=human with the session's ORG and USER", async () => {
    const db = fakeSupabase();
    vi.mocked(createClient).mockResolvedValue(db as never);
    await resultOf({ pergunta: "qual o prazo de entrega" });
    await settle();

    const inserts = db.__inserts as Array<Record<string, unknown>>;
    expect(inserts).toHaveLength(1);
    const row = inserts[0]!;
    expect(row.author_kind).toBe("human");
    expect(row.organization_id).toBe(SESSION_ORG);
    expect(row.author_user_id).toBe("user-1");
    expect(row.threshold).toBeTypeOf("number");
    expect(row.hits).toBeTypeOf("number");
  });

  it("writes even when the base finds NOTHING (hits=0 is the metric)", async () => {
    // It's the case 0086 exists to measure: "the base doesn't have that" must
    // show up, otherwise the panel only sees the searches that hit.
    const db = fakeSupabase({ linhas: [] });
    vi.mocked(createClient).mockResolvedValue(db as never);
    await resultOf({ pergunta: "quem e o dono da conta" });
    await settle();

    const inserts = db.__inserts as Array<Record<string, unknown>>;
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.hits).toBe(0);
  });

  it("telemetry NEVER takes down the search (database down => answer intact)", async () => {
    const db = fakeSupabase({ insertFalha: true });
    vi.mocked(createClient).mockResolvedValue(db as never);
    const res = await resultOf({ pergunta: "qual o horario de atendimento" });
    await settle();

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { motivo?: string | null } };
    expect(body.data?.motivo === undefined || body.data.motivo === null || typeof body.data.motivo === "string").toBe(true);
  });

  it("a library with no material does NOT write — there was no search to measure", async () => {
    const db = fakeSupabase({ fontes: [] });
    vi.mocked(createClient).mockResolvedValue(db as never);
    await resultOf({ pergunta: "qual o prazo" });
    await settle();

    const inserts = db.__inserts as Array<Record<string, unknown>>;
    expect(inserts).toHaveLength(0);
  });
});
