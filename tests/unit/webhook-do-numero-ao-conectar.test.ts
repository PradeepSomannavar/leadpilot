import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { appDaMeta } from "@/lib/channels/meta/app";
import { requireRole } from "@/lib/auth/require-role";
import { validateMetaCredentials } from "@/lib/channels/meta/validate-credentials";
import { encryptWebhookSecret, decryptWebhookSecret } from "@/lib/webhooks/secrets";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(),
  decryptWebhookSecret: vi.fn(),
}));
vi.mock("@/lib/channels/meta/validate-credentials", () => ({ validateMetaCredentials: vi.fn() }));
vi.mock("@/lib/channels/meta/app", () => ({ appDaMeta: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { POST as conectar } from "@/app/api/v1/channels/official/route";
import { POST as registrarDeNovo } from "@/app/api/v1/channels/official/webhook/route";
import { registrarWebhookDaSessao } from "@/lib/channels/meta/webhook-da-sessao";
import { registrarWebhookDoNumero } from "@/lib/channels/meta/webhook-override";

const ORG = "org-1";
const USER = "user-1";
const SESSION = "sessao-1";
const NUMBER = "111222333444555";
const WABA = "999888777666555";
const PATH_TOKEN = "tok-do-caminho";
const BASE = "https://crm.exemplo.com";
const VERIFY = "verify-token-do-banco";
const VERSION = "v23.0";

type Row = Record<string, unknown>;


interface RecordLocal {
  linhas: Row[];
  escritas: Array<{ tipo: string; table: string; patch: Row; recusada: boolean }>;

  client: unknown;

  meta: Array<{ url: string; metodo: string; corpo: Row }>;
}

function session(extra: Row = {}): Row {
  return {
    id: SESSION,
    organization_id: ORG,
    provider: CHANNEL_PROVIDER_META,
    meta_phone_number_id: NUMBER,
    meta_waba_id: WABA,
    meta_token_encrypted: "cifrado",
    webhook_path_token: PATH_TOKEN,
    archived_at: null,
    ...extra,
  };
}

function makeDb(opts: { sessions?: Row[]; recusaColunaDoDesfecho?: boolean } = {}): RecordLocal {
  const rows: Row[] = opts.sessions ?? [session()];
  const record: RecordLocal = { linhas: rows, escritas: [], meta: [], client: null };

  class Q implements PromiseLike<unknown> {
    private filtros: Array<[string, unknown]> = [];
    private colunas = "";
    private unica = false;

    constructor(
      private readonly table: string,
      private readonly op: "select" | "update" | "insert",
      private readonly patch: Row | null = null,
    ) {}

    select(cols?: string): this {
      this.colunas = cols ?? "";
      return this;
    }
    eq(col: string, val: unknown): this {
      this.filtros.push([col, val]);
      return this;
    }
    is(col: string, val: unknown): this {
      this.filtros.push([col, val]);
      return this;
    }
    maybeSingle(): this {
      this.unica = true;
      return this;
    }


    private semColuna(): { code: string; message: string } | null {
      if (opts.recusaColunaDoDesfecho !== true) return null;
      const cited =
        this.colunas.includes("meta_webhook_override") ||
        Object.keys(this.patch ?? {}).some((c) => c.startsWith("meta_webhook_override"));
      return cited
        ? {
            code: "PGRST204",
            message:
              "Could not find the 'meta_webhook_override_uri' column of 'channel_sessions' in the schema cache",
          }
        : null;
    }

    private casam(): Row[] {
      return rows.filter((l) =>
        this.filtros.every(([c, v]) => (l[c] ?? null) === v),
      );
    }

    private executar(): { data: unknown; error: unknown } {
      const ausente = this.semColuna();

      if (this.op === "select") {
        if (ausente) return { data: null, error: ausente };
        const achadas = this.casam();
        return { data: this.unica ? (achadas[0] ?? null) : achadas, error: null };
      }

      record.escritas.push({
        tipo: this.op,
        table: this.table,
        patch: this.patch ?? {},
        recusada: ausente !== null,
      });
      if (ausente) return { data: null, error: ausente };

      if (this.op === "insert") {
        const newValue = { id: SESSION, webhook_path_token: PATH_TOKEN, ...(this.patch ?? {}) };
        rows.push(newValue);
        return { data: this.colunas ? newValue : null, error: null };
      }
      for (const l of this.casam()) Object.assign(l, this.patch);
      return { data: this.colunas ? (this.casam()[0] ?? null) : null, error: null };
    }

    then<R_1 = unknown, R_2 = never>(
      onOk?: ((v: { data: unknown; error: unknown }) => R_1 | PromiseLike<R_1>) | null,
      onErr?: ((r: unknown) => R_2 | PromiseLike<R_2>) | null,
    ): PromiseLike<R_1 | R_2> {
      return Promise.resolve(this.executar()).then(onOk, onErr);
    }
  }

  const client = {
    from: (table: string) => ({
      select: (cols?: string) => new Q(table, "select").select(cols),
      update: (patch: Row) => new Q(table, "update", patch),
      insert: (patch: Row) => new Q(table, "insert", patch),
    }),
  };
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  record.client = client;
  (globalThis as unknown as { __registro: RecordLocal }).__registro = record;
  return record;
}

function stubGoal(responses: {
  inscricao?: { status?: number; body?: Row } | "throw";
  numero?: { status?: number; body?: Row } | "throw";
  waba?: { status?: number; body?: Row } | "throw";
}): RecordLocal["meta"] {
  const record = (globalThis as unknown as { __registro: RecordLocal }).__registro;
  const calls: RecordLocal["meta"] = [];
  if (record) record.meta = calls;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const bodyLocal = init?.body ? (JSON.parse(String(init.body)) as Row) : {};
      calls.push({ url: String(url), metodo: String(init?.method ?? "GET"), corpo: bodyLocal });
      const target = String(url);
      const answer = target.includes("/subscribed_apps")
        ? responses.inscricao
        : target.includes("/phone_numbers")
          ? responses.waba
          : responses.numero;
      if (answer === "throw") throw new Error("getaddrinfo ENOTFOUND graph.facebook.com");
      const { status = 200, body = {} } = answer ?? {};
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
      } as unknown as Response;
    }),
  );
  return calls;
}

function authOk(): void {
  const user = {
    id: USER,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: "admin" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: user as never,
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
}

const errorOfGoal = (detail: string) => ({
  error: { message: "Invalid parameter", error_data: { details: detail } },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  process.env.META_GRAPH_VERSION = VERSION;
  vi.mocked(encryptWebhookSecret).mockResolvedValue("cifrado" as never);
  vi.mocked(decryptWebhookSecret).mockResolvedValue("token-da-meta" as never);
  vi.mocked(appDaMeta).mockResolvedValue({ appSecret: "segredo", verifyToken: VERIFY } as never);
  vi.mocked(validateMetaCredentials).mockResolvedValue({
    ok: true,
    displayPhoneNumber: "5541999999999",
    verifiedName: "Canal de teste",
    qualityRating: "GREEN",
  } as never);
});

describe("registerWebhookDoNumero — the conversation with Meta, in the right order", () => {
  it("register the app with WABA and THEN point the number's webhook, with the verify token", async () => {
    const calls = stubGoal({});

    const outcome = await registrarWebhookDoNumero({
      phoneNumberId: NUMBER,
      wabaId: WABA,
      token: "token-da-meta",
      callbackUrl: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`,
      verifyToken: VERIFY,
    });

    expect(outcome).toEqual({ ok: true, url: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}` });


    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(`https://graph.facebook.com/${VERSION}/${WABA}/subscribed_apps`);
    expect(calls[1]!.url).toBe(`https://graph.facebook.com/${VERSION}/${NUMBER}`);
    expect(calls[1]!.corpo).toEqual({
      webhook_configuration: {
        override_callback_uri: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`,
        verify_token: VERIFY,
      },
    });
  });

  it("If you fail to register with WABA, DO NOT go to the number and say which step failed", async () => {
    const calls = stubGoal({
      inscricao: { status: 400, body: errorOfGoal("(#200) Permissions error") },
    });

    const outcome = await registrarWebhookDoNumero({
      phoneNumberId: NUMBER,
      wabaId: WABA,
      token: "token-da-meta",
      callbackUrl: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`,
      verifyToken: VERIFY,
    });

    expect(outcome).toEqual({
      ok: false,
      etapa: "inscricao_na_waba",
      motivo: "(#200) Permissions error",
    });
    expect(calls).toHaveLength(1);
  });

  it("refusing to override the number, the reason is the GOAL DETAIL (not the 'invalid parameter')", async () => {
    stubGoal({
      numero: { status: 400, body: errorOfGoal("(#100) Param webhook_configuration must be an object") },
    });

    const outcome = await registrarWebhookDoNumero({
      phoneNumberId: NUMBER,
      wabaId: WABA,
      token: "token-da-meta",
      callbackUrl: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`,
      verifyToken: VERIFY,
    });

    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({ etapa: "configuracao_do_numero" });
    expect((outcome as { ok: false; motivo: string }).motivo).toContain("must be an object");
  });

  it("fallen network becomes a reason for a network, not an exception", async () => {
    stubGoal({ inscricao: "throw" });

    const outcome = await registrarWebhookDoNumero({
      phoneNumberId: NUMBER,
      wabaId: WABA,
      token: "token-da-meta",
      callbackUrl: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`,
      verifyToken: VERIFY,
    });

    expect(outcome.ok).toBe(false);
    expect((outcome as { ok: false; motivo: string }).motivo).toContain("network unavailable");
  });
});

describe("registerWebhookDaSessao — the outcome recorded in the session", () => {
  it("saves URL, reason and date in the session line", async () => {
    const record = makeDb();
    stubGoal({});

    const outcome = await registrarWebhookDaSessao({
      admin: record.client as never,
      channelSessionId: SESSION,
      phoneNumberId: NUMBER,
      wabaId: WABA,
      tokenCifrado: "cifrado",
      webhookPathToken: PATH_TOKEN,
      base: BASE,
    });

    expect(outcome).toMatchObject({
      registrado: true,
      url: `${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`,
      erro: null,
    });
    const recorded = record.escritas.at(-1)?.patch ?? {};
    expect(recorded.meta_webhook_override_uri).toBe(`${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`);
    expect(recorded.meta_webhook_override_erro).toBeNull();
    expect(recorded.meta_webhook_override_em).toBe(outcome.em);
  });

  it("without verify token on installation, DOES NOT call Meta and explain what is missing", async () => {
    const record = makeDb();
    const calls = stubGoal({});
    vi.mocked(appDaMeta).mockResolvedValue({ appSecret: "segredo", verifyToken: null } as never);

    const outcome = await registrarWebhookDaSessao({
      admin: record.client as never,
      channelSessionId: SESSION,
      phoneNumberId: NUMBER,
      wabaId: WABA,
      tokenCifrado: "cifrado",
      webhookPathToken: PATH_TOKEN,
      base: BASE,
    });

    expect(calls).toHaveLength(0);
    expect(outcome.registrado).toBe(false);
    expect(outcome.erro).toContain("verify token");
  });

  it("illegible credential does not become 'the Meta refused' — the operator changes the credential", async () => {
    const record = makeDb();
    const calls = stubGoal({});
    vi.mocked(decryptWebhookSecret).mockResolvedValue(null as never);

    const outcome = await registrarWebhookDaSessao({
      admin: record.client as never,
      channelSessionId: SESSION,
      phoneNumberId: NUMBER,
      wabaId: WABA,
      tokenCifrado: "cifrado",
      webhookPathToken: PATH_TOKEN,
      base: BASE,
    });

    expect(calls).toHaveLength(0);
    expect(outcome.erro).toContain("the channel's credential couldn't be decrypted on this installation (encryption GUC)");
  });

  it("database WITHOUT migration 0311: does not launch and still returns the outcome for the response", async () => {
    const record = makeDb({ recusaColunaDoDesfecho: true });
    stubGoal({});

    const outcome = await registrarWebhookDaSessao({
      admin: record.client as never,
      channelSessionId: SESSION,
      phoneNumberId: NUMBER,
      wabaId: WABA,
      tokenCifrado: "cifrado",
      webhookPathToken: PATH_TOKEN,
      base: BASE,
    });

    expect(outcome.registrado).toBe(true);
    expect(outcome.url).toBe(`${BASE}/api/v1/webhooks/meta/${PATH_TOKEN}`);
  });
});

describe("validateMetaCredentials with wabaId — the number/WABA pair (real source)", () => {

  const real = async () =>
    (
      await vi.importActual<typeof import("@/lib/channels/meta/validate-credentials")>(
        "@/lib/channels/meta/validate-credentials",
      )
    ).validateMetaCredentials;

  const credentialOk = { display_phone_number: "5541999999999", verified_name: "Channel" };

  it("accepted when Meta lists the number in the reported WABA", async () => {
    stubGoal({ numero: { status: 200, body: credentialOk }, waba: { body: { data: [{ id: NUMBER }] } } });

    const outcome = await (await real())({
      phoneNumberId: NUMBER,
      token: "x".repeat(30),
      wabaId: WABA,
    });

    expect(outcome.ok).toBe(true);
  });

  it("refuses the exchanged pair: the number is not on the WABA list", async () => {


    stubGoal({
      numero: { status: 200, body: credentialOk },
      waba: { body: { data: [{ id: "outro-numero" }] } },
    });

    const outcome = await (await real())({
      phoneNumberId: NUMBER,
      token: "x".repeat(30),
      wabaId: WABA,
    });

    expect(outcome.ok).toBe(false);
    expect((outcome as { ok: false; motivo: string }).motivo).toContain("the number 111222333444555 doesn't belong to the WABA 999888777666555 — check in Meta's dashboard which account the number is linked to");
  });

  it("WABA empty list points to CREDENTIAL, not operator", async () => {


    stubGoal({ numero: { status: 200, body: credentialOk }, waba: { body: { data: [] } } });

    const outcome = await (await real())({
      phoneNumberId: NUMBER,
      token: "x".repeat(30),
      wabaId: WABA,
    });

    expect(outcome.ok).toBe(false);
    expect((outcome as { ok: false; motivo: string }).motivo).toContain("the WABA 999888777666555 didn't return any number — check in Meta's dashboard that the credential has access to this account");
  });

  it("without wabaId there is no second call - anyone who just wants to know if the credential is good doesn't pay for it", async () => {
    const calls = stubGoal({ numero: { status: 200, body: credentialOk } });

    const outcome = await (await real())({
      phoneNumberId: NUMBER,
      token: "x".repeat(30),
    });

    expect(outcome.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain(`/${NUMBER}?fields=`);
  });
});

describe("POST /api/v1/channels/official — connect registers the webhook", () => {
  const connectReq = () =>
    new NextRequest("https://crm.exemplo.com/api/v1/channels/official", {
      method: "POST",
      headers: { origin: BASE, "content-type": "application/json" },
      body: JSON.stringify({ phone_number_id: NUMBER, waba_id: WABA, token: "x".repeat(30) }),
    });

  it("records AFTER recording the session and returns the record state", async () => {
    const record = makeDb({ sessions: [] });
    stubGoal({});
    authOk();

    const response = await conectar(connectReq());
    const bodyLocal = (await response.json()) as { data: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(bodyLocal.data).toMatchObject({ connected: true });
    const recordRecorded = bodyLocal.data.webhookRegistro as {
      registrado: boolean;
      url: string;
      erro: string | null;
    };
    expect(recordRecorded.registrado).toBe(true);
    expect(recordRecorded.erro).toBeNull();
    expect(recordRecorded.url).toContain(`/api/v1/webhooks/meta/${PATH_TOKEN}`);
    expect(record.meta[1]!.corpo).toEqual({
      webhook_configuration: {
        override_callback_uri: recordRecorded.url,
        verify_token: VERIFY,
      },
    });
    expect(record.escritas.some((e) => e.tipo === "insert")).toBe(true);
    expect(record.meta.length).toBeGreaterThan(0);
  });

  it("Meta refusing registration DOES NOT undo the connection — the channel continues sending", async () => {
    makeDb({ sessions: [] });
    stubGoal({ numero: { status: 400, body: errorOfGoal("(#100) Invalid callback URL") } });
    authOk();

    const response = await conectar(connectReq());
    const bodyLocal = (await response.json()) as { data: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(bodyLocal.data.connected).toBe(true);
    expect(bodyLocal.data.webhookRegistro).toMatchObject({ registrado: false, url: null });
    expect(String((bodyLocal.data.webhookRegistro as { erro: string }).erro)).toContain("Invalid callback URL");
  });

  it("exchanged pair (non-WABA number provided) is rejected BEFORE recording", async () => {
    const record = makeDb({ sessions: [] });
    authOk();
    vi.mocked(validateMetaCredentials).mockResolvedValue({
      ok: false,
      motivo: `o número ${NUMBER} não pertence à WABA ${WABA}`,
    } as never);

    const response = await conectar(connectReq());
    const bodyLocal = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(422);

    expect(String((bodyLocal.error as { message: string }).message)).toContain("não pertence");
    expect(record.escritas).toHaveLength(0);
    expect(record.meta).toHaveLength(0);
    expect(vi.mocked(validateMetaCredentials)).toHaveBeenCalledWith(
      expect.objectContaining({ wabaId: WABA }),
    );
  });
});

describe("POST /api/v1/channels/official/webhook — try again", () => {
  const req = () =>
    new NextRequest("https://crm.exemplo.com/api/v1/channels/official/webhook", {
      method: "POST",
      headers: { origin: BASE },
    });

  it("reapplies with the ALREADY saved credential and returns the current outcome", async () => {
    const record = makeDb();
    stubGoal({});
    authOk();

    const response = await registrarDeNovo(req());
    const bodyLocal = (await response.json()) as { data: Record<string, unknown> };

    expect(response.status).toBe(200);
    const outcome = bodyLocal.data as { registrado: boolean; url: string; callbackUrl: string };
    expect(outcome.registrado).toBe(true);
    expect(outcome.url).toContain(`/api/v1/webhooks/meta/${PATH_TOKEN}`);
    expect(outcome.callbackUrl).toBe(outcome.url);


    expect(vi.mocked(decryptWebhookSecret)).toHaveBeenCalledWith(expect.anything(), "cifrado");
    expect(record.meta[0]!.url).toContain(`/${WABA}/subscribed_apps`);
  });

  it("Meta refuses again returns 200 with reason — status, not request error", async () => {
    makeDb();
    stubGoal({ inscricao: { status: 400, body: errorOfGoal("(#200) Permissions error") } });
    authOk();

    const response = await registrarDeNovo(req());
    const bodyLocal = (await response.json()) as { data: Record<string, unknown> };



    expect(response.status).toBe(200);
    expect(bodyLocal.data.registrado).toBe(false);
    expect(String(bodyLocal.data.erro)).toContain("Permissions error");
  });

  it("org without official channel responds 422 and does not call Meta", async () => {
    const record = makeDb({ sessions: [] });
    const calls = stubGoal({});
    authOk();

    const response = await registrarDeNovo(req());

    expect(response.status).toBe(422);
    expect(calls).toHaveLength(0);
    expect(record.meta).toHaveLength(0);
  });

  it("ARCHIVED channel is not 'fixed': its URL has already been rotated", async () => {
    const calls = stubGoal({});
    makeDb({ sessions: [session({ archived_at: "2026-09-01T00:00:00.000Z" })] });
    authOk();

    const response = await registrarDeNovo(req());

    expect(response.status).toBe(422);
    expect(calls).toHaveLength(0);
  });
});
