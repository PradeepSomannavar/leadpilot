import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  listSessions: vi.fn(),
  erroNaEscrita: null as { message: string } | null,
  audit: vi.fn(),
  guarda: vi.fn(),
  canal: null as {
    id: string;
    wacalls_session_id: string | null;
    wacalls_paired_at?: string | null;
  } | null,
  inseridas: [] as Record<string, unknown>[],
  atualizadas: [] as Record<string, unknown>[],
}));
const ORG = "11111111-1111-4111-8111-111111111111";
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "admin" }, org: { orgId: ORG } }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/voice/guarda", () => ({ requireVoiceEnabled: mocks.guarda }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/env", () => ({
  env: {
    WACALLS_API_BASE_URL: "http://voz.invalid",
    WACALLS_API_TOKEN: "credencial-sintetica",
  },
}));
vi.mock("@/lib/wacalls/client", () => ({
  getWacallsClient: () => mocks,
  wacallsFriendlyError: () => "Falha no serviço de voz.",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        maybeSingle: async () => ({ data: mocks.canal, error: null }),
        insert: (row: Record<string, unknown>) => {
          mocks.inseridas.push(row);
          mocks.canal = { id: "canal", wacalls_session_id: String(row.wacalls_session_id) };
          return query;
        },
        update: (patch: Record<string, unknown>) => {
          mocks.atualizadas.push(patch);
          return query;
        },
        single: async () => ({ data: mocks.canal, error: null }),
        // `await supabase.from(...).update(...).eq(...).eq(...)` — the end of the

        then: (ok: (r: unknown) => unknown) => ok({ data: null, error: mocks.erroNaEscrita }),
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canal = null;
  mocks.inseridas = [];
  mocks.atualizadas = [];
  mocks.guarda.mockResolvedValue(null);
  mocks.createSession.mockResolvedValue({ id: "sessao-voz" });
  mocks.deleteSession.mockResolvedValue(undefined);
  mocks.listSessions.mockResolvedValue([]);
  mocks.erroNaEscrita = null;
});

const NAME = `org_${ORG}`;
function inWacalls(id: string, over: Partial<{ name: string; jid: string; paired: boolean; state: string }> = {}) {
  return { id, name: NAME, jid: "", state: "qr", paired: false, ...over };
}
afterEach(() => vi.unstubAllGlobals());

function order(body: unknown) {
  return new Request("http://crm.invalid/api/v1/voice/sessions/pair", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}
async function pair(body: unknown) {
  const { POST } = await import("@/app/api/v1/voice/sessions/pair/route");
  return (POST as (request: Request) => Promise<Response>)(order(body));
}
async function bodyLocal(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

describe("pairing creates the session once and never re-pairs", () => {
  it("first pairing: one POST, one session, none /pair", async () => {
    const response = await pair({});
    expect(response.status).toBe(200);
    expect((await bodyLocal(response)).data).toEqual({ channelSessionId: "canal", wacallsSessionId: "sessao-voz" });
    expect(mocks.createSession).toHaveBeenCalledExactlyOnceWith(NAME);
    expect(mocks.deleteSession).not.toHaveBeenCalled();
    expect(mocks.inseridas).toHaveLength(1);
    expect(mocks.inseridas[0]).toMatchObject({
      organization_id: ORG,
      provider: "wacalls",
      wacalls_session_id: "sessao-voz",
      status: "STARTING",
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "voice.session_pair_started",
        metadata: { wacalls_session_id: "sessao-voz", descartadas: [] },
      }),
    );
  });

  it("previous session that never paired is deleted BEFORE creating the new one — never re-paired", async () => {
    mocks.canal = { id: "canal", wacalls_session_id: "velha", wacalls_paired_at: null };

    mocks.listSessions.mockResolvedValue([inWacalls("velha", { name: "org_11111111" })]);
    const response = await pair({});
    expect(response.status).toBe(200);
    expect(mocks.deleteSession).toHaveBeenCalledExactlyOnceWith("velha");
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    const orderClear = mocks.deleteSession.mock.invocationCallOrder[0]!;
    const orderCreate = mocks.createSession.mock.invocationCallOrder[0]!;
    expect(orderClear).toBeLessThan(orderCreate);

    expect(mocks.inseridas).toEqual([]);
    expect(mocks.atualizadas).toEqual([{ wacalls_session_id: "sessao-voz", status: "STARTING" }]);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { wacalls_session_id: "sessao-voz", descartadas: ["velha"] } }),
    );
  });

  it("session that WaCalls already discarded when going up (404) does not prevent pairing", async () => {


    mocks.canal = { id: "canal", wacalls_session_id: "velha", wacalls_paired_at: null };

    mocks.listSessions.mockResolvedValue([inWacalls("velha")]);
    mocks.deleteSession.mockRejectedValueOnce(new Error("wacalls_404: no session velha"));
    const response = await pair({});
    expect(response.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect(mocks.atualizadas).toEqual([{ wacalls_session_id: "sessao-voz", status: "STARTING" }]);
  });

  it("another error when deleting the previous one stops it — does not create a second one on top", async () => {
    mocks.canal = { id: "canal", wacalls_session_id: "velha", wacalls_paired_at: null };
    mocks.listSessions.mockResolvedValue([inWacalls("velha")]);
    mocks.deleteSession.mockRejectedValueOnce(new Error("wacalls_500: boom"));
    const response = await pair({});
    expect(response.status).toBe(502);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.atualizadas).toEqual([]);
  });

  it("number already paired is not re-paired here: 409, and nothing goes upstream", async () => {
    mocks.canal = {
      id: "canal",
      wacalls_session_id: "viva",
      wacalls_paired_at: "2026-09-15T11:09:20.000Z",
    };
    const response = await pair({});
    expect(response.status).toBe(409);
    expect((await bodyLocal(response)).error).toMatchObject({ code: "voice_already_paired" });
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.deleteSession).not.toHaveBeenCalled();
  });

  it("pairing continues to require the organization to have turned on the voice", async () => {
    mocks.guarda.mockResolvedValue(new Response(null, { status: 422 }));
    expect((await pair({})).status).toBe(422);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("old tab that still sends prepare_only falls into the normal flow", async () => {
    const response = await pair({ prepare_only: true });
    expect(response.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect((await bodyLocal(response)).data).toMatchObject({ wacallsSessionId: "sessao-voz" });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "voice.session_pair_started" }));
  });

  it("channel line without session in WaCalls is repointed, not duplicated", async () => {
    mocks.canal = { id: "canal", wacalls_session_id: null, wacalls_paired_at: null };
    expect((await pair({})).status).toBe(200);
    expect(mocks.deleteSession).not.toHaveBeenCalled();
    expect(mocks.inseridas).toEqual([]);
    expect(mocks.atualizadas).toEqual([{ wacalls_session_id: "sessao-voz", status: "STARTING" }]);
  });
});

describe("bank may be late — WaCalls is asked before deleting", () => {
  it("bank says 'unpaired', WaCalls says 'paired': nothing is deleted, bank is corrected, 409", async () => {
    mocks.canal = { id: "canal", wacalls_session_id: "viva", wacalls_paired_at: null };
    mocks.listSessions.mockResolvedValue([
      inWacalls("viva", { jid: "551148633324:12@s.whatsapp.net", state: "open", paired: true }),
    ]);

    const response = await pair({});

    expect(response.status).toBe(409);
    expect((await bodyLocal(response)).error).toMatchObject({ code: "voice_already_paired" });
    expect(mocks.deleteSession, "apagou — e deslogou — um aparelho vinculado").not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.atualizadas).toEqual([
      expect.objectContaining({
        wacalls_session_id: "viva",
        wacalls_jid: "551148633324:12@s.whatsapp.net",
        status: "WORKING",
        wacalls_paired_at: expect.any(String),
      }),
    ]);
  });

  it("session paired with the name of this organization that the bank does not know is adopted, not deleted", async () => {
    mocks.canal = null;
    mocks.listSessions.mockResolvedValue([inWacalls("orfa", { jid: "5511:3@s.whatsapp.net", paired: true })]);
    const response = await pair({});
    expect(response.status).toBe(409);
    expect(mocks.deleteSession).not.toHaveBeenCalled();
    expect(mocks.inseridas).toEqual([
      expect.objectContaining({ organization_id: ORG, provider: "wacalls", wacalls_session_id: "orfa" }),
    ]);
  });

  it("orphan NOT paired with the name of this organization is deleted before creating — the relay does not forward its QR", async () => {
    mocks.listSessions.mockResolvedValue([
      inWacalls("orfa"),

      inWacalls("alheia", { name: "org_11111111-9999-4999-8999-999999999999" }),
    ]);
    expect((await pair({})).status).toBe(200);
    expect(mocks.deleteSession).toHaveBeenCalledExactlyOnceWith("orfa");
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
  });

  it("without being able to read WaCalls, nothing is deleted or created", async () => {
    mocks.canal = { id: "canal", wacalls_session_id: "velha", wacalls_paired_at: null };
    mocks.listSessions.mockRejectedValue(new Error("wacalls_500: boom"));
    expect((await pair({})).status).toBe(502);
    expect(mocks.deleteSession).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("failed database registration undoes the newly created session", async () => {
    mocks.canal = { id: "canal", wacalls_session_id: null, wacalls_paired_at: null };
    mocks.erroNaEscrita = { message: "conexão caiu" };
    expect((await pair({})).status).toBe(502);
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
    expect(mocks.deleteSession, "sessão ficou órfã no WaCalls, em laço de QR").toHaveBeenCalledExactlyOnceWith(
      "sessao-voz",
    );
  });

  it("malformed body is 400 without creating a session", async () => {
    expect((await pair("{")).status).toBe(400);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
});

it("the QR arrives via the authenticated relay and only for the owner organization", async () => {
  mocks.canal = { id: "canal", wacalls_session_id: "sessao-voz" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (new Headers(init.headers).get("Authorization") !== "Bearer credencial-sintetica") {
        return new Response(null, { status: 401 });
      }
      const rows = [
        { type: "auth-state", sessionId: "outra-organizacao", paired: true },
        { type: "auth-state", sessionId: "sessao-voz", qr: "qr-sintetico" },
      ]
        .map((e) => `data: ${JSON.stringify(e)}\n\n`)
        .join("");
      return new Response(rows, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  const { GET } = await import("@/app/api/v1/voice/events/route");
  const answer = await GET();
  expect(answer.status).toBe(200);
  const text = await answer.text();
  expect(text).toContain('"type":"qr"');
  expect(text).not.toContain('"type":"paired"');
  expect(text).not.toContain("credencial-sintetica");
});

it("closes the connection to the service when the browser leaves pairing", async () => {
  mocks.canal = { id: "canal", wacalls_session_id: "sessao-voz" };
  const close = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({ cancel: close }))));
  const { GET } = await import("@/app/api/v1/voice/events/route");
  const answer = await GET();
  const reader = answer.body!.getReader();
  await reader.read();
  await reader.cancel();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("without a session at the bank, the relay recognizes the session by the name that the broker announces — and only that", async () => {
  mocks.canal = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const rows = [
        {
          type: "session-list",
          sessions: [


            { id: "sessao-alheia", name: "org_11111111-9999-4999-8999-999999999999", state: "qr", paired: false },
            { id: "sessao-nova", name: "org_11111111-1111-4111-8111-111111111111", state: "qr", paired: false },
          ],
        },
        { type: "auth-state", sessionId: "sessao-alheia", qr: "qr-alheio", paired: false },
        { type: "auth-state", sessionId: "sessao-nova", qr: "qr-nosso", paired: false },
      ]
        .map((e) => `data: ${JSON.stringify(e)}\n\n`)
        .join("");
      return new Response(rows, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  const { GET } = await import("@/app/api/v1/voice/events/route");
  const answer = await GET();
  expect(answer.status).toBe(200);
  const text = await answer.text();

  expect(text.match(/"type":"qr"/g)).toHaveLength(1);
});

it("the same name is not enough when the bank already knows the id: the two sources SUM", async () => {
  mocks.canal = { id: "canal", wacalls_session_id: "sessao-do-banco" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const rows = [
        { type: "session-list", sessions: [{ id: "sessao-nova", name: "org_11111111-1111-4111-8111-111111111111" }] },
        { type: "auth-state", sessionId: "sessao-do-banco", qr: "qr-1", paired: false },
        { type: "auth-state", sessionId: "sessao-nova", qr: "qr-2", paired: false },
      ]
        .map((e) => `data: ${JSON.stringify(e)}\n\n`)
        .join("");
      return new Response(rows, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  const { GET } = await import("@/app/api/v1/voice/events/route");
  const text = await (await GET()).text();
  expect(text.match(/"type":"qr"/g)).toHaveLength(2);
});

it("Expired QR ends the wait — but only for the session whose QR is on the screen", async () => {
  mocks.canal = { id: "canal", wacalls_session_id: "sessao-velha" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const rows = [


        { type: "auth-state", sessionId: "sessao-velha", state: "logged_out", paired: false },
        { type: "session-list", sessions: [{ id: "sessao-nova", name: "org_11111111-1111-4111-8111-111111111111" }] },
        { type: "auth-state", sessionId: "sessao-nova", state: "qr", qr: "qr-novo", paired: false },
        { type: "auth-state", sessionId: "sessao-nova", state: "logged_out", paired: false },
        { type: "auth-state", sessionId: "sessao-nova", state: "qr", qr: "nao-devia-chegar", paired: false },
      ]
        .map((e) => `data: ${JSON.stringify(e)}\n\n`)
        .join("");
      return new Response(rows, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  const { GET } = await import("@/app/api/v1/voice/events/route");
  const text = await (await GET()).text();
  const types = [...text.matchAll(/"type":"(\w+)"/g)].map((m) => m[1]);
  expect(types).toEqual(["qr", "expired"]);
});
