import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

async function loadWorker(overwrites: Record<string, string> = {}) {
  vi.resetModules();
  for (const [k, v] of Object.entries({ ...ENVIRONMENT, ...overwrites })) process.env[k] = v;
  return import("@/app/api/v1/cron/agenda-google-refresh/route");
}

const NOW = new Date("2026-08-26T12:00:00.000Z");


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

describe("renovarAgendasDoGoogle", () => {
  it("THOSE WHO LEFT THE COMPANY no longer have their schedule renewed", async () => {
    rows = [connection()];
    links = [{ organization_id: "org-1", user_id: "user-1", revoked_at: "2026-08-01T00:00:00.000Z" }];

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const r = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(r.examinadas).toBe(0);
    expect(updates).toEqual([]);
  });

  it("CONTROL: without the link confirmed, NOTHING is renewed — failure closed", async () => {


    rows = [connection()];
    links = [];

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const r = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(r.examinadas).toBe(0);
  });

  it("renew who is about to expire and record the new due date", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answerHttp({ access_token: "ya29.novo", expires_in: 3599 }));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary).toMatchObject({ examinadas: 1, renovadas: 1, falhas: 0 });
    expect(updates[0]?.campos).toMatchObject({
      oauth_access_token_encrypted: "\\xNOVO",
      token_expires_at: "2026-08-26T12:59:59.000Z",
      status: "healthy",
    });
  });

  it("NEVER write in the refresh column — it is what makes the connection survive", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answerHttp({ access_token: "ya29.novo", expires_in: 3599 }));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(updates[0]?.campos).not.toHaveProperty("oauth_refresh_token_encrypted");


    expect(updates[0]?.campos).toHaveProperty("token_expires_at");
  });

  it("`invalid_grant` checks to reconnect — doesn't keep trying forever", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answerHttp({ error: "invalid_grant" }, 400));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary.reautenticar).toBe(1);
    expect(updates[0]?.campos).toMatchObject({ status: "token_expired" });
  });

  it("a failed connection does NOT take the others with it", async () => {


    rows = [connection({ id: "conn-1" }), connection({ id: "conn-2" }), connection({ id: "conn-3" })];
    vi.mocked(fetch)
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValue(answerHttp({ access_token: "ya29.novo", expires_in: 3599 }));

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary.examinadas).toBe(3);
    expect(summary.renovadas).toBe(2);
    expect(updates.map((a) => a.id)).toContain("conn-3");
  });

  it("connection without saved key goes straight to reconnect, without calling Google", async () => {
    rows = [connection({ oauth_refresh_token_encrypted: null })];
    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary.reautenticar).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(updates[0]?.campos).toMatchObject({ status: "token_expired" });
  });

  it("cipher unavailable DOES NOT downgrade the connection — the problem is with the server", async () => {
    rows = [connection()];
    vi.mocked(decryptWebhookSecret).mockResolvedValue(null);

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });

    expect(summary.falhas).toBe(1);
    expect(summary.reautenticar).toBe(0);
    expect(updates).toEqual([]);
  });

  it("EMPTY round does not audit — cron that did nothing is not a mutation", async () => {

    rows = [];
    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });
    expect(summary.examinadas).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("round WITH audit effect, with the count within", async () => {
    rows = [connection()];
    vi.mocked(fetch).mockResolvedValue(answerHttp({ access_token: "ya29.novo", expires_in: 3599 }));
    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker();
    await renewSchedulesOfGoogle(admin(), { agora: NOW });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "agenda.google.renovacao_executada",
        metadata: expect.objectContaining({ renovadas: 1 }),
      }),
    );
  });

  it("installation without OAuth app does nothing and does not audit", async () => {

    const { renovarAgendasDoGoogle: renewSchedulesOfGoogle } = await loadWorker({ GOOGLE_CALENDAR_CLIENT_ID: "" });
    const summary = await renewSchedulesOfGoogle(admin(), { agora: NOW });
    expect(summary.semAppOAuth).toBe(true);
    expect(audit).not.toHaveBeenCalled();
  });

  it("when `kind` exists in the bank, the worker MUST open the notice in Central", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const baseline = readFileSync(path.join(process.cwd(), "supabase/baseline.sql"), "utf8");
    const route = readFileSync(
      path.join(process.cwd(), "app/api/v1/cron/agenda-google-refresh/route.ts"),
      "utf8",
    );

    const kindInDatabase = baseline.includes("'agenda_google_desconectada'");
    const workerWrites = route.includes("agent_inbox_items");

    expect(baseline.includes("'midia_nao_lida'")).toBe(true);

    if (!kindInDatabase) {


      expect(workerWrites).toBe(false);
      return;
    }


    expect(workerWrites).toBe(true);
  });
});
