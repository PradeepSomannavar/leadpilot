import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const DATA_ALREADY_SAVES = "2026-01-10T12:00:00.000Z";

type Row = Record<string, unknown>;


const NOT_NULL = {
  code: "23502",
  message:
    'null value in column "number_activated_at" of relation "channel_knobs" violates not-null constraint',
};

interface RecordLocal {

  upserts: Row[];
  knobs: Row | null;
  sessao: Row;
}

function makeDb(knobsInitials: Row | null = null): RecordLocal {
  const record: RecordLocal = {
    upserts: [],
    knobs: knobsInitials,
    sessao: { id: CHANNEL, organization_id: ORG, archived_at: null, daily_message_limit: 250 },
  };

  class Q implements PromiseLike<unknown> {
    private filtros: Array<[string, unknown]> = [];

    constructor(
      private readonly table: string,
      private readonly op: "select" | "update" | "upsert",
      private readonly patch: Row | null = null,
    ) {}

    select(): this {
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
    maybeSingle(): this {
      return this;
    }

    private casa(row: Row): boolean {
      return this.filtros.every(([c, v]) => (row[c] ?? null) === v);
    }

    private executar(): { data: unknown; error: unknown } {
      if (this.op === "select") {
        const row = this.table === "channel_sessions" ? record.sessao : record.knobs;
        return { data: row && this.casa(row) ? row : null, error: null };
      }

      if (this.op === "update") {
        if (this.casa(record.sessao)) Object.assign(record.sessao, this.patch);
        return { data: null, error: null };
      }

      const load = this.patch ?? {};
      record.upserts.push(load);

      if ("number_activated_at" in load && load.number_activated_at === null) {
        return { data: null, error: NOT_NULL };
      }
      const previous = record.knobs;
      record.knobs = {
        ...(previous ?? { number_activated_at: "2026-09-01T00:00:00.000Z"   }),
        ...load,
      };
      return { data: null, error: null };
    }

    then<R_1 = unknown, R_2 = never>(
      onOk?: ((v: { data: unknown; error: unknown }) => R_1 | PromiseLike<R_1>) | null,
      onErr?: ((r: unknown) => R_2 | PromiseLike<R_2>) | null,
    ): PromiseLike<R_1 | R_2> {
      return Promise.resolve(this.executar()).then(onOk, onErr);
    }
  }

  const client = {
    from: (table: string) => ({
      select: () => new Q(table, "select"),
      update: (patch: Row) => new Q(table, "update", patch),
      upsert: (patch: Row) => new Q(table, "upsert", patch),
    }),
  };
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return record;
}

function authOk(): void {
  const user: AuthUser = {
    id: USER,
    email: "dono@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: "admin" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG, name: "Org", role: "admin" as const },
  } as never);
}


function bodyOfScreen(over: Row = {}): Row {
  return {
    channel_session_id: CHANNEL,
    window_start_hour: 7,
    window_end_hour: 22,
    throttle_ms: 1200,
    jitter_max_ms: 800,
    allow_sunday: null,
    timezone: null,
    number_activated_at: null,
    skip_warmup: false,
    ...over,
  };
}

const put = (body: Row) =>
  new NextRequest("http://localhost/api/v1/ai/pacing", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PUT /api/v1/ai/pacing — blank data does not prevent saving the window", () => {
  it("⭐ new installation (empty channel_knobs): saves the window with the date blank", async () => {
    authOk();
    const db = makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen()));

    expect(response.status).toBe(200);

    expect(db.upserts[0]).not.toHaveProperty("number_activated_at");

    expect(db.knobs).toMatchObject({ window_start_hour: 7, window_end_hour: 22 });
  });

  it("data already saved survives a save with the field blank", async () => {
    authOk();
    const db = makeDb({
      organization_id: ORG,
      channel_session_id: CHANNEL,
      window_start_hour: 9,
      window_end_hour: 18,
      number_activated_at: DATA_ALREADY_SAVES,
    });
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen()));

    expect(response.status).toBe(200);


    expect(db.knobs?.number_activated_at).toBe(DATA_ALREADY_SAVES);
  });

  it("The date entered continues to be recorded (the field has not become decorative)", async () => {
    authOk();
    const db = makeDb(null);
    const declarada = "2026-03-01T12:00:00.000Z";
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ number_activated_at: declarada })));

    expect(response.status).toBe(200);
    expect(db.upserts[0]?.number_activated_at).toBe(declarada);
    expect(db.knobs?.number_activated_at).toBe(declarada);
  });

  it("the audit does not claim to have recorded a date that it did not record", async () => {
    authOk();
    makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    await PUT(put(bodyOfScreen()));

    const metadata = vi.mocked(audit).mock.calls[0]?.[0]?.metadata as Row | undefined;
    expect(metadata).toBeDefined();
    expect(metadata).not.toHaveProperty("number_activated_at");
  });
});

describe("PUT /api/v1/ai/pacing — bank error says WHICH field refused", () => {
  it("⭐ the raw Postgres motif arrives in details, and the read message remains human", async () => {
    authOk();
    makeDb(null);
    vi.mocked(createAdminClient).mockReturnValue({
      from: (table: string) => ({
        select: () => {
          const q = {
            eq: () => q,
            is: () => q,
            maybeSingle: async () =>
              table === "channel_sessions"
                ? { data: { id: CHANNEL, organization_id: ORG, archived_at: null }, error: null }
                : { data: null, error: null },
          };
          return q;
        },
        upsert: async () => ({ data: null, error: NOT_NULL }),
      }),
    } as never);

    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ number_activated_at: null })));
    const body = await response.json();

    expect(response.status).toBe(500);


    expect(body.error.details).toBeDefined();
    expect(JSON.stringify(body.error.details)).toContain("number_activated_at");

    expect(body.error.message).toBe("Failed to save the knobs.");
  });
});

describe("PUT /api/v1/ai/pacing — response window (0495)", () => {
  it("0 and 24 is accepted: this is how you declare to respond at any time", async () => {
    authOk();
    const db = makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ resposta_start_hour: 0, resposta_end_hour: 24 })));

    expect(response.status).toBe(200);
    expect(db.knobs).toMatchObject({ resposta_start_hour: 0, resposta_end_hour: 24 });
  });

  it("inverted response window is refused with 422 and nothing is written", async () => {
    authOk();
    const db = makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ resposta_start_hour: 22, resposta_end_hour: 7 })));


    expect(response.status).toBe(422);
    expect(db.upserts).toHaveLength(0);
  });
});

describe("PUT /api/v1/ai/pacing — human delay (0499): minimum above maximum is 422, not 500", () => {
  it("minimum alone above the default ceiling (7500) is declined rather than ignored by the clamp", async () => {
    authOk();
    const db = makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ atraso_minimo_ms: 9000 })));

    expect(response.status).toBe(422);
    expect(db.upserts).toHaveLength(0);
  });

  it("inverted recorded minimum and maximum are refused before bank CHECK", async () => {
    authOk();
    const db = makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ atraso_minimo_ms: 5000, atraso_maximo_ms: 3000 })));
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error.message).toContain("5000");
    expect(db.upserts).toHaveLength(0);
  });

  it("coherent pair continues to be recorded (the guard did not become a block)", async () => {
    authOk();
    const db = makeDb(null);
    const { PUT } = await import("@/app/api/v1/ai/pacing/route");
    const response = await PUT(put(bodyOfScreen({ atraso_minimo_ms: 3000, atraso_maximo_ms: 3000 })));

    expect(response.status).toBe(200);
    expect(db.knobs).toMatchObject({ atraso_minimo_ms: 3000, atraso_maximo_ms: 3000 });
  });
});

describe("THE SCREEN and the text it promises", () => {
  it("the help text does not promise to rejuvenate a number whose date is already saved", () => {
    const sheet = readFileSync(
      join(process.cwd(), "components/connections/AntiBanSheet.tsx"),
      "utf8",
    );
    expect(
      /date already saved/i.test(sheet),
      "AntiBanSheet não explica que apagar o campo NÃO apaga a data já salva",
    ).toBe(true);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
