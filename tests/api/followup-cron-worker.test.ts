import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { runFollowupTick, createSupabaseAdminClient } from "@/lib/followup/engine";
import { enviarTextoFixoPendente } from "@/lib/followup/enviar-texto-fixo";
import { esquecerRetrato } from "@/lib/cron/piso-ocioso";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "dev-secret", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));


vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => {
    throw new Error("sem pool nesta suíte");
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn(),
    rpc: vi.fn(async () => ({ data: 0, error: null })),
  })),
}));
vi.mock("@/lib/followup/engine", () => ({
  runFollowupTick: vi.fn(),
  createSupabaseAdminClient: vi.fn(() => ({})),
}));
vi.mock("@/lib/followup/enviar-texto-fixo", () => ({
  enviarTextoFixoPendente: vi.fn(async () => 0),
}));

function req(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/v1/cron/followup-flow-worker", { headers });
}

beforeEach(() => {
  vi.clearAllMocks();


  esquecerRetrato();
});

describe("GET/POST /api/v1/cron/followup-flow-worker", () => {
  it("missing Authorization header → 403 forbidden, runFollowupTick is NOT called", async () => {
    const { GET } = await import("@/app/api/v1/cron/followup-flow-worker/route");
    const res = await GET(req());
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("forbidden");
    expect(vi.mocked(runFollowupTick)).not.toHaveBeenCalled();
    expect(vi.mocked(enviarTextoFixoPendente)).not.toHaveBeenCalled();
  });

  it("wrong secret → 403", async () => {
    const { POST } = await import("@/app/api/v1/cron/followup-flow-worker/route");
    const res = await POST(req({ authorization: "Bearer wrong-secret" }));
    expect(res.status).toBe(403);
    expect(vi.mocked(runFollowupTick)).not.toHaveBeenCalled();
    expect(vi.mocked(enviarTextoFixoPendente)).not.toHaveBeenCalled();
  });

  it("correct secret → 200, calls runFollowupTick and audits followup.worker_run", async () => {
    const summary = { claimed: 3, advanced: 1, scheduled: 2, failed: 0, dead: 0 };
    vi.mocked(runFollowupTick).mockResolvedValue(summary);

    const { POST } = await import("@/app/api/v1/cron/followup-flow-worker/route");
    const res = await POST(req({ authorization: "Bearer dev-secret" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: typeof summary & { confirmation_sweep: unknown; recursos: Record<string, boolean> };
    };
    expect(body.data).toEqual({
      ...summary,
      confirmation_sweep: { ok: true, avisos: 0 },
      recursos: { followup: true, followup_silencio: true, fila_followup: true },
    });
    expect(vi.mocked(createSupabaseAdminClient)).toHaveBeenCalledWith(expect.anything());
    expect(vi.mocked(createAdminClient)).toHaveBeenCalled();
    expect(vi.mocked(enviarTextoFixoPendente)).toHaveBeenCalled();
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "followup.worker_run", metadata: summary }),
    );
  });

  it("an empty tick still drains pending fixed text so no_reply messages are delivered", async () => {
    vi.mocked(runFollowupTick).mockResolvedValue({
      claimed: 0,
      advanced: 0,
      scheduled: 0,
      failed: 0,
      dead: 0,
    });
    const { POST } = await import("@/app/api/v1/cron/followup-flow-worker/route");
    const res = await POST(req({ authorization: "Bearer dev-secret" }));
    expect(res.status).toBe(200);
    expect(vi.mocked(enviarTextoFixoPendente)).toHaveBeenCalled();
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("runFollowupTick throws → 500 internal_error, no audit", async () => {
    vi.mocked(runFollowupTick).mockRejectedValue(new Error("db down"));

    const { POST } = await import("@/app/api/v1/cron/followup-flow-worker/route");
    const res = await POST(req({ authorization: "Bearer dev-secret" }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal_error");
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
    expect(vi.mocked(enviarTextoFixoPendente)).not.toHaveBeenCalled();
  });
  it.each([
    [
      "erro devolvido pelo banco",
      () => ({
        from: vi.fn(),
        rpc: vi.fn(async () => ({ data: null, error: { message: "database down" } })),
      }),
      "database down",
    ],
    [
      "exceção do client (rede)",
      () => ({
        from: vi.fn(),
        rpc: vi.fn(async () => {
          throw new Error("fetch failed");
        }),
      }),
      "fetch failed",
    ],
  ])(
    "confirmation sweep failure (%s) → follow-up engine still runs",
    async (_caseValue, admin, errorLocal) => {
      vi.mocked(createAdminClient).mockReturnValueOnce(admin() as never);
      const summary = { claimed: 1, advanced: 1, scheduled: 0, failed: 0, dead: 0 };
      vi.mocked(runFollowupTick).mockResolvedValue(summary);
      const { logger } = await import("@/lib/logger");
      const logError = vi.spyOn(logger, "error").mockImplementation(() => undefined);

      const { POST } = await import("@/app/api/v1/cron/followup-flow-worker/route");
      const res = await POST(req({ authorization: "Bearer dev-secret" }));

      expect(res.status).toBe(200);
      expect(vi.mocked(runFollowupTick)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(enviarTextoFixoPendente)).toHaveBeenCalled();
      const body = (await res.json()) as { data: Record<string, unknown> };
      expect(body.data).toEqual({
        ...summary,
        confirmation_sweep: { ok: false, erro: errorLocal },
        recursos: { followup: true, followup_silencio: true, fila_followup: true },
      });
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining("fn_appointment_confirmation_sweep"),
        expect.objectContaining({ error: errorLocal }),
      );
      expect(vi.mocked(audit)).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "agenda.confirmation_sweep_run",
          metadata: { falhou: true, erro: errorLocal },
        }),
      );

      expect(vi.mocked(audit)).toHaveBeenCalledWith(
        expect.objectContaining({ action: "followup.worker_run", metadata: summary }),
      );
      logError.mockRestore();
    },
  );

  it("a sweep with notices audits agenda.confirmation_sweep_run and returns the count", async () => {
    vi.mocked(createAdminClient).mockReturnValueOnce({
      from: vi.fn(),
      rpc: vi.fn(async () => ({ data: 2, error: null })),
    } as never);
    vi.mocked(runFollowupTick).mockResolvedValue({
      claimed: 0,
      advanced: 0,
      scheduled: 0,
      failed: 0,
      dead: 0,
    });

    const { POST } = await import("@/app/api/v1/cron/followup-flow-worker/route");
    const res = await POST(req({ authorization: "Bearer dev-secret" }));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { confirmation_sweep: unknown } };
    expect(body.data.confirmation_sweep).toEqual({ ok: true, avisos: 2 });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "agenda.confirmation_sweep_run", metadata: { avisos: 2 } }),
    );
  });
});
