import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { emitirEstado } from "@/lib/agenda/google/estado";
import { assinarVinculo, NOME_DO_VINCULO } from "@/lib/agenda/google/vinculo";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: vi.fn(() => true) }));


vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: vi.fn(async () => "\\xdeadbeef") }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const SECRET = "um-segredo-de-instalacao-bem-comprido";

process.env.INTERNAL_SECRET = SECRET;
process.env.NEXT_PUBLIC_APP_URL = "https://crm.exemplo";
process.env.GOOGLE_CALENDAR_CLIENT_ID = "123.apps.googleusercontent.com";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "GOCSPX-segredo";

const SCOPES = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";

let lastNonce = "";

function stateValido(authSessionId?: string): string {
  lastNonce = `nonce-de-teste-${noncesRecorded.length}-${Math.random().toString(36).slice(2)}`;
  return emitirEstado(
    { organizationId: ORG, userId: ANA, authSessionId },
    { segredo: SECRET, agora: new Date(), nonce: lastNonce },
  );
}

function order(
  query: Record<string, string>,
  bond: "casa" | "ausente" | "de-outro" = "casa",
): NextRequest {
  const u = new URL("https://crm.exemplo/api/v1/agenda/google/callback");
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  const req = new NextRequest(u);
  if (bond === "casa" && lastNonce) {
    req.cookies.set(NOME_DO_VINCULO, assinarVinculo(lastNonce, SECRET));
  } else if (bond === "de-outro") {
    req.cookies.set(NOME_DO_VINCULO, assinarVinculo("nonce-de-outra-pessoa", SECRET));
  }
  return req;
}


let upsertReceived: Record<string, unknown> | null = null;

let calendarReceived: Record<string, unknown> | null = null;

let rowExisting: Record<string, unknown> | null = null;

let errorOfNonce: { code: string; message: string } | null = null;
let noncesRecorded: string[] = [];
let optionsOfUpsert: Record<string, unknown> | null = null;
let errorOfUpsert: { message: string } | null = null;

function answerHttp(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function googleAnsweringWell() {
  vi.mocked(fetch)
    .mockResolvedValueOnce(
      answerHttp({ access_token: "ya29.novo", refresh_token: "1//r", expires_in: 3599, scope: SCOPES, token_type: "Bearer" }),
    )
    .mockResolvedValueOnce(answerHttp({ id: "ana@clinica.com.br", timeZone: "America/Sao_Paulo" }));
}

beforeEach(() => {
  upsertReceived = null;
  calendarReceived = null;
  optionsOfUpsert = null;
  rowExisting = null;
  errorOfNonce = null;
  noncesRecorded = [];
  errorOfUpsert = null;
  vi.stubGlobal("fetch", vi.fn());
  vi.mocked(encryptWebhookSecret).mockResolvedValue("\\xdeadbeef");
  vi.mocked(audit).mockClear();


  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        noncesRecorded.push(String(row.nonce));
        return { error: errorOfNonce };
      },
      select: () => {
        const chain = {
          eq: () => chain,
          maybeSingle: async () => ({ data: rowExisting }),
        };
        return chain;
      },
      upsert: (row: Record<string, unknown>, options?: Record<string, unknown>) => {
        if (table === "calendar_connection_calendars") {
          calendarReceived = row;
          return Promise.resolve({ error: null });
        }
        upsertReceived = row;
        optionsOfUpsert = options ?? null;

        const result = { data: errorOfUpsert ? null : { id: "conexao-1" }, error: errorOfUpsert };
        return {
          select: () => ({ single: () => Promise.resolve(result) }),
          then: (r: (v: unknown) => void) => r(result),
        };
      },
    }),
  } as unknown as ReturnType<typeof createAdminClient>);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function call(
  query: Record<string, string>,
  bond: "casa" | "ausente" | "de-outro" = "casa",
) {
  const { GET } = await import("@/app/api/v1/agenda/google/callback/route");
  return GET(order(query, bond));
}

async function destination(res: Response): Promise<string> {
  const body = await res.clone().text();
  const m = /location\.replace\((["'])(.*?)\1\)/.exec(body);
  return m?.[2] ?? res.headers.get("location") ?? "";
}

describe("GET /api/v1/agenda/google/callback", () => {
  it("records the connection and comes back saying that it connected", async () => {
    googleAnsweringWell();
    const res = await call({ code: "o-codigo", state: stateValido() });

    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?ok=agenda_conectada");
    expect(upsertReceived).toMatchObject({
      organization_id: ORG,
      user_id: ANA,
      provider: "google_calendar",
      account_email: "ana@clinica.com.br",
      status: "healthy",
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "agenda.google.conexao_concluida" }));
  });

  it("REGISTER THE PRIMARY CALENDAR — without it the connection exists and nothing synchronizes", async () => {
    googleAnsweringWell();
    await call({ code: "o-codigo", state: stateValido() });

    expect(calendarReceived).toMatchObject({
      organization_id: ORG,
      connection_id: "conexao-1",
      external_calendar_id: "ana@clinica.com.br",
      is_primary: true,
    });


    expect(calendarReceived).toHaveProperty("time_zone");
  });

  it("the org and the person come from the SIGNED state, never from the query", async () => {


    googleAnsweringWell();
    await call({
      code: "c",
      state: stateValido(),
      organization_id: "99999999-9999-4999-8999-999999999999",
      user_id: "88888888-8888-4888-8888-888888888888",
    });
    expect(upsertReceived).toMatchObject({ organization_id: ORG, user_id: ANA });
  });

  it("the token will be ENCRYPTED — never in the clear", async () => {
    googleAnsweringWell();
    await call({ code: "c", state: stateValido() });
    expect(encryptWebhookSecret).toHaveBeenCalledWith(expect.anything(), "ya29.novo");
    expect(encryptWebhookSecret).toHaveBeenCalledWith(expect.anything(), "1//r");
    expect(JSON.stringify(upsertReceived)).not.toContain("ya29.novo");
    expect(JSON.stringify(upsertReceived)).not.toContain("1//r");
  });

  it("the ENCRYPTED refresh_token arrives on the line — without it the connection dies within an hour", async () => {
    googleAnsweringWell();
    vi.mocked(encryptWebhookSecret).mockImplementation(async (admin, text) =>
      text === "1//r" ? "\\xREFRESH" : "\\xACCESS",
    );
    await call({ code: "c", state: stateValido() });

    expect(upsertReceived).toMatchObject({
      oauth_access_token_encrypted: "\\xACCESS",
      oauth_refresh_token_encrypted: "\\xREFRESH",
    });
    expect(upsertReceived?.account_email).toBe("ana@clinica.com.br");
  });

  it("the recorded expiration is what Google said, not a guess", async () => {
    vi.setSystemTime(new Date("2026-08-26T12:00:00.000Z"));
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        answerHttp({ access_token: "ya29.novo", refresh_token: "1//r", expires_in: 3599, scope: SCOPES, token_type: "Bearer" }),
      )
      .mockResolvedValueOnce(answerHttp({ id: "ana@clinica.com.br", timeZone: "America/Sao_Paulo" }));
    await call({ code: "c", state: stateValido() });

    expect(upsertReceived?.token_expires_at).toBe("2026-08-26T12:59:59.000Z");
    vi.useRealTimers();
  });

  it("the upsert key separates PEOPLE — two agendas do not become one", async () => {
    googleAnsweringWell();
    await call({ code: "c", state: stateValido() });

    const key = String(optionsOfUpsert?.onConflict ?? "");
    for (const column of ["organization_id", "user_id", "provider", "account_email"]) {
      expect(key.split(",").map((c) => c.trim())).toContain(column);
    }
  });

  it("without a renewal key and without one saved, REFUSE — dead connection is not born healthy", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        answerHttp({ access_token: "ya29.x", expires_in: 3599, scope: SCOPES, token_type: "Bearer" }),
      )
      .mockResolvedValueOnce(answerHttp({ id: "ana@clinica.com.br", timeZone: "America/Sao_Paulo" }));

    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=sem_token_de_renovacao");
    expect(upsertReceived).toBeNull();
  });

  it("reconnection WITHOUT a new key preserves the saved one — omit the column, never send null", async () => {
    rowExisting = { oauth_refresh_token_encrypted: "\\xJAGUARDADO" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        answerHttp({ access_token: "ya29.x", expires_in: 3599, scope: SCOPES, token_type: "Bearer" }),
      )
      .mockResolvedValueOnce(answerHttp({ id: "ana@clinica.com.br", timeZone: "America/Sao_Paulo" }));

    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?ok=agenda_conectada");
    expect(upsertReceived).not.toHaveProperty("oauth_refresh_token_encrypted");


    expect(upsertReceived).toMatchObject({ status: "healthy", account_email: "ana@clinica.com.br" });
  });

  it("NO audit carries tokens — and audit is append-only for five years", async () => {
    googleAnsweringWell();
    await call({ code: "c", state: stateValido() });
    const everything = JSON.stringify(vi.mocked(audit).mock.calls);
    expect(everything).not.toContain("ya29.novo");
    expect(everything).not.toContain("1//r");
    expect(everything).not.toContain("o-codigo");


    expect(everything).toContain("agenda.google.conexao_concluida");
  });

  it("Whoever clicked Cancel returns without an error in the log — it’s not a failure, it’s a withdrawal", async () => {
    const res = await call({ error: "access_denied", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=conexao_cancelada");
    expect(audit).not.toHaveBeenCalled();
  });

  it("ANOTHER person's state does not record — signature is not identity", async () => {
    googleAnsweringWell();

    const res = await call({ code: "c", state: stateValido() }, "de-outro");
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=retorno_nao_verificavel");
    expect(upsertReceived).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "agenda.google.conexao_falhou",
        metadata: expect.objectContaining({ reason: "vinculo_ausente_ou_nao_confere" }),
      }),
    );
  });

  it("without any connection, it also doesn't record, and the destination is the SAME", async () => {
    googleAnsweringWell();

    const res = await call({ code: "c", state: stateValido() }, "ausente");
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=retorno_nao_verificavel");
    expect(upsertReceived).toBeNull();
  });

  it("the same state is NOT valid twice — the nonce is burned on the first use", async () => {
    googleAnsweringWell();
    errorOfNonce = { code: "23505", message: "duplicate key value" };

    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=retorno_nao_verificavel");
    expect(upsertReceived).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ reason: "state_reutilizado" }) }),
    );
  });

  it("the burning comes BEFORE the code change — otherwise the `code` is wasted for nothing", async () => {
    errorOfNonce = { code: "23505", message: "duplicate key value" };
    await call({ code: "c", state: stateValido() });
    expect(fetch).not.toHaveBeenCalled();


    expect(noncesRecorded).toHaveLength(1);
  });

  it("nonce unavailable for OTHER reason also refuses — fail closed", async () => {
    googleAnsweringWell();
    errorOfNonce = { code: "08006", message: "connection failure" };
    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=retorno_nao_verificavel");
    expect(upsertReceived).toBeNull();
  });

  it("invalid state gives just ONE reason — distinguishing it in the URL would help an attacker", async () => {
    const res = await call({ code: "c", state: "forjado.zzz" });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=retorno_nao_verificavel");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "agenda.google.conexao_falhou" }),
    );
    expect(upsertReceived).toBeNull();
  });

  it("unchecked scope does NOT become a healthy connection", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      answerHttp({
        access_token: "ya29.x",
        expires_in: 3599,
        scope: "https://www.googleapis.com/auth/calendar.readonly",
        token_type: "Bearer",
      }),
    );
    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=permissao_incompleta");
    expect(upsertReceived).toBeNull();
  });

  it("without active encryption key, REFUSE — and refusal does not name any partner", async () => {
    googleAnsweringWell();
    vi.mocked(encryptWebhookSecret).mockResolvedValue(null);
    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=cifra_indisponivel");
    expect((await destination(res)).toLowerCase()).not.toContain("nuvemshop");
    expect(upsertReceived).toBeNull();
  });

  it("Google refusing to change the code does not turn 500", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(answerHttp({ error: "invalid_grant" }, 400));
    const res = await call({ code: "usado-duas-vezes", state: stateValido() });
    expect(res.status).toBe(200);
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=troca_de_codigo_falhou");
  });

  it("failed to record comes back with reason, instead of saying it connected", async () => {
    googleAnsweringWell();
    errorOfUpsert = { message: "duplicate key" };
    const res = await call({ code: "c", state: stateValido() });
    expect(await destination(res)).toBe("https://crm.exemplo/app/agenda?erro=nao_consegui_guardar");
    expect(audit).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "agenda.google.conexao_concluida" }),
    );
  });

  it("NO endpoints are JSON and none are 500", async () => {
    const cases: Array<Record<string, string>> = [
      { error: "access_denied", state: stateValido() },
      { code: "c", state: "lixo" },
      { state: stateValido() },
    ];
    for (const q of cases) {
      const res = await call(q);
      expect(res.status).toBe(200);
      expect(await destination(res)).toContain("/app/agenda?");
    }
  });
});

const { callbackAllowed } = vi.hoisted(() => ({ callbackAllowed: vi.fn(async () => true) }));
vi.mock("@/lib/impersonate/support", () => ({ supportCallbackWriteAllowed: callbackAllowed }));
it("restricted support refuses callback before exchanging code or recording connection", async () => {
  callbackAllowed.mockResolvedValueOnce(false);
  googleAnsweringWell();
  const res = await call({ code: "o-codigo", state: stateValido() });
  expect(await destination(res)).toContain("erro=retorno_nao_verificavel");
  expect(upsertReceived).toBeNull();
});

 it("audit receives actor and session state validated without JWT cookie", async () => {
  googleAnsweringWell();
  const session = "33333333-3333-4333-8333-333333333333";
  const { GET } = await import("@/app/api/v1/agenda/google/callback/route");
  await GET(order({ state: stateValido(session), code: "legitimo" }));
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "agenda.google.conexao_concluida", actorUserId: ANA, actorAuthSessionId: session, organizationId: ORG }));
 });
