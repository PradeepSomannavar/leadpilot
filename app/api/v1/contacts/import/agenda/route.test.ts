// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getAdapter } from "@/lib/channels";
import { requireRole } from "@/lib/auth/require-role";
import { createAddressBookDependencies, synchronizePhoneAddressBook } from "@/lib/contacts/phone-address-book";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { DeviceScheduleFailure } from "@/lib/channels/device-failure-calendar";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
// Use the existing seam: the column and DEFAULT come from the real module.
// Defining them here would name a provider in `app/`, which channel lint scans.
vi.mock("@/lib/channels", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveSessionRef: vi.fn(() => "sessao-pareada-1"),
  getAdapter: vi.fn(),
}));
// Mock the entire service here. Its own tests inject both boundaries
// (transport and database).
vi.mock("@/lib/contacts/phone-address-book", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/contacts/phone-address-book")>()),
  createAddressBookDependencies: vi.fn(() => ({ deps: "fabricados" })),
  synchronizePhoneAddressBook: vi.fn(),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "33333333-3333-4333-8333-333333333333";

/** Adapter for a line WITH a phonebook; the route checks for this method. */
function adapterWithPhonebook() {
  return { listPhonebook: vi.fn(async () => []) } as never;
}

/** The route's session lookup returns the configured channel or no row. */
function mockChannelRow(
  row: { provider?: string | null; status?: string | null } | null,
  error: { message: string } | null = null,
) {
  const q = {
    select: vi.fn(() => q),
    eq: vi.fn(() => q),
    maybeSingle: vi.fn(async () => ({ data: row, error: error })),
  };
  vi.mocked(createAdminClient).mockReturnValue({
    from: vi.fn((table: string) => {
      expect(table).toBe("channel_sessions");
      return q;
    }),
  } as never);
}

function request(payload: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/contacts/import/agenda", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const SUMMARY = {
  lidos: 320,
  importados: 40,
  ja_existentes: 270,
  ignorados: 10,
  erros: 0,
  truncado: false,
  proximo_offset: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
  vi.mocked(synchronizePhoneAddressBook).mockResolvedValue(SUMMARY as never);
  vi.mocked(getAdapter).mockReturnValue(adapterWithPhonebook());
  mockChannelRow({ provider: "canal-teste", status: "WORKING" });
});

describe("POST /api/v1/contacts/import/agenda", () => {
  it("rejects sync in support mode before doing anything else", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(
      new Response("support", { status: 403 }) as never,
    );
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(403);
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("requires agent+ to sync, as with spreadsheet import", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response("forbidden", { status: 403 }),
    } as never);
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(403);
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("returns 422 with a pt-BR message for a missing body or invalid UUID", async () => {
    for (const payload of [null, {}, { channel_session_id: "não é uuid" }]) {
      const r = await POST(
        new NextRequest("http://localhost/api/v1/contacts/import/agenda", {
          method: "POST",
          body: payload === null ? undefined : JSON.stringify(payload),
        }),
      );
      expect(r.status).toBe(422);
      const body = (await r.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("validation_failed");
    }
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing channel without exposing another tenant's channel", async () => {
    mockChannelRow(null);
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(404);
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("wraps database session lookup errors in a 500 response envelope", async () => {
    mockChannelRow(null, { message: "boom" });
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(500);
    const body = (await r.json()) as { error: { code: string } };
    expect(body.error.code).toBe("internal_error");
  });

  it("returns 409 without calling the device if the channel has no phonebook method", async () => {
    vi.mocked(getAdapter).mockReturnValue({} as never);
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(409);
    const body = (await r.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("channel_without_phonebook");
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("fails closed with the SAME 409 for a provider unknown to the image", async () => {
    vi.mocked(getAdapter).mockImplementation(() => {
      throw new Error("unknown_channel_provider: canal-novo");
    });
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(409);
    const body = (await r.json()) as { error: { code: string } };
    expect(body.error.code).toBe("channel_without_phonebook");
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("returns 409 for a disconnected number without calling the device", async () => {
    mockChannelRow({ provider: "canal-teste", status: "STOPPED" });
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(409);
    const body = (await r.json()) as { error: { code: string } };
    expect(body.error.code).toBe("channel_not_working");
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("resolves the session ref through the seam, builds dependencies, and returns the summary", async () => {
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(200);
    expect(synchronizePhoneAddressBook).toHaveBeenCalledTimes(1);
    const [deps, input] = vi.mocked(synchronizePhoneAddressBook).mock.calls[0]!;
    expect(deps).toBe(vi.mocked(createAddressBookDependencies).mock.results[0]!.value);
    // The route builds the phonebook reader from the adapter.
    // The service does not access transport directly.
    const [, listPage] = vi.mocked(createAddressBookDependencies).mock.calls[0]!;
    expect(typeof listPage).toBe("function");
    // The session comes from the seam's resolveSessionRef, not a column
    // specified by this route.
    expect(input).toMatchObject({
      organizationId: ORG,
      session: "sessao-pareada-1",
      actorUserId: USER,
    });
    const body = (await r.json()) as { data: typeof SUMMARY };
    expect(body.data).toEqual(SUMMARY);
  });

  it("passes the previous click's offset to the service and starts at zero without one", async () => {
    await POST(request({ channel_session_id: CHANNEL, offset: 500 }));
    expect(vi.mocked(synchronizePhoneAddressBook).mock.calls[0]![1]).toMatchObject({ offset: 500 });

    vi.mocked(synchronizePhoneAddressBook).mockClear();
    await POST(request({ channel_session_id: CHANNEL }));
    expect(vi.mocked(synchronizePhoneAddressBook).mock.calls[0]![1]).toMatchObject({ offset: 0 });
  });

  it("returns 422 for negative or fractional offsets so an external cursor cannot cause a loop", async () => {
    for (const offset of [-1, 1.5, "500"]) {
      const r = await POST(request({ channel_session_id: CHANNEL, offset }));
      expect(r.status).toBe(422);
      const body = (await r.json()) as { error: { code: string } };
      expect(body.error.code).toBe("validation_failed");
    }
    expect(synchronizePhoneAddressBook).not.toHaveBeenCalled();
  });

  it("returns the complete summary with the cursor the UI sends back on the next click", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockResolvedValue({
      ...SUMMARY,
      truncado: true,
      proximo_offset: 1000,
    } as never);
    const r = await POST(request({ channel_session_id: CHANNEL }));
    const body = (await r.json()) as { data: { truncado: boolean; proximo_offset: number | null } };
    expect(body.data).toMatchObject({ truncado: true, proximo_offset: 1000 });
  });

  it("returns 502 with the connection message but no provider status on transport failure", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockRejectedValue(
      new Error("falha_do_transporte_503: corpo do provedor"),
    );
    const r = await POST(request({ channel_session_id: CHANNEL }));
    expect(r.status).toBe(502);
    const body = (await r.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("channel_unavailable");
    expect(body.error.message).not.toContain("503");
  });

  it("reports that 'Keep history' is off and explains where to enable it", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockRejectedValue(
      new DeviceScheduleFailure("acervo_desligado", "transporte_recusou_a_agenda"),
    );
    const r = await POST(request({ channel_session_id: CHANNEL }));
    const body = (await r.json()) as { error: { code: string; message: string } };

    expect(r.status).toBe(409);
    expect(body.error.code).toBe("channel_acervo_desligado");
    // The message must identify the OPTION that resolves the issue and where to find it.
    expect(body.error.message).toContain("Keep history from before linking");
    expect(body.error.message).toContain("Connections");
    // Don't repeat the reported problem: the number WAS connected.
    expect(body.error.message).not.toContain("did not respond");
    expect(body.error.message).not.toContain("está conectado");
  });

  it("keeps the technical transport cause in the logs while showing a friendly message", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockRejectedValue(
      new DeviceScheduleFailure("acervo_desligado", "transporte_recusou_a_agenda"),
    );
    await POST(request({ channel_session_id: CHANNEL }));
    const logEntry = vi
      .mocked(logger.warn)
      .mock.calls.find(([msg]) => String(msg).includes("leitura da agenda falhou"));
    expect(logEntry?.[1]).toMatchObject({
      causa: "transporte_recusou_a_agenda",
      motivo: "acervo_desligado",
    });
  });

  it("reports an actual timeout as no WhatsApp response rather than disabled history", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockRejectedValue(
      new DeviceScheduleFailure("sem_resposta", "transporte_estourou_o_teto"),
    );
    const r = await POST(request({ channel_session_id: CHANNEL }));
    const body = (await r.json()) as { error: { code: string; message: string } };

    expect(r.status).toBe(504);
    expect(body.error.code).toBe("channel_timeout");
    expect(body.error.message).toContain("didn't respond");
    expect(body.error.message).not.toContain("Keep history from before linking");
  });

  it("distinguishes a rejected session from disabled history", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockRejectedValue(
      new DeviceScheduleFailure("sessao_recusada", "transporte_recusou_a_sessao"),
    );
    const r = await POST(request({ channel_session_id: CHANNEL }));
    const body = (await r.json()) as { error: { code: string; message: string } };
    expect(r.status).toBe(502);
    expect(body.error.code).toBe("channel_session_rejected");
    expect(body.error.message).not.toContain("Guardar o histórico");
    expect(body.error.message).toContain("Reconnect it in Connections and try again.");
  });

  it("reports 5xx as a channel server error, not a problem with the number", async () => {
    vi.mocked(synchronizePhoneAddressBook).mockRejectedValue(
      new DeviceScheduleFailure("servidor", "transporte_falhou_no_servidor"),
    );
    const r = await POST(request({ channel_session_id: CHANNEL }));
    const body = (await r.json()) as { error: { code: string; message: string } };

    expect(r.status).toBe(502);
    expect(body.error.code).toBe("channel_unavailable");
    expect(body.error.message).not.toContain("Guardar o histórico");
    expect(body.error.message).not.toContain("did not respond");
  });
});
