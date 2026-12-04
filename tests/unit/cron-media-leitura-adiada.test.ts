import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDaLeitura from "@/lib/messaging/media/leitura-adiada";

const SECRET = "segredo-do-cron";
const ORG_WITHOUT_READER = "a0000000-0000-4000-8000-000000000001";
const ORG_WITH_READER = "b0000000-0000-4000-8000-000000000002";

const h = vi.hoisted(() => ({
  knob: "defer",
  pool: { query: async () => ({ rows: [] }) },
  organizacoes: vi.fn(async (..._a: unknown[]) => [] as string[]),
  haLeitor: vi.fn(async (..._a: unknown[]) => true),
  reabrir: vi.fn(async (..._a: unknown[]) => 0),
  auditar: vi.fn(),
  erroDeLog: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo-do-cron",
    INTERNAL_SECRET: "",
    get MEDIA_VISION_WITHOUT_READER() {
      return h.knob;
    },
  },
}));
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => h.auditar(...a) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: (...a: unknown[]) => h.erroDeLog(...a) },
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => h.pool }));
vi.mock("@/lib/messaging/media/leitura-adiada", async (importOriginal) => ({
  ...(await importOriginal<typeof ModuloDaLeitura>()),
  organizacoesComLeituraAdiada: (...a: unknown[]) => h.organizacoes(...a),
  haLeitorDaDescricao: (...a: unknown[]) => h.haLeitor(...a),
  reabrirLeituraAdiada: (...a: unknown[]) => h.reabrir(...a),
}));

import { GET } from "@/app/api/v1/cron/media-leitura-adiada/route";
import { JANELA_DO_CRON_DIAS, LOTE_DE_REABERTURA } from "@/lib/messaging/media/leitura-adiada";

function call(secret: string | null = SECRET): Promise<Response> {
  return GET(
    new NextRequest("http://localhost/api/v1/cron/media-leitura-adiada", {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }),
  );
}

const reabertasTo = () => h.reabrir.mock.calls.map((c) => c[1]);

beforeEach(() => {
  h.knob = "defer";
  h.organizacoes.mockReset().mockResolvedValue([ORG_WITHOUT_READER, ORG_WITH_READER]);
  h.haLeitor.mockReset().mockImplementation(async (pool, org) => org === ORG_WITH_READER);
  h.reabrir.mockReset().mockResolvedValue(3);
  h.auditar.mockReset();
  h.erroDeLog.mockReset();
});

describe("GET /api/v1/cron/media-reading-deferred", () => {
  it("reopen only in the company that has a reader, with the lot and the window, and audit the round that had an effect", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(reabertasTo()).toEqual([ORG_WITH_READER]);
    expect(h.reabrir).toHaveBeenCalledWith(h.pool, ORG_WITH_READER, {
      limite: LOTE_DE_REABERTURA,
      maxIdadeDias: JANELA_DO_CRON_DIAS,
    });
    expect(h.auditar).toHaveBeenCalledTimes(1);
    expect(h.auditar).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "media.deferred_reading_run",
        metadata: expect.objectContaining({ reabertas: 3 }),
      }),
    );
    const body = (await response.json()) as { data: { reabertas: number } };
    expect(body.data.reabertas).toBe(3);
  });

  it("round with nothing reopened, no audit", async () => {
    h.reabrir.mockResolvedValue(0);
    const response = await call();
    expect(response.status).toBe(200);
    expect(h.auditar).not.toHaveBeenCalled();
  });

  it("knob on 'always' (backwards): also reopens where there is no reader, without asking and without age", async () => {
    h.knob = "always";
    await call();
    expect(reabertasTo()).toEqual([ORG_WITHOUT_READER, ORG_WITH_READER]);
    expect(h.haLeitor).not.toHaveBeenCalled();
    expect(h.reabrir).toHaveBeenCalledWith(h.pool, ORG_WITHOUT_READER, { limite: LOTE_DE_REABERTURA });
  });

  it("the window is that of the longest silent follow-up (7 days), not months", () => {
    expect(JANELA_DO_CRON_DIAS).toBe(7);
  });

  it("a company that fails does not knock down the round of the others, and the error goes into the log", async () => {
    h.knob = "always";
    h.reabrir.mockRejectedValueOnce(new Error("deadlock detected")).mockResolvedValueOnce(2);
    const response = await call();
    expect(response.status).toBe(200);
    expect(reabertasTo()).toEqual([ORG_WITHOUT_READER, ORG_WITH_READER]);
    expect(h.erroDeLog).toHaveBeenCalledWith(
      expect.stringContaining("media-leitura-adiada"),
      expect.objectContaining({ organization_id: ORG_WITHOUT_READER }),
    );
  });

  it("without the secret: 403, and nothing is read or reopened", async () => {
    const response = await call(null);
    expect(response.status).toBe(403);
    expect(h.organizacoes).not.toHaveBeenCalled();
    expect(h.reabrir).not.toHaveBeenCalled();
  });
});
