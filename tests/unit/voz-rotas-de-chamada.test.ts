import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { getWacallsClient } from "@/lib/wacalls/client";
import { podeEncerrar, type VoiceCallWithSession } from "@/lib/wacalls/calls";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
const numberDiscavel = vi.hoisted(() => ({
  resolver: vi.fn(async (db: unknown, org: string, phone: string) => ({
    digitos: phone.replace(/\D/g, ""),
    fonte: "cadastro" as "cadastro" | "whatsapp",
  })),
}));
vi.mock("@/lib/voice/numero-discavel", () => ({ resolverNumeroDiscavel: numberDiscavel.resolver }));
vi.mock("@/lib/wacalls/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWacallsClient: vi.fn(),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const EU = "11111111-1111-4111-8111-111111111111";
const COLLEAGUE = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const CALL = "55555555-5555-4555-8555-555555555555";


type Answer = { data: unknown; error: { message: string; code?: string } | null };
let responses: Record<string, Answer | (() => Answer)>;
let writes: Array<{ tabela: string; patch: unknown; filtros: Array<[string, unknown]> }>;
let inseridas: Array<{ tabela: string; linha: Record<string, unknown> }>;

let selected: Array<{ tabela: string; colunas: string }>;

let filtersRead: Array<{ tabela: string; coluna: string; valor: unknown }>;

function doubleSupabase() {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {};
      let filtersOfWrite: Array<[string, unknown]> | null = null;
      for (const m of ["is", "order", "limit"]) {
        chain[m] = () => chain;
      }
      chain.select = (columns?: string) => {
        selected.push({ tabela: table, colunas: columns ?? "*" });
        return chain;
      };
      chain.eq = (column: string, value: unknown) => {
        if (filtersOfWrite) filtersOfWrite.push([column, value]);
        else filtersRead.push({ tabela: table, coluna: column, valor: value });
        return chain;
      };
      chain.in = (column: string, values: unknown) => {
        if (filtersOfWrite) filtersOfWrite.push([column, values]);
        else filtersRead.push({ tabela: table, coluna: column, valor: values });
        return chain;
      };
      chain.update = (patch: unknown) => {
        filtersOfWrite = [];
        writes.push({ tabela: table, patch, filtros: filtersOfWrite });
        return chain;
      };
      chain.insert = (row: Record<string, unknown>) => {
        inseridas.push({ tabela: table, linha: row });
        return chain;
      };


      const answer = (): Answer | undefined => {
        const r = responses[table];
        return typeof r === "function" ? r() : r;
      };
      chain.single = async () => answer() ?? { data: null, error: null };
      chain.maybeSingle = async () => answer() ?? { data: null, error: null };
      chain.then = (ok: (r: unknown) => unknown) => ok(answer() ?? { data: [], error: null });
      return chain;
    },
  };
}

const wacalls = {
  startCall: vi.fn(async () => ({ callId: "up-1" })),
  acceptCall: vi.fn(async () => undefined),
  rejectCall: vi.fn(async () => undefined),
  endCall: vi.fn(async () => undefined),
  exchangeWebrtc: vi.fn(async () => ({ sdpAnswer: "v=0" })),
};

function authorizedHow(userId: string) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: userId, idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  } as never);
}


function callInDatabase(over: Record<string, unknown> = {}) {
  return {
    data: {
      id: CALL,
      wacalls_call_id: "up-1",
      status: "connected",
      contact_id: CONTACT,
      owner_user_id: EU,
      created_by: EU,
      channel_sessions: { wacalls_session_id: "sessao-up" },
      ...over,
    },
    error: null,
  };
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  responses = {};
  writes = [];
  inseridas = [];
  selected = [];
  filtersRead = [];
  authorizedHow(EU);
  responses["org_voice_calls"] = { data: { enabled: true, risco_aceito_em: null }, error: null };
  vi.mocked(createClient).mockResolvedValue(doubleSupabase() as never);
  vi.mocked(getWacallsClient).mockReturnValue(wacalls as never);
});

describe("the dialer respects those who asked not to be disturbed", () => {
  async function dial() {
    const { POST } = await import("@/app/api/v1/voice/calls/route");
    return POST(
      new Request("http://x/api/v1/voice/calls", {
        method: "POST",
        body: JSON.stringify({ contactId: CONTACT }),
      }),
    );
  }

  const SESSION_PAIRED = {
    data: { id: "canal-de-voz", wacalls_session_id: "sessao-up" },
    error: null,
  };

  it("positive control: normal contact receives the call", async () => {
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: {
        id: CONTACT,
        phone_number: "5511900000000",
        name: "Fulano",
        is_blocked: false,
        is_anonymized: false,
      },
      error: null,
    };
    responses["voice_calls"] = { data: { id: CALL }, error: null };
    const response = await dial();
    expect(response.status).toBe(201);
    expect(wacalls.startCall).toHaveBeenCalledTimes(1);

    expect(inseridas.find((i) => i.tabela === "voice_calls")?.linha.owner_user_id).toBe(EU);
  });

  it("Contact who told STOP does not receive a call", async () => {
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: {
        id: CONTACT,
        phone_number: "5511900000000",
        name: "Fulano",
        is_blocked: true,
        is_anonymized: false,
      },
      error: null,
    };
    const response = await dial();
    expect(response.status).toBe(403);

    expect(wacalls.startCall).not.toHaveBeenCalled();
    expect(inseridas).toEqual([]);
  });

  it("contact marked as personal does not receive calls (spec 21)", async () => {
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: {
        id: CONTACT,
        phone_number: "5511900000000",
        name: "Mãe",
        is_blocked: false,
        is_personal: true,
        is_anonymized: false,
      },
      error: null,
    };
    const response = await dial();
    expect(response.status).toBe(403);
    expect((await body(response)).error).toMatchObject({ message: "Contact marked as personal." });
    expect(wacalls.startCall).not.toHaveBeenCalled();
    expect(inseridas).toEqual([]);
  });

  it("anonymized contact does not receive calls", async () => {
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: {
        id: CONTACT,
        phone_number: "5511900000000",
        name: "Cliente Anonimizado #1",
        is_blocked: false,
        is_anonymized: true,
      },
      error: null,
    };
    const response = await dial();
    expect(response.status).toBe(422);
    expect((await body(response)).error).toMatchObject({ code: "contact_anonymized" });
    expect(wacalls.startCall).not.toHaveBeenCalled();
  });
});

describe("event bridge writes the call before the route — and the route completes instead of declining", () => {
  const SESSION_PAIRED = {
    data: { id: "canal-de-voz", wacalls_session_id: "sessao-up" },
    error: null,
  };

  async function dial() {
    const { POST } = await import("@/app/api/v1/voice/calls/route");
    return POST(
      new Request("http://x/api/v1/voice/calls", {
        method: "POST",
        body: JSON.stringify({ contactId: CONTACT }),
        headers: { "content-type": "application/json" },
      }),
    );
  }

  beforeEach(() => {
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: { id: CONTACT, phone_number: "5511900000000", name: "Fulano", is_blocked: false, is_anonymized: false },
      error: null,
    };
  });

  it("duplicate key becomes reconciliation: 201 with bridge line, direction and owner corrected, status intact", async () => {
    let time = 0;
    responses["voice_calls"] = () =>
      time++ === 0
        ? {
            data: null,
            error: {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "voice_calls_organization_id_wacalls_call_id_key"',
            },
          }
        : {
            data: {
              id: CALL,
              status: "ringing",
              owner_user_id: EU,
              created_by: EU,
              direction: "outbound",
              contact_id: CONTACT,
            },
            error: null,
          };

    const response = await dial();
    expect(response.status).toBe(201);
    expect((await body(response)).data).toMatchObject({
      id: CALL,
      callId: "up-1",
      status: "ringing",
      owner_user_id: EU,
      direction: "outbound",
    });
    const write = writes.find((e) => e.tabela === "voice_calls");

    expect(write?.filtros).toEqual([
      ["organization_id", ORG],
      ["wacalls_call_id", "up-1"],
    ]);
    const patch = write?.patch as Record<string, unknown>;
    expect(patch).toMatchObject({
      direction: "outbound",
      created_by: EU,
      owner_user_id: EU,
      contact_id: CONTACT,
    });

    expect(patch).not.toHaveProperty("status");
    const panel = selected.filter((x) => x.tabela === "voice_calls").map((x) => x.colunas);
    expect(panel.length).toBeGreaterThan(0);
    for (const columns of panel) {
      for (const c of ["id", "status", "direction", "owner_user_id", "created_by", "contact_id"]) {
        expect(columns.split(",").map((x) => x.trim()), `faltou ${c} em "${columns}"`).toContain(c);
      }
    }
  });

  it("the number dialed is the one that WhatsApp registered, not the one registered", async () => {


    numberDiscavel.resolver.mockResolvedValueOnce({ digitos: "553198966398", fonte: "whatsapp" });
    responses["contacts"] = {
      data: { id: CONTACT, phone_number: "+5531998966398", name: "Fulano", is_blocked: false, is_anonymized: false },
      error: null,
    };
    responses["voice_calls"] = { data: { id: CALL, status: "starting" }, error: null };

    const response = await dial();
    expect(response.status).toBe(201);
    expect(numberDiscavel.resolver).toHaveBeenCalledWith(expect.anything(), ORG, "+5531998966398");
    expect(wacalls.startCall).toHaveBeenCalledWith("sessao-up", EU, "553198966398");

    expect(inseridas.find((i) => i.tabela === "voice_calls")?.linha.peer_phone).toBe("+5531998966398");
  });

  it("control: another writing error remains an error", async () => {
    responses["voice_calls"] = { data: null, error: { message: "conexão caiu" } };
    const response = await dial();
    expect(response.status).toBe(502);
    expect(writes.filter((e) => e.tabela === "voice_calls")).toEqual([]);
  });
});

describe("the paired number whose socket with WhatsApp dropped", () => {
  const SOCKET_CAIDO = new Error(
    'wacalls_500: {"error":"usync devices: failed to send usync query: websocket not connected"}\n',
  );
  const SESSION_PAIRED = {
    data: { id: "canal-de-voz", wacalls_session_id: "sessao-up" },
    error: null,
  };

  async function dial() {
    const { POST } = await import("@/app/api/v1/voice/calls/route");
    return POST(
      new Request("http://x/api/v1/voice/calls", {
        method: "POST",
        body: JSON.stringify({ contactId: CONTACT }),
        headers: { "content-type": "application/json" },
      }),
    );
  }

  beforeEach(() => {
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: { id: CONTACT, phone_number: "5511900000000", name: "Fulano", is_blocked: false, is_anonymized: false },
      error: null,
    };
  });

  it("responds 503 with Retry-After, own code and guidance — not the generic 502", async () => {
    wacalls.startCall.mockRejectedValueOnce(SOCKET_CAIDO);

    const response = await dial();
    expect(response.status).toBe(503);


    expect(response.headers.get("Retry-After")).toBe("3");
    const error = (await body(response)).error as { code: string; message: string };
    expect(error.code).toBe("wacalls_not_connected");
    expect(error.message).toContain("The voice number is disconnected from WhatsApp right now.");
    expect(error.message).not.toBe("Couldn't complete the call. Try again in a moment.");

    expect(inseridas.filter((i) => i.tabela === "voice_calls")).toEqual([]);
  });

  it("control: other upstream refusal continues 502 without Retry-After", async () => {
    wacalls.startCall.mockRejectedValueOnce(new Error("wacalls_429: max concurrent calls"));

    const response = await dial();
    expect(response.status).toBe(502);
    expect(response.headers.get("Retry-After")).toBeNull();
    expect((await body(response)).error).toMatchObject({ code: "wacalls_error" });
  });
});

describe("the dialer requires the organization's consent", () => {
  const SESSION_PAIRED = {
    data: { id: "canal-de-voz", wacalls_session_id: "sessao-up" },
    error: null,
  };

  async function dial() {
    const { POST } = await import("@/app/api/v1/voice/calls/route");
    return POST(
      new Request("http://x/api/v1/voice/calls", {
        method: "POST",
        body: JSON.stringify({ contactId: CONTACT }),
        headers: { "content-type": "application/json" },
      }),
    );
  }

  it("organization that you never chose doesn't call, and nothing comes to the phone", async () => {


    responses["org_voice_calls"] = { data: null, error: null };
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: { id: CONTACT, phone_number: "5511900000000", name: "Fulano", is_blocked: false, is_anonymized: false },
      error: null,
    };

    const response = await dial();
    expect(response.status).toBe(422);
    expect((await body(response)).error).toMatchObject({ code: "voice_desligada_na_organizacao" });
    expect(wacalls.startCall, "discou sem a organização ter ligado a chamada de voz").not.toHaveBeenCalled();
    expect(inseridas).toEqual([]);
  });

  it("organization that TURNED OFF does not call", async () => {
    responses["org_voice_calls"] = { data: { enabled: false, risco_aceito_em: null }, error: null };
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: { id: CONTACT, phone_number: "5511900000000", name: "Fulano", is_blocked: false, is_anonymized: false },
      error: null,
    };

    const response = await dial();
    expect(response.status).toBe(422);
    expect(wacalls.startCall).not.toHaveBeenCalled();
  });

  it("reading that doesn't come back refuses with 503, and DOES NOT state that it is off", async () => {
    responses["org_voice_calls"] = { data: null, error: { message: "conexão caiu" } };
    responses["channel_sessions"] = SESSION_PAIRED;
    responses["contacts"] = {
      data: { id: CONTACT, phone_number: "5511900000000", name: "Fulano", is_blocked: false, is_anonymized: false },
      error: null,
    };

    const response = await dial();
    expect(response.status).toBe(503);
    expect((await body(response)).error).toMatchObject({ code: "voice_estado_indeterminado" });
    expect(wacalls.startCall).not.toHaveBeenCalled();
  });
});

describe("refuse incoming call: SIP and WaCalls", () => {
  async function refuse() {
    const { POST } = await import("@/app/api/v1/voice/calls/[id]/reject/route");
    return POST(new Request("http://x", { method: "POST" }), { params: Promise.resolve({ id: CALL }) });
  }


  function sequence(...rs: Answer[]) {
    let i = 0;
    responses["voice_calls"] = () => rs[Math.min(i++, rs.length - 1)]!;
  }

  it("SIP ringing, installation WITHOUT WaCalls: closes as refused, only if it is still ringing, without calling WaCalls", async () => {


    vi.mocked(getWacallsClient).mockReturnValue(null as never);
    sequence(
      { data: { provider: "sip", contact_id: CONTACT }, error: null },
      { data: [{ id: CALL }], error: null },
    );
    const response = await refuse();

    expect(response.status).toBe(200);
    expect(wacalls.rejectCall).not.toHaveBeenCalled();
    const write = writes.find((e) => e.tabela === "voice_calls");
    expect(write?.patch).toMatchObject({ status: "ended", end_reason: "declined" });
    expect(write?.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["id", CALL],
        ["provider", "sip"],
        ["status", ["starting", "ringing"]],
      ]),
    );
  });

  it("SIP that someone has already answered: 409, not 200", async () => {
    sequence(
      { data: { provider: "sip", contact_id: CONTACT }, error: null },
      { data: [], error: null },
      { data: { status: "connected" }, error: null },
    );
    const response = await refuse();
    expect(response.status).toBe(409);
    expect((await body(response)).error).toMatchObject({ code: "state_conflict" });
  });

  it("SIP that has already ended (ghost closed by cron, another tab): 200 without auditing refusal", async () => {
    const { audit } = await import("@/lib/audit");
    sequence(
      { data: { provider: "sip", contact_id: CONTACT }, error: null },
      { data: [], error: null },
      { data: { status: "ended" }, error: null },
    );
    const response = await refuse();
    expect(response.status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
  });

  it("control: WaCalls call continues to be declined on WaCalls", async () => {
    sequence(
      { data: { provider: "wacalls", contact_id: CONTACT }, error: null },
      callInDatabase({ status: "ringing", owner_user_id: null, created_by: null }),
    );
    const response = await refuse();
    expect(response.status).toBe(200);
    expect(wacalls.rejectCall).toHaveBeenCalledWith("sessao-up", "up-1");
  });
});

describe("only those on the line hang up", () => {
  async function turn() {
    const { DELETE } = await import("@/app/api/v1/voice/calls/[id]/route");
    return DELETE(new Request("http://x", { method: "DELETE" }), {
      params: Promise.resolve({ id: CALL }),
    });
  }

  it("positive control: whoever is on the line hangs up", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: EU });
    const response = await turn();
    expect(response.status).toBe(204);
    expect(wacalls.endCall).toHaveBeenCalledTimes(1);
  });

  it("call that has ALREADY ended: 204 without asking the voice service and without recording false termination", async () => {
    const { audit } = await import("@/lib/audit");
    responses["voice_calls"] = callInDatabase({ owner_user_id: EU, status: "ended" });
    const response = await turn();
    expect(response.status).toBe(204);
    expect(wacalls.endCall).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("colleague from the same organization DOES NOT drop someone else's call", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: COLLEAGUE, created_by: COLLEAGUE });
    const response = await turn();
    expect(response.status).toBe(403);
    expect((await body(response)).error).toMatchObject({ code: "voice_call_not_yours" });

    expect(wacalls.endCall).not.toHaveBeenCalled();
  });

  it("incoming call that no one took over is no one's to hang up", async () => {
    responses["voice_calls"] = callInDatabase({
      owner_user_id: null,
      created_by: null,
      status: "ringing",
    });
    const response = await turn();
    expect(response.status).toBe(403);
    expect(wacalls.endCall).not.toHaveBeenCalled();
  });

  it("SDP switching writes the tab to audit — the question 'how many tabs opened audio?' have an answer", async () => {
    const { audit } = await import("@/lib/audit");
    responses["voice_calls"] = callInDatabase({ owner_user_id: EU });
    const { POST } = await import("@/app/api/v1/voice/calls/[id]/webrtc/route");
    const tab = "66666666-6666-4666-8666-666666666666";
    const response = await POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ sdpOffer: "v=0", aba: tab }) }),
      { params: Promise.resolve({ id: CALL }) },
    );
    expect(response.status).toBe(200);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "voice.call_media_attached", metadata: expect.objectContaining({ aba: tab }) }),
    );
  });

  it("tab that is not uuid is refused before talking to voice service", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: EU });
    const { POST } = await import("@/app/api/v1/voice/calls/[id]/webrtc/route");
    const response = await POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ sdpOffer: "v=0", aba: "<script>" }) }),
      { params: Promise.resolve({ id: CALL }) },
    );
    expect(response.status).toBe(400);
    expect(wacalls.exchangeWebrtc).not.toHaveBeenCalled();
  });

  it("the audio of another person's call does not open in a colleague's browser", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: COLLEAGUE, created_by: COLLEAGUE });
    const { POST } = await import("@/app/api/v1/voice/calls/[id]/webrtc/route");
    const response = await POST(
      new Request("http://x", { method: "POST", body: JSON.stringify({ sdpOffer: "v=0" }) }),
      { params: Promise.resolve({ id: CALL }) },
    );
    expect(response.status).toBe(403);
    expect(wacalls.exchangeWebrtc).not.toHaveBeenCalled();
  });
});

describe("whoever loses the race to answer hears this, not 'connected'", () => {
  async function answerLocal() {
    const { POST } = await import("@/app/api/v1/voice/calls/[id]/accept/route");
    return POST(new Request("http://x", { method: "POST" }), {
      params: Promise.resolve({ id: CALL }),
    });
  }

  it("positive control: whoever responds first connects and becomes the owner", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: null, status: "ringing" });
    const response = await answerLocal();
    expect(response.status).toBe(200);
    expect(wacalls.acceptCall).toHaveBeenCalledTimes(1);
    expect(writes.find((e) => e.tabela === "voice_calls")?.patch).toEqual({ owner_user_id: EU });
  });

  it("409 from upstream becomes refusal, not success", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: null, status: "ringing" });
    wacalls.acceptCall.mockRejectedValueOnce(new Error("wacalls_409: call already claimed"));
    const response = await answerLocal();
    expect(response.status).toBe(409);
    expect((await body(response)).error).toMatchObject({ code: "voice_call_taken" });
  });

  it("call that someone else has already answered does not reach the upstream", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: COLLEAGUE, status: "connected" });
    const response = await answerLocal();
    expect(response.status).toBe(409);
    expect(wacalls.acceptCall).not.toHaveBeenCalled();
  });

  it("answering again the SAME call that is already mine remains idempotent", async () => {
    responses["voice_calls"] = callInDatabase({ owner_user_id: EU, status: "connected" });
    const response = await answerLocal();
    expect(response.status).toBe(200);
    expect(wacalls.acceptCall).not.toHaveBeenCalled();
  });
});

describe("query error is not 'never called'", () => {
  async function history() {
    const { GET } = await import("@/app/api/v1/voice/calls/history/route");
    return GET(new Request("http://x/api/v1/voice/calls/history"));
  }

  it("positive control: no error, returns the list", async () => {
    responses["voice_calls"] = { data: [{ id: CALL }], error: null };
    const response = await history();
    expect(response.status).toBe(200);
    expect((await body(response)).data).toHaveLength(1);
  });

  it("with ?id=, filter by connection — this is how the panel checks ONE connection", async () => {
    responses["voice_calls"] = { data: [{ id: CALL }], error: null };
    const { GET } = await import("@/app/api/v1/voice/calls/history/route");
    const response = await GET(new Request(`http://x/api/v1/voice/calls/history?id=${CALL}&limit=1`));
    expect(response.status).toBe(200);
    expect(filtersRead).toEqual(
      expect.arrayContaining([
        { tabela: "voice_calls", coluna: "organization_id", valor: ORG },
        { tabela: "voice_calls", coluna: "id", valor: CALL },
      ]),
    );
  });

  it("?id= which is not uuid is 400, without consulting", async () => {
    const { GET } = await import("@/app/api/v1/voice/calls/history/route");
    const response = await GET(new Request("http://x/api/v1/voice/calls/history?id=1%20or%201=1"));
    expect(response.status).toBe(400);
    expect(filtersRead).toEqual([]);
  });

  it("query failure responds error, not empty list", async () => {
    responses["voice_calls"] = { data: null, error: { message: "conexão caiu" } };
    const response = await history();
    expect(response.status).toBe(500);

    expect((await body(response)).data).toBeUndefined();
  });
});

describe("canClose — the rule, isolated", () => {
  const base: VoiceCallWithSession = {
    id: CALL,
    wacallsCallId: "up-1",
    wacallsSessionId: "s",
    status: "connected",
    contactId: CONTACT,
    ownerUserId: null,
    createdBy: null,
  };

  it("whoever is on the line can; no one else", () => {
    expect(podeEncerrar({ ...base, ownerUserId: EU }, EU)).toBe(true);
    expect(podeEncerrar({ ...base, ownerUserId: EU }, COLLEAGUE)).toBe(false);

    expect(podeEncerrar({ ...base, ownerUserId: COLLEAGUE, createdBy: EU }, EU)).toBe(false);
  });

  it("without an owner, whoever dialed through the CRM is still on the line", () => {
    expect(podeEncerrar({ ...base, createdBy: EU }, EU)).toBe(true);
    expect(podeEncerrar({ ...base, createdBy: COLLEAGUE }, EU)).toBe(false);
  });

  it("Nobody's call is not everyone's", () => {
    expect(podeEncerrar(base, EU)).toBe(false);
    expect(podeEncerrar(base, COLLEAGUE)).toBe(false);
  });
});
