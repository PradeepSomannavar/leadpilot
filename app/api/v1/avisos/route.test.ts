import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { type ApiError } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { ifNoticesDisabled } from "@/lib/avisos/modulo";
import { enviarPushDaOrg } from "@/lib/notifications/web_push";

import { POST } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/avisos/modulo", () => ({ ifNoticesDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushDaOrg: vi.fn(async () => undefined),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const AUTHOR = "11111111-1111-4111-8111-111111111111";

/** The route's frozen clock: its `new Date()` returns exactly this value. */
const NOW = new Date("2026-11-02T12:00:00.000Z");
const CLOCK_TOLERANCE_MS = 60_000;
const HOUR_MS = 60 * 60 * 1000;

function savedAnnouncement(extra: Record<string, unknown> = {}) {
  return {
    id: "aviso-1",
    organization_id: ORG,
    autor_id: AUTHOR,
    titulo: "Manutenção às 22h",
    corpo: "O WhatsApp fica ~20 min fora.",
    publicar_em: NOW.toISOString(),
    expira_em: null,
    created_at: NOW.toISOString(),
    ...extra,
  };
}

function databaseWithInsertedAnnouncement(saved: Record<string, unknown>) {
  const single = vi.fn(async () => ({ data: saved, error: null }));
  const select = vi.fn(() => ({ single }));
  const insert = vi.fn((_row: { publicar_em: string | null }) => ({ select }));
  const from = vi.fn(() => ({ insert }));
  return { from, insert, select, single };
}

function makeRequest(body: unknown) {
  return new NextRequest("http://localhost/api/v1/avisos", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const VALID_BODY = { titulo: "Manutenção às 22h", corpo: "O WhatsApp fica ~20 min fora." };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(ifNoticesDisabled).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: AUTHOR, idioma: "pt-BR" },
  } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/v1/avisos", () => {
  it("publishes when the announcement is within the window", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest(VALID_BODY));

    expect(response.status).toBe(201);
    expect(database.insert).toHaveBeenCalledWith(
      // Without a date, stores the route's clock — never `null`: the column is
      // `not null default now()`, and explicit `null` does not trigger the default (23502).
      expect.objectContaining({ organization_id: ORG, autor_id: AUTHOR, publicar_em: NOW.toISOString() }),
    );
    expect(enviarPushDaOrg).toHaveBeenCalledTimes(1);
    expect(enviarPushDaOrg).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({ title: "Manutenção às 22h" }),
    );
  });

  it("rejects an announcement scheduled in the future with 400, without storing or pushing it", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const future = new Date(NOW.getTime() + HOUR_MS).toISOString();
    const response = await POST(makeRequest({ ...VALID_BODY, publicar_em: future }));

    const body = (await response.json()) as ApiError;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("aviso_agendado_nao_suportado");
    expect(body.error.message).toContain("Publish it now or send it without a publication date.");
    // The key assertion: the scheduled announcement is neither stored nor pushed.
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(database.insert).not.toHaveBeenCalled();
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("rejects a time one second beyond the clock tolerance", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const beyondTolerance = new Date(NOW.getTime() + CLOCK_TOLERANCE_MS + 1_000).toISOString();
    const response = await POST(makeRequest({ ...VALID_BODY, publicar_em: beyondTolerance }));

    expect(response.status).toBe(400);
    expect(database.insert).not.toHaveBeenCalled();
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("absorbs a client clock that is a few seconds ahead and stores it as now", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement({ publicar_em: NOW.toISOString() }));
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const clockAhead = new Date(NOW.getTime() + CLOCK_TOLERANCE_MS).toISOString();
    const response = await POST(makeRequest({ ...VALID_BODY, publicar_em: clockAhead }));

    expect(response.status).toBe(201);
    expect(database.insert).toHaveBeenCalledWith(
      expect.objectContaining({ publicar_em: NOW.toISOString() }),
    );
    expect(enviarPushDaOrg).toHaveBeenCalledTimes(1);
  });

  it("accepts and publishes `publicar_em` in the past", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const past = new Date(NOW.getTime() - HOUR_MS).toISOString();
    const response = await POST(makeRequest({ ...VALID_BODY, publicar_em: past }));

    expect(response.status).toBe(201);
    expect(database.insert).toHaveBeenCalledWith(expect.objectContaining({ publicar_em: past }));
    expect(enviarPushDaOrg).toHaveBeenCalledTimes(1);
  });

  it("stores but does NOT publish an already-expired announcement", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const past = new Date(NOW.getTime() - HOUR_MS).toISOString();
    const response = await POST(makeRequest({ ...VALID_BODY, expira_em: past }));

    expect(response.status).toBe(201);
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("no accepted announcement is created with `publicar_em` in the future", async () => {
    const cases: Array<string | undefined> = [
      undefined,
      new Date(NOW.getTime() - HOUR_MS).toISOString(),
      new Date(NOW.getTime() + CLOCK_TOLERANCE_MS).toISOString(),
    ];

    for (const publishAt of cases) {
      const database = databaseWithInsertedAnnouncement(savedAnnouncement());
      vi.mocked(createAdminClient).mockReturnValue(database as never);

      const response = await POST(
        makeRequest(publishAt ? { ...VALID_BODY, publicar_em: publishAt } : VALID_BODY),
      );

      expect(response.status).toBe(201);
      const inserted = database.insert.mock.calls[0]![0];
      expect(inserted.publicar_em).not.toBeNull();
      expect(new Date(inserted.publicar_em!) <= NOW).toBe(true);
    }
  });

  it("the rejection uses the requester's language", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      org: { orgId: ORG },
      user: { id: AUTHOR, idioma: "es" },
    } as never);
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const future = new Date(NOW.getTime() + HOUR_MS).toISOString();
    const response = await POST(makeRequest({ ...VALID_BODY, publicar_em: future }));

    const body = (await response.json()) as ApiError;
    expect(response.status).toBe(400);
    expect(body.error.message).toContain("Publica ahora");
  });

  it("rejects a user who is not an admin", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
    } as never);
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest(VALID_BODY));

    expect(response.status).toBe(403);
    expect(database.insert).not.toHaveBeenCalled();
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("rejects read-only support impersonation before storing or pushing", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(
      NextResponse.json<ApiError>(
        { error: { code: "forbidden", message: "Acompanhamento somente leitura." } },
        { status: 403 },
      ),
    );
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest(VALID_BODY));

    expect(response.status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
    expect(database.insert).not.toHaveBeenCalled();
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("disabled module (the default): 404 before authorization, storage, or push", async () => {
    vi.mocked(ifNoticesDisabled).mockResolvedValue(
      NextResponse.json<ApiError>({ error: { code: "not_found", message: "Not found." } }, { status: 404 }),
    );
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest(VALID_BODY));

    expect(response.status).toBe(404);
    expect(requireSupportWrite).not.toHaveBeenCalled();
    expect(requireRole).not.toHaveBeenCalled();
    expect(database.insert).not.toHaveBeenCalled();
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("audits creation with the time window, not the announcement text", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest(VALID_BODY));

    expect(response.status).toBe(201);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "aviso.created",
        actorUserId: AUTHOR,
        organizationId: ORG,
        resourceType: "avisos",
        resourceId: "aviso-1",
        metadata: { publicar_em: NOW.toISOString(), expira_em: null },
      }),
    );
  });

  it("rejects a title or body over the limit without storing it", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    for (const body of [
      { ...VALID_BODY, titulo: "t".repeat(121) },
      { ...VALID_BODY, corpo: "c".repeat(2_001) },
    ]) {
      const response = await POST(makeRequest(body));
      expect(response.status).toBe(400);
    }
    expect(database.insert).not.toHaveBeenCalled();
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("the push body is truncated while the stored announcement remains intact", async () => {
    const longBody = "c".repeat(2_000);
    const database = databaseWithInsertedAnnouncement(savedAnnouncement({ corpo: longBody }));
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest({ ...VALID_BODY, corpo: longBody }));

    expect(response.status).toBe(201);
    expect(database.insert).toHaveBeenCalledWith(expect.objectContaining({ corpo: longBody }));
    const pushPayload = vi.mocked(enviarPushDaOrg).mock.calls[0]![1];
    expect(pushPayload.body.length).toBeLessThan(longBody.length);
    expect(pushPayload.body.endsWith("…")).toBe(true);
  });

  it("rejects an announcement without a body", async () => {
    const database = databaseWithInsertedAnnouncement(savedAnnouncement());
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    const response = await POST(makeRequest({ titulo: "Só o título" }));

    expect(response.status).toBe(400);
    expect(database.insert).not.toHaveBeenCalled();
  });
});
