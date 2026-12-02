import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { classificarErroDoGoogle, estadoDaConexaoApos } from "@/lib/agenda/google/erros";
import { audit } from "@/lib/audit";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: vi.fn(() => true) }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(async () => "\\xNOVO"),
  decryptWebhookSecret: vi.fn(async () => "1//refresh-guardado"),
}));



const ENVIRONMENT = {
  GOOGLE_CALENDAR_CLIENT_ID: "123.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GOCSPX-segredo",
  NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
};

async function loadRoute() {
  vi.resetModules();
  for (const [k, v] of Object.entries(ENVIRONMENT)) process.env[k] = v;
  return import("@/app/api/v1/cron/agenda-google-refresh/route");
}

const NOW = new Date("2026-08-26T12:00:00.000Z");


const REFUSAL_WITH_DESCRIPTION = "invalid_grant: Token has been expired or revoked.";

let updates: Array<{ id: string; campos: Record<string, unknown> }> = [];
let rows: Array<Record<string, unknown>> = [];
let links: Record<string, unknown>[] = [{ organization_id: "org-1", user_id: "user-1", revoked_at: null }];

function admin() {
  return {
    from: (table: string) => {
      if (table === "user_organizations") {
        const c: Record<string, unknown> = {
          select: () => c,
          in: () => c,
          then: (r: (v: unknown) => void) => r({ data: links, error: null }),
        };
        return c;
      }
      const query = {
        select: () => query,
        in: () => query,
        not: () => query,
        lte: () => query,
        order: () => query,
        limit: async () => ({ data: rows, error: null }),
        update: (fields: Record<string, unknown>) => ({
          eq: async (column: string, id: string) => {
            updates.push({ id, campos: fields });
            return { error: null };
          },
        }),
      };
      return query;
    },
  } as never;
}

function connection(overwrites: Record<string, unknown> = {}) {
  return {
    id: "conn-1",
    organization_id: "org-1",
    user_id: "user-1",
    account_email: "ana@clinica.com.br",
    status: "healthy",
    token_expires_at: "2026-08-26T12:05:00.000Z",
    oauth_access_token_encrypted: "\\xVELHO",
    oauth_refresh_token_encrypted: "\\xREFRESH",
    scopes: ["https://www.googleapis.com/auth/calendar.events"],
    ...overwrites,
  };
}

function answerHttp(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  updates = [];
  rows = [];
  links = [{ organization_id: "org-1", user_id: "user-1", revoked_at: null }];
  vi.stubGlobal("fetch", vi.fn());
  vi.mocked(audit).mockClear();
  vi.mocked(decryptWebhookSecret).mockResolvedValue("1//refresh-guardado");
  vi.mocked(encryptWebhookSecret).mockResolvedValue("\\xNOVO");
});
afterEach(() => vi.unstubAllGlobals());

describe("classifyErroDoGoogle — `invalid_grant` with description", () => {
  it("refusal to renew with `error_description` requests RECONNECT", () => {
    const c = classificarErroDoGoogle({ error: REFUSAL_WITH_DESCRIPTION }, "token");
    expect(c.desfecho).toBe("reautenticar");


    expect(estadoDaConexaoApos(c.desfecho)).toBe("token_expired");

    expect(c.mensagem).toContain("the Google calendar lost authorization — it needs reconnecting");
    expect(c.mensagem).toContain("invalid_grant");
  });

  it("without description, and with the tab without text, the SAME outcome — no regression", () => {


    expect(classificarErroDoGoogle({ error: "invalid_grant" }, "token").desfecho).toBe("reautenticar");
    expect(classificarErroDoGoogle({ error: "invalid_grant:" }, "token").desfecho).toBe("reautenticar");
    expect(classificarErroDoGoogle({ error: "invalid_grant: " }, "token").desfecho).toBe("reautenticar");

    expect(classificarErroDoGoogle({ code: 400, error: REFUSAL_WITH_DESCRIPTION }, "token").desfecho).toBe(
      "reautenticar",
    );
  });

  it("code embedded in another word DOES NOT match — the prefix must end in a separator", () => {


    const c = classificarErroDoGoogle({ error: "invalid_grantante: texto livre" }, "token");
    expect(c.desfecho).toBe("transitorio");
    expect(c.desfecho).not.toBe("reautenticar");
  });

  it("Wrong OAuth app with description remains PERMANENT — reconnecting doesn't fix it", () => {
    expect(classificarErroDoGoogle({ error: "invalid_client: Client secret not found." }, "token").desfecho).toBe(
      "permanente",
    );
  });

  it("network error continues TRANSIENT — no one is told to reconnect due to a timeout", () => {


    for (const error of [
      { code: "ECONNRESET" },
      { code: "ETIMEDOUT" },

      { error: "no response from Google: fetch failed" },
      { error: "HTTP 400 with unreadable body" },
    ]) {
      const c = classificarErroDoGoogle(error, "token");
      expect(c.desfecho).toBe("transitorio");
      expect(estadoDaConexaoApos(c.desfecho)).toBeNull();
    }
  });

  it("refuses WITHOUT recognized reason: status decides — HTTP 400 is `permanente`, no status is `transitorio` (#2393)", () => {


    const withStatus = classificarErroDoGoogle({ error: "algo_desconhecido", status: 400 }, "token");
    expect(withStatus.desfecho).toBe("permanente");
    expect(estadoDaConexaoApos(withStatus.desfecho)).toBe("error");
    expect(withStatus.mensagem).toContain("HTTP 400");

    const withoutStatus = classificarErroDoGoogle({ error: "no response from Google: fetch failed" }, "token");
    expect(withoutStatus.desfecho).toBe("transitorio");
    expect(estadoDaConexaoApos(withoutStatus.desfecho)).toBeNull();
    expect(withoutStatus.mensagem).toContain("without a reply");
  });
});

describe("agenda-google-refresh — the round that needs to ESCALE to reconnect", () => {
  it("`invalid_grant` with description writes `token_expired` and counts `reautenticar: 1`", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(
      answerHttp(
        { error: "invalid_grant", error_description: "Token has been expired or revoked." },
        400,
      ),
    );

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadRoute();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });


    expect(summary).toMatchObject({ examinadas: 1, renovadas: 0, reautenticar: 1, falhas: 0 });
    expect(updates[0]?.campos).toMatchObject({ status: "token_expired" });
    expect(String(updates[0]?.campos.last_sync_error)).toContain("the Google calendar lost authorization — it needs reconnecting");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "agenda.google.renovacao_executada",
        metadata: expect.objectContaining({ reautenticar: 1 }),
      }),
    );
  });

  it("NETWORK failure does not downgrade the connection: just `falhas`, without writing anything", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockRejectedValue(new Error("fetch failed"));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadRoute();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary).toMatchObject({ examinadas: 1, renovadas: 0, reautenticar: 0, falhas: 1 });


    expect(updates).toEqual([]);
  });

  it("refusal WITHOUT description also escalates — the case that already worked does not regress", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answerHttp({ error: "invalid_grant" }, 400));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadRoute();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary).toMatchObject({ reautenticar: 1, falhas: 0 });
    expect(updates[0]?.campos).toMatchObject({ status: "token_expired" });
  });

  it("refuse 400 WITHOUT recognized reason becomes `error`, and the sentence says HTTP 400 (#2393)", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answerHttp({ error: "algo_desconhecido" }, 400));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadRoute();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary).toMatchObject({ renovadas: 0, reautenticar: 0, falhas: 1 });
    expect(updates[0]?.campos).toMatchObject({ status: "error" });
    const phrase = String(updates[0]?.campos.last_sync_error);
    expect(phrase).toContain("HTTP 400");
    expect(phrase).not.toContain("without a reply");
  });
});

describe("agenda-google-refresh — the right status for every Google response (#2393)", () => {

  const bodyCut = {
    ok: true,
    status: 200,
    json: async () => {
      throw new TypeError("terminated");
    },
  } as unknown as Response;

  it.each([
    ["400 invalid_grant pede reconectar", answerHttp({ error: "invalid_grant" }, 400), "token_expired"],
    ["401 sem motivo pede reconectar", answerHttp({}, 401), "token_expired"],
    ["429 recua", answerHttp({}, 429), "rate_limited"],
    ["503 é passageiro: não mexe na conexão", answerHttp({}, 503), null],
    ["200 com o corpo cortado é rede: não mexe na conexão", bodyCut, null],
    ["200 sem access_token não é recusa: não mexe na conexão", answerHttp({}, 200), null],
  ] as const)("%s", async (name, answer, state) => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answer);

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadRoute();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary).toMatchObject({ examinadas: 1, renovadas: 0 });
    if (state === null) expect(updates).toEqual([]);
    else expect(updates[0]?.campos).toMatchObject({ status: state });
  });
});
