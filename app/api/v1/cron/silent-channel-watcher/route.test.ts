import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

interface Capturado {
  avisos: Array<Record<string, unknown>>;
  resolucoes: Array<{ patch: Record<string, unknown>; filtros: Array<[string, unknown]> }>;
}

function admin(
  channels: Array<Record<string, unknown>>,
  abertos: Array<{ id: string; ref_id: string | null }>,
  cap: Capturado,
) {
  return {
    from(table: string) {
      if (table === "channel_sessions") {
        const c: Record<string, unknown> = {
          select: () => c,
          is: () => c,
          limit: async () => ({ data: channels, error: null }),
        };
        return c;
      }
      // agent_inbox_items
      return {
        select: () => {
          const c: Record<string, unknown> = {
            eq: () => c,
            limit: async () => ({ data: abertos, error: null }),
            maybeSingle: async () => ({ data: { id: "novo" } }),
          };
          return c;
        },
        insert: (row: Record<string, unknown>) => {
          cap.avisos.push(row);
          const c: Record<string, unknown> = {
            select: () => c,
            maybeSingle: async () => ({ data: { id: "novo" } }),
          };
          return c;
        },
        update: (patch: Record<string, unknown>) => {
          const filters: Array<[string, unknown]> = [];
          const c: Record<string, unknown> = {
            eq: (col: string, val: unknown) => {
              filters.push([col, val]);
              return c;
            },
            select: () => c,
            maybeSingle: async () => {
              cap.resolucoes.push({ patch, filtros: [...filters] });
              return { data: { id: "resolvido" } };
            },
          };
          return c;
        },
      };
    },
  };
}

const silentChannel = (over: Record<string, unknown> = {}) => ({
  id: CHANNEL,
  organization_id: ORG,
  status: "WORKING",
  archived_at: null,
  last_status_change_at: daysAgo(5),
  metadata: { ai_gate: "allowlist", ai_test_phone_numbers: [] },
  ...over,
});

const emptyCapture = (): Capturado => ({ avisos: [], resolucoes: [] });
const req = () =>
  new NextRequest("http://localhost/x", { headers: { authorization: "Bearer segredo" } });

beforeEach(() => vi.clearAllMocks());

describe("canal-mudo-watcher", () => {
  it("opens the notice pointing at the channel, with the right kind and reference", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(admin([silentChannel()], [], cap) as never);

    const r = await GET(req());
    const body = (await r.json()) as { data: { avisados: number; resolvidos: number } };

    expect(r.status).toBe(200);
    expect(body.data).toMatchObject({ avisados: 1, resolvidos: 0 });
    expect(cap.avisos).toHaveLength(1);
    expect(cap.avisos[0]).toMatchObject({
      organization_id: ORG,
      kind: "canal_mudo_sem_numero",
      severity: "warn",
      ref_kind: "channel_session",
      ref_id: CHANNEL,
    });
    // The body states the WAY OUT, not just the diagnosis: whoever reads it needs to know what to do.
    expect(String(cap.avisos[0]!.body)).toMatch(/Connections/);
  });

  it("does not open a second notice while the first is open", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin([silentChannel()], [{ id: "aviso-1", ref_id: CHANNEL }], cap) as never,
    );

    await GET(req());

    expect(cap.avisos).toHaveLength(0);
    expect(cap.resolucoes).toHaveLength(0);
  });

  it("a channel that got a number has its notice RESOLVED, with the reason in the body", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [silentChannel({ metadata: { ai_gate: "allowlist", ai_test_phone_numbers: ["+5511999990000"] } })],
        [{ id: "aviso-1", ref_id: CHANNEL }],
        cap,
      ) as never,
    );

    const r = await GET(req());
    const body = (await r.json()) as { data: { resolvidos: number } };

    expect(body.data.resolvidos).toBe(1);
    expect(cap.resolucoes[0]!.patch.status).toBe("resolved");
    expect(String(cap.resolucoes[0]!.patch.body)).toMatch(/the channel got an authorized number/);
    // The filter by `status=open` is the lock against two simultaneous runs.
    expect(cap.resolucoes[0]!.filtros).toContainEqual(["status", "open"]);
  });

  it("a channel that left test mode also resolves", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin([silentChannel({ metadata: { ai_gate: "open" } })], [{ id: "aviso-1", ref_id: CHANNEL }], cap) as never,
    );

    await GET(req());

    expect(cap.resolucoes).toHaveLength(1);
    expect(String(cap.resolucoes[0]!.patch.body)).toMatch(/the channel left test mode/);
  });

  it("a notice for a channel that disappeared from the sweep (archived) also closes", async () => {
    // The sweep only reads connections that aren't archived. Without this closing, archiving
    // a channel would leave its notice open forever.
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin([], [{ id: "aviso-orfao", ref_id: "33333333-3333-4333-8333-333333333333" }], cap) as never,
    );

    const r = await GET(req());
    const body = (await r.json()) as { data: { resolvidos: number } };

    expect(body.data.resolvidos).toBe(1);
    expect(String(cap.resolucoes[0]!.patch.body)).toMatch(/archived/);
  });

  it("a freshly connected channel does not become a notice — and the run does not audit", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin([silentChannel({ last_status_change_at: daysAgo(1) })], [], cap) as never,
    );

    const r = await GET(req());
    const body = (await r.json()) as { data: { avisados: number; resolvidos: number } };

    expect(body.data).toMatchObject({ avisados: 0, resolvidos: 0 });
    expect(cap.avisos).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a run with an effect audits once, with the numbers", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(admin([silentChannel()], [], cap) as never);

    await GET(req());

    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({
      action: "channel.canal_mudo_watcher_run",
      metadata: { avisados: 1, resolvidos: 0 },
    });
  });

  it("without the secret, 403 and it reads nothing", async () => {
    const cap = emptyCapture();
    const client = vi.fn();
    vi.mocked(createAdminClient).mockImplementation(client as never);

    const r = await GET(new NextRequest("http://localhost/x"));

    expect(r.status).toBe(403);
    expect(client).not.toHaveBeenCalled();
    expect(cap.avisos).toHaveLength(0);
  });
});
