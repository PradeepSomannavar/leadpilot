import { confirmedRuntime } from "@/tests/helpers/runtime-confirmation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  isMfaOutstanding: vi.fn(async () => false),
  isMfaOutstandingStrict: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
const pa = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } } }),
    },
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        maybeSingle: async () => ({ data: pa.row }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
const resend = vi.hoisted(() => ({ configurada: false }));
vi.mock("@/lib/email/resend", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isEmailConfigured: async () => resend.configurada,
}));

const OWNER = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "dono@x.com",
  is_platform_admin: true,
};
const MEMBER = { ...OWNER, id: "22222222-2222-4222-8222-222222222222", is_platform_admin: false };

let versionRow: Record<string, unknown>;
let runRow: Record<string, unknown> | null;
let inserted: Record<string, unknown> | null;
let runUpdatePatch: Record<string, unknown> | null;
let versionUpdatePatch: Record<string, unknown> | null;
let insertError: { code: string; message: string } | null;
/** Error the `system_version` read (`maybeSingle`) should return in this case. */
let versionSelectError: { message: string } | null;
/** Error the `system_update_runs` read (`maybeSingle`) should return in this case. */
let runSelectError: { message: string } | null;
let smtpRow: Record<string, unknown> | null;
/** Error the `platform_smtp_settings` read (`maybeSingle`) should return. */
let smtpSelectError: { message: string } | null;

beforeEach(() => {
  vi.clearAllMocks();
  pa.row = {
    user_id: "11111111-1111-4111-8111-111111111111",
    scope: "full",
    mfa_required: false,
    revoked_at: null,
  };
  inserted = null;
  runRow = null;
  runUpdatePatch = null;
  versionUpdatePatch = null;
  insertError = null;
  versionSelectError = null;
  runSelectError = null;
  smtpRow = null;
  resend.configurada = false;
  smtpSelectError = null;
  versionRow = {
    id: 1,
    current_version: "1.0.0",
    latest_version: "1.1.0",
    off_release: false,
    changelog_raw:
      "## [1.1.0] — 2026-08-02\n\n**⚠️ Requer atenção**\n\nreconecte o número.\n\n### Adicionado\n\n- botão.\n\n## [1.0.0] — 2026-08-01\n\n- primeira versão.\n",
    agent_last_seen_at: new Date().toISOString(),
    compare_failed: false,
    update_requested_at: null,
  };

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      const maybeSingle = async () => ({
        data:
          table === "system_version"
            ? versionRow
            : table === "platform_smtp_settings"
              ? smtpRow
              : runRow,
        error:
          table === "system_version"
            ? versionSelectError
            : table === "platform_smtp_settings"
              ? smtpSelectError
              : runSelectError,
      });
      return {
        select: () => ({
          eq: () => ({
            maybeSingle,
            order: () => ({ limit: () => ({ maybeSingle }) }),
          }),
          order: () => ({ limit: () => ({ maybeSingle }) }),
        }),
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            single: async () => {
              if (insertError) return { data: null, error: insertError };
              inserted = row;
              return { data: { id: "44444444-4444-4444-8444-444444444444", ...row }, error: null };
            },
          }),
        }),
        update: (patch: Record<string, unknown>) => {
          const chain: { eq: () => typeof chain; then: Promise<{ error: null }>["then"] } = {
            eq: () => chain,
            then: (onFulfilled, onRejected) => {
              if (table === "system_update_runs") runUpdatePatch = patch;
              if (table === "system_version") versionUpdatePatch = patch;
              return Promise.resolve({ error: null }).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
      };
    },
  } as never);
});

// `SINGLE_SERVER` goes in and out per case (SMTP state depends on it): without this
// cleanup, the first case that turns it on would contaminate all the following ones.
afterEach(() => {
  vi.unstubAllEnvs();
});

function get() {
  return new NextRequest("http://localhost/api/v1/system/version");
}
function post() {
  return new NextRequest("http://localhost/api/v1/system/update", { method: "POST" });
}

describe("GET /api/v1/system/version", () => {
  it("requires a session", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(null as never);
    const { GET } = await import("../version/route");
    const res = await GET(get());
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("unauthenticated");
  });

  it("returns 500 when reading system_version fails", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    versionSelectError = { message: "conexão caiu" };
    const { GET } = await import("../version/route");
    expect((await GET(get())).status).toBe(500);
  });

  it("returns 500 when reading the latest run fails", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    runSelectError = { message: "conexão caiu" };
    const { GET } = await import("../version/route");
    expect((await GET(get())).status).toBe(500);
  });

  it("returns only the version to users who do not own the server", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(MEMBER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.0.0");
    expect(body.data.is_owner).toBe(false);
    expect(body.data.update_available).toBeUndefined();
    expect(body.data.notes).toBeUndefined();
  });

  it("returns the full state and CHANGELOG range to the owner", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.update_available).toBe(true);
    expect(body.data.notes.sections.map((s: { version: string }) => s.version)).toEqual(["1.1.0"]);
    expect(body.data.notes.sections[0].body).toContain("botão");
    expect(body.data.notes.requires_attention).toEqual([
      { version: "1.1.0", texto: expect.stringContaining("reconecte o número") },
    ]);
    expect(body.data.notes.complete).toBe(true);
  });

  it("returns ALL sections between the installed and target versions, naming the intermediate notice", async () => {
    // The defect this range fixes: anyone skipping versions saw only the target
    // section, and the middle version's manual-action warning disappeared (commit ac9472c5).
    versionRow.current_version = "1.0.0";
    versionRow.latest_version = "1.2.0";
    versionRow.changelog_raw = [
      "## [1.2.0] — 2026-08-03",
      "",
      "### Adicionado",
      "",
      "- coisa nova.",
      "",
      "## [1.1.0] — 2026-08-02",
      "",
      "**⚠️ Requer atenção**",
      "",
      "reconecte o número.",
      "",
      "## [1.0.0] — 2026-08-01",
      "",
      "- primeira versão.",
      "",
    ].join("\n");
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.notes.sections.map((s: { version: string }) => s.version)).toEqual([
      "1.2.0",
      "1.1.0",
    ]);
    expect(body.data.notes.requires_attention.map((a: { version: string }) => a.version)).toEqual([
      "1.1.0",
    ]);
    expect(body.data.notes.complete).toBe(true);
  });

  it("declares an INCOMPLETE range when the text does not reach the running version", async () => {
    versionRow.changelog_raw = "## [1.1.0] — 2026-08-02\n\n### Adicionado\n\n- botão.\n";
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.notes.complete).toBe(false);
  });

  it("after rollback the range starts at the RESTORED running version, not the failed one", async () => {
    versionRow.current_version = "1.1.0";
    versionRow.latest_version = "1.1.0";
    runRow = {
      id: "run-1",
      status: "failed_rolled_back",
      from_version: "1.0.0",
      to_version: "1.1.0",
      last_step: null,
      log_tail: "",
      dispatched_at: new Date().toISOString(),
    } as never;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.0.0");
    expect(body.data.notes.sections.map((s: { version: string }) => s.version)).toEqual(["1.1.0"]);
  });

  it("returns compare_failed so the UI can say 'unknown' instead of 'up to date'", async () => {
    versionRow.latest_version = "";
    versionRow.compare_failed = true;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.compare_failed).toBe(true);
    // And it must not become "there is an update": we do not know that there is one.
    expect(body.data.update_available).toBe(false);
  });

  it("returns has_known_release=false to distinguish 'no release yet' from 'ahead of published'", async () => {
    versionRow.latest_version = "";
    versionRow.off_release = true;
    versionRow.has_known_release = false;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.has_known_release).toBe(false);
  });

  it("has_known_release defaults to true when no heartbeat has touched the column", async () => {
    delete versionRow.has_known_release;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.has_known_release).toBe(true);
  });

  it("marks the agent offline when the heartbeat is stale", async () => {
    versionRow.agent_last_seen_at = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.agent_online).toBe(false);
  });

  it("⭐ stale snapshot: 4h of silence marks it stale even while the agent is still 'online'", async () => {
    versionRow.agent_last_seen_at = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    // The exact state of the window: no new version ANNOUNCED, no declared comparison
    // failure — the host simply stopped reporting.
    versionRow.latest_version = null;
    versionRow.compare_failed = false;
    versionRow.has_known_release = true;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();

    expect(body.data.agent_online).toBe(true);
    expect(body.data.agent_stale).toBe(true);
    // The last-report time goes with it: the UI says SINCE WHEN it does not know.
    expect(body.data.agent_last_seen_at).toBe(versionRow.agent_last_seen_at);
    expect(body.data.update_available).toBe(false);
  });

  it("⭐ CONTROL — a fresh snapshot (5-minute heartbeat) is not marked stale", async () => {
    versionRow.agent_last_seen_at = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    versionRow.latest_version = null;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();

    expect(body.data.agent_stale).toBe(false);
  });

  it.each([
    { idade: 30 * 60_000 - 1, velho: false, online: true },
    { idade: 30 * 60_000, velho: false, online: true },
    { idade: 30 * 60_000 + 1, velho: true, online: true },
    { idade: 24 * 60 * 60_000 - 1, velho: true, online: true },
    { idade: 24 * 60 * 60_000, velho: true, online: false },
  ])(
    "age $idade ms: stale snapshot=$velho and agent online=$online",
    async ({ idade: age, velho: stale, online }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const now = new Date("2026-10-26T19:00:00.000Z");
        vi.setSystemTime(now);
        versionRow.agent_last_seen_at = new Date(now.getTime() - age).toISOString();
        vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
        const { GET } = await import("../version/route");
        const body = await (await GET(get())).json();

        expect(body.data.agent_stale).toBe(stale);
        expect(body.data.agent_online).toBe(online);
        expect(body.data.agent_last_seen_at).toBe(versionRow.agent_last_seen_at);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("returns run versions and the attempt log (failure diagnostics)", async () => {
    versionRow.current_version = "1.1.0";
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "failed_rolled_back",
      last_step: "database",
      dispatched_at: new Date().toISOString(),
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "✖ o app não respondeu ok",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.from_version).toBe("1.0.0");
    expect(body.data.run.to_version).toBe("1.1.0");
    expect(body.data.run.log_tail).toContain("não respondeu ok");
    // The displayed version is the APP that is live (the one it rolled back to), not the
    // host checkout — which points to the one that just broke.
    expect(body.data.current_version).toBe("1.0.0");
    expect(body.data.update_available).toBe(true);
    expect(body.data.run.superseded).toBe(false);
  });

  it("⭐ returns the run's database round — contention, retries and pass", async () => {
    versionRow.current_version = "1.0.0";
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "success",
      last_step: "app",
      dispatched_at: new Date().toISOString(),
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "deadlock detected … 2ª passada fechou",
      database_lock_contention: true,
      database_retries: 1,
      database_pass: 2,
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();

    expect(body.data.run.status).toBe("success");
    expect(body.data.run.rodada_do_banco).toEqual({
      disputa: true,
      retentativas: 1,
      passada: 2,
    });
  });

  it("a null column means 'not measured': the route returns null, not zero", async () => {
    versionRow.current_version = "1.0.0";
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "success",
      last_step: "code",
      dispatched_at: new Date().toISOString(),
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
      database_lock_contention: null,
      database_retries: null,
      database_pass: null,
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();

    expect(body.data.run.rodada_do_banco).toBeNull();
  });

  it("after rollback non-owners also see the running version", async () => {
    versionRow.current_version = "1.1.0";
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "failed_rolled_back",
      last_step: "database",
      dispatched_at: new Date().toISOString(),
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(MEMBER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.0.0");
  });

  it("a rollback SUPERSEDED by a later deployment no longer determines the version", async () => {
    versionRow.current_version = "1.2.0";
    versionRow.updated_at = "2026-09-05T15:35:02.000Z";
    runRow = {
      id: "66666666-6666-4666-8666-666666666666",
      status: "failed_rolled_back",
      last_step: "database",
      dispatched_at: "2026-08-28T01:47:53.000Z",
      finished_at: "2026-08-28T01:51:52.000Z",
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.2.0");
    // The run stays in the response: it is the diagnosis of that failure. What it
    // stops doing is NAMING the live version — and pinning the UI to its warning.
    expect(body.data.run.from_version).toBe("1.0.0");
    expect(body.data.run.superseded).toBe(true);
  });

  it("a superseded failure does not lock the UI: the new version appears and the button returns", async () => {
    versionRow.current_version = "1.23.0";
    versionRow.latest_version = "1.27.2";
    versionRow.updated_at = "2026-09-15T20:00:00.000Z";
    runRow = {
      id: "88888888-8888-4888-8888-888888888888",
      status: "failed_rolled_back",
      last_step: "code",
      dispatched_at: "2026-09-13T15:40:00.000Z",
      finished_at: "2026-09-13T15:43:00.000Z",
      from_version: "1c9a46a1",
      to_version: "1.20.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.23.0");
    expect(body.data.update_available).toBe(true);
    expect(body.data.run.superseded).toBe(true);
  });

  it("`failed` superseded by a later deployment also unlocks the UI", async () => {
    versionRow.current_version = "1.2.0";
    versionRow.updated_at = "2026-09-05T15:35:02.000Z";
    runRow = {
      id: "99999999-9999-4999-8999-999999999999",
      status: "failed",
      last_step: "app",
      dispatched_at: "2026-08-28T01:47:53.000Z",
      finished_at: "2026-08-28T01:51:52.000Z",
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.superseded).toBe(true);
  });

  it("`failed` still applies while the host remains on the failed version", async () => {
    versionRow.current_version = "1.1.0";
    versionRow.updated_at = "2026-09-05T15:35:02.000Z";
    runRow = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "failed",
      last_step: "app",
      dispatched_at: "2026-08-28T01:47:53.000Z",
      finished_at: "2026-08-28T01:51:52.000Z",
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.superseded).toBe(false);
  });

  it("reinstalling the SAME failed version: later confirmation from all services unlocks the UI", async () => {
    vi.stubEnv("APP_VERSION", "1.33.0");
    versionRow.runtime_confirmation = confirmedRuntime("1.33.0");
    versionRow.agent_last_seen_at = new Date().toISOString();
    // `v1.33.0` as the host's `git describe` writes it — equal to the run's
    // `to_version`, which is what makes the time-based proof tie.
    versionRow.current_version = "v1.33.0";
    versionRow.latest_version = "1.35.0";
    versionRow.updated_at = "2026-09-18T22:20:02.000Z";
    runRow = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      status: "failed_rolled_back",
      last_step: "app",
      dispatched_at: "2026-09-18T03:13:07.000Z",
      finished_at: "2026-09-18T03:23:24.000Z",
      from_version: "v1.32.1",
      to_version: "v1.33.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.superseded).toBe(true);
    // And the live version stops being the rollback's `from_version`.
    expect(body.data.current_version).toBe("1.33.0");
    expect(body.data.update_available).toBe(true);
    vi.unstubAllEnvs();
  });

  it("agent rollback: `APP_IMAGE` still names the failed version and the notice REMAINS", async () => {
    vi.stubEnv("APP_IMAGE", "ghcr.io/org/app:1.33.0");
    vi.stubEnv("APP_VERSION", "1.32.1");
    versionRow.current_version = "v1.33.0";
    versionRow.updated_at = "2026-09-18T22:20:02.000Z";
    runRow = {
      id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      status: "failed_rolled_back",
      last_step: "app",
      dispatched_at: "2026-09-18T03:13:07.000Z",
      finished_at: "2026-09-18T03:23:24.000Z",
      from_version: "v1.32.1",
      to_version: "v1.33.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.superseded).toBe(false);
    expect(body.data.current_version).toBe("v1.32.1");
    vi.unstubAllEnvs();
  });

  it("real rollback: the app runs the previous version and the notice remains", async () => {
    vi.stubEnv("APP_VERSION", "1.32.1");
    versionRow.current_version = "v1.33.0";
    versionRow.updated_at = "2026-09-18T22:20:02.000Z";
    runRow = {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      status: "failed_rolled_back",
      last_step: "app",
      dispatched_at: "2026-09-18T03:13:07.000Z",
      finished_at: "2026-09-18T03:23:24.000Z",
      from_version: "v1.32.1",
      to_version: "v1.33.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.superseded).toBe(false);
    expect(body.data.current_version).toBe("v1.32.1");
    vi.unstubAllEnvs();
  });

  it("automatic rollback (#2757): no author and closed at its creation time", async () => {
    const now = "2026-10-16T17:10:00.000Z";
    runRow = {
      id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      status: "failed_rolled_back",
      last_step: null,
      dispatched_at: now,
      finished_at: now,
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "o site não respondeu",
      requested_by: null,
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.volta_automatica).toBe(true);
    expect(body.data.run.finished_at).toBe(now);
  });

  it("CONTROL — a run requested by a former member (requested_by nulled by the FK) does not become 'automatic rollback'", async () => {
    runRow = {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      status: "failed_rolled_back",
      last_step: "app",
      dispatched_at: "2026-10-16T17:00:00.000Z",
      finished_at: "2026-10-16T17:08:00.000Z",
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
      requested_by: null,
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.volta_automatica).toBe(false);
  });

  it("finished SUCCESSFULLY before the next heartbeat: the UI reports completion without claiming the new version", async () => {
    const now = Date.now();
    versionRow.current_version = "1.0.0";
    versionRow.latest_version = "1.1.0";
    versionRow.updated_at = new Date(now - 6 * 60 * 1000).toISOString();
    runRow = {
      id: "77777777-7777-4777-8777-777777777777",
      status: "success",
      last_step: "database",
      dispatched_at: new Date(now - 7 * 60 * 1000).toISOString(),
      finished_at: new Date(now - 5 * 60 * 1000).toISOString(),
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(
      body.data.current_version,
      "versão que o host não confirmou não vira versão instalada",
    ).toBe("1.0.0");
    expect(
      body.data.run.to_version,
      "o alvo continua viajando no run — é assim que a tela nomeia o pedido",
    ).toBe("1.1.0");
    expect(
      body.data.update_available,
      "a tela voltaria oferecendo a versão que acabou de ser instalada",
    ).toBe(false);
    expect(body.data.just_updated).toBe(true);
  });

  it("after the window expires, a silent host is represented by the running version again", async () => {
    const now = Date.now();
    versionRow.current_version = "1.0.0";
    versionRow.latest_version = "1.1.0";
    versionRow.updated_at = new Date(now - 40 * 60 * 1000).toISOString();
    runRow = {
      id: "77777777-7777-4777-8777-777777777777",
      status: "success",
      last_step: "database",
      dispatched_at: new Date(now - 20 * 60 * 1000).toISOString(),
      finished_at: new Date(now - 16 * 60 * 1000).toISOString(),
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.just_updated).toBe(false);
    expect(body.data.current_version).toBe("1.0.0");
    expect(body.data.update_available).toBe(true);
  });

  it("the host confirmed: the window closes automatically without manual cleanup", async () => {
    versionRow.current_version = "1.1.0";
    versionRow.latest_version = "1.1.0";
    versionRow.updated_at = "2026-09-11T14:05:00.000Z";
    runRow = {
      id: "77777777-7777-4777-8777-777777777777",
      status: "success",
      last_step: "database",
      dispatched_at: "2026-09-11T13:58:00.000Z",
      finished_at: "2026-09-11T14:00:00.000Z",
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.1.0");
    expect(body.data.just_updated).toBe(false);
  });

  it("a pending request includes `dispatched_at` — the UI's clock", async () => {
    runRow = {
      id: "88888888-8888-4888-8888-888888888888",
      status: "dispatched",
      last_step: null,
      dispatched_at: "2026-09-11T13:58:00.000Z",
      finished_at: null,
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.dispatched_at).toBe("2026-09-11T13:58:00.000Z");
    expect(body.data.run.last_step).toBeNull();
    expect(body.data.just_updated).toBe(false);
  });

  it("without `finished_at` the old run still applies — absence of proof is not proof of deployment", async () => {
    versionRow.current_version = "1.1.0";
    versionRow.updated_at = "2026-09-05T15:35:02.000Z";
    runRow = {
      id: "77777777-7777-4777-8777-777777777777",
      status: "failed_rolled_back",
      last_step: "database",
      dispatched_at: "2026-08-28T01:47:53.000Z",
      finished_at: null,
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.current_version).toBe("1.0.0");
    expect(body.data.run.superseded).toBe(false);
  });

  it("derives unknown for a long-stalled run", async () => {
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "dispatched",
      last_step: "database",
      dispatched_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("../version/route");
    const body = await (await GET(get())).json();
    expect(body.data.run.status).toBe("unknown");
  });
});

describe("POST /api/v1/system/update", () => {
  it("requires a session", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(null as never);
    const { POST } = await import("../update/route");
    const res = await POST(post());
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("unauthenticated");
  });

  it("denies users who do not own the server", async () => {
    pa.row = null;
    vi.mocked(loadAuthUser).mockResolvedValue(MEMBER as never);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(403);
    expect(inserted).toBeNull();
  });

  it("denies a read-only platform admin (support_readonly) with forbidden_scope", async () => {
    pa.row = { ...pa.row, scope: "support_readonly" };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { POST } = await import("../update/route");
    const res = await POST(post());
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden_scope");
    expect(inserted).toBeNull();
  });

  it("returns 500 rather than 409 when reading system_version fails", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    versionSelectError = { message: "conexão caiu" };
    const { POST } = await import("../update/route");
    const res = await POST(post());
    expect(res.status).toBe(500);
    expect(inserted).toBeNull();
  });

  it("creates the run as the ONLY command — no secondary state in system_version", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(200);
    expect(inserted).toMatchObject({
      from_version: "1.0.0",
      to_version: "1.1.0",
      status: "dispatched",
      requested_by: OWNER.id,
    });
    expect(versionUpdatePatch).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "system.update_requested" }),
    );
  });

  it("rejects a second request while a run is in progress", async () => {
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(409);
    // Recent run: not stale — no expiry UPDATE should run.
    expect(runUpdatePatch).toBeNull();
  });

  it("expires an abandoned 'dispatched' run (agent dead for over 15min) and accepts the new request", async () => {
    runRow = {
      id: "55555555-5555-4555-8555-555555555555",
      status: "dispatched",
      dispatched_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), // 1h ago > 15min (RUN_STALE_AFTER_MS)
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { POST } = await import("../update/route");
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(runUpdatePatch).toMatchObject({ status: "failed" });
    expect(inserted).toMatchObject({
      from_version: "1.0.0",
      to_version: "1.1.0",
      status: "dispatched",
    });
  });

  it("rejects an update when already on the latest version", async () => {
    versionRow.latest_version = "1.0.0";
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(409);
  });

  it("converts a unique-index violation (two-click race) to 409, not 500", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    insertError = {
      code: "23505",
      message:
        'duplicate key value violates unique constraint "uniq_system_update_runs_dispatched"',
    };
    const { POST } = await import("../update/route");
    const res = await POST(post());
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toBe("An update is already in progress.");
  });
});

describe("GET /api/v1/system/version — installation SMTP status", () => {
  const SMTP_ROW = {
    smtp_host: "smtp.revenda.com.br",
    smtp_port: 587,
    smtp_security: "starttls",
    smtp_username: "nao-responda@revenda.com.br",
    smtp_password_encrypted: null,
    from_email: "nao-responda@revenda.com.br",
    from_name: "Revenda",
  };

  async function responseBody() {
    const { GET } = await import("../version/route");
    return (await GET(get())).json();
  }

  it("⭐ single server without SMTP: the owner receives smtp_configured: false", async () => {
    vi.stubEnv("SINGLE_SERVER", "1");
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);

    const body = await responseBody();

    expect(body.data.smtp_configured).toBe(false);
  });

  it("⭐ CONTROL — SMTP saved in the UI: smtp_configured: true and the dashboard stays silent", async () => {
    vi.stubEnv("SINGLE_SERVER", "1");
    smtpRow = SMTP_ROW;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);

    const body = await responseBody();

    expect(body.data.smtp_configured).toBe(true);
  });

  it("⭐ single server without SMTP but with Resend: smtp_configured: true — the kit connects it to login (#3039)", async () => {
    vi.stubEnv("SINGLE_SERVER", "1");
    resend.configurada = true;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);

    const body = await responseBody();

    expect(body.data.smtp_configured).toBe(true);
  });

  it("a database that did NOT respond does not imply 'no SMTP' — a hiccup is not missing configuration", async () => {
    // Whoever reads the warning will configure something that may already be there: "I do not
    // know" must not leave the route disguised as "it is not set".
    vi.stubEnv("SINGLE_SERVER", "1");
    smtpSelectError = { message: "relation does not exist" };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);

    const body = await responseBody();

    expect(body.data.smtp_configured).toBe(true);
  });

  it("outside a single server login has its own email: there is nothing to warn about", async () => {
    vi.stubEnv("SINGLE_SERVER", "");
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);

    const body = await responseBody();

    expect(body.data.smtp_configured).toBe(true);
  });

  it("non-owners do not receive the field — only the owner configures it, and an unactionable warning creates anxiety", async () => {
    vi.stubEnv("SINGLE_SERVER", "1");
    vi.mocked(loadAuthUser).mockResolvedValue(MEMBER as never);

    const body = await responseBody();

    expect(body.data.smtp_configured).toBeUndefined();
  });
});

describe("runtime identity through native routes", () => {
  it("reports a customized verified base instead of an old checkout and keeps updates separate", async () => {
    versionRow.current_version = "deadbeef";
    versionRow.off_release = true;
    versionRow.latest_version = "v1.89.0";
    versionRow.runtime_confirmation = confirmedRuntime("1.89.0", new Date().toISOString(), true);
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("./route");
    let data = (await (await GET(get())).json()).data;
    expect(data.current_version).toBe("1.89.0");
    expect(data.identity).toMatchObject({ status: "confirmed", customized: true });
    expect(data.update_available).toBe(false);
    versionRow.latest_version = "v1.90.0";
    data = (await (await GET(get())).json()).data;
    expect(data.update_available).toBe(true);
    expect(data.manual_reconciliation_required).toBe(true);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(409);
    expect(inserted).toBeNull();
  });

  it("allows a later official release from a verified official runtime", async () => {
    versionRow.current_version = "old-checkout";
    versionRow.latest_version = "v1.90.0";
    versionRow.runtime_confirmation = confirmedRuntime("1.89.0");
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("./route");
    const data = (await (await GET(get())).json()).data;
    expect(data.identity.customized).toBe(false);
    expect(data.update_available).toBe(true);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(200);
    expect(inserted).toMatchObject({ from_version: "1.89.0", to_version: "v1.90.0" });
  });

  it("does not clear a failure or offer deployment from a divergent snapshot", async () => {
    vi.stubEnv("APP_VERSION", "1.89.0");
    const snapshot = confirmedRuntime("1.89.0");
    snapshot.services[1]!.revision = "c".repeat(40);
    versionRow.runtime_confirmation = snapshot;
    versionRow.current_version = "1.89.0";
    runRow = {
      status: "failed_rolled_back",
      from_version: "1.88.0",
      to_version: "1.89.0",
      finished_at: "2026-10-20T11:00:00.000Z",
    };
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("./route");
    const data = (await (await GET(get())).json()).data;
    expect(data.identity.status).toBe("divergent");
    expect(data.current_version).toBe("");
    expect(data.run.superseded).toBe(false);
    expect(data.update_available).toBe(false);
    const { POST } = await import("../update/route");
    expect((await POST(post())).status).toBe(409);
    expect(inserted).toBeNull();
  });
});

describe("force capability presented to the owner", () => {
  it("exposes the announcement only with a recent official observation", async () => {
    const snapshot = { ...confirmedRuntime("1.89.0"), supports_forced_update: true };
    versionRow.runtime_confirmation = snapshot;
    versionRow.agent_last_seen_at = snapshot.collected_at;
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("./route");
    expect((await (await GET(get())).json()).data.force_update_supported).toBe(true);
    snapshot.services[1]!.healthy = false;
    expect((await (await GET(get())).json()).data.force_update_supported).toBe(false);
  });
  it("an old confirmation without a capability announcement does not let the UI promise force", async () => {
    versionRow.runtime_confirmation = confirmedRuntime("1.89.0");
    vi.mocked(loadAuthUser).mockResolvedValue(OWNER as never);
    const { GET } = await import("./route");
    expect((await (await GET(get())).json()).data.force_update_supported).toBe(false);
  });
});
