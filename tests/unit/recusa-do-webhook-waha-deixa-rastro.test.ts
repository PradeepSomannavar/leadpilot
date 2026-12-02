import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SESSION = {
  id: "sess-1",
  organization_id: "org-1",
  waha_session_name: "default",
  webhook_secret_encrypted: "\\x00",
  status: "WORKING",
  is_warmup_complete: true,
  warmup_started_at: null,
};

const TOKEN = "token-da-rota-de-producao-0001";

const archived: Record<string, unknown>[] = [];
const despachados: unknown[] = [];
let authentication: { ok: true; signatureVerified: boolean } | { ok: false; reason: string } = {
  ok: true,
  signatureVerified: true,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({


      insert: (row: Record<string, unknown>) => {
        archived.push(row);
        return { select: () => ({ maybeSingle: async () => ({ data: { id: "log-1" }, error: null }) }) };
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async () => ({ data: "segredo-decifrado-longo", error: null }),
  }),
}));

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => ({ data: SESSION, error: null }),
}));

vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

vi.mock("@/lib/waha/webhook-auth", () => ({
  authenticateWahaWebhook: () => authentication,
}));

vi.mock("@/lib/waha/ingest", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchWahaEvent: async (_a: unknown, s: unknown, envelope: unknown) => {
    despachados.push(envelope);
  },
}));

import { logger } from "@/lib/logger";
import { POST as postGlobal } from "@/app/api/v1/webhooks/waha/route";
import { POST as postPorToken } from "@/app/api/v1/webhooks/waha/[token]/route";
import { limparMemoriaDeSessoes } from "@/lib/waha/sessao-do-webhook";

const order = (body: unknown) =>
  ({
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    headers: new Headers({ "x-webhook-hmac": "sha512=abc" }),
  }) as never;

const ROUTES = [
  { nome: "global", nivelDoEstagio1: "error", chamar: (body: unknown) => postGlobal(order(body)) },
  {
    nome: "por token",
    nivelDoEstagio1: "warn",
    chamar: (body: unknown) => postPorToken(order(body), { params: Promise.resolve({ token: TOKEN }) }),
  },
] as const;

const EVENT_VALIDO = {
  event: "message",
  session: "default",
  payload: { id: "wamid.OK", from: "5531988887777@c.us", body: "oi" },
};


const PHONE = "5531988887777";

let notices: ReturnType<typeof vi.spyOn>;
let errors: ReturnType<typeof vi.spyOn>;


const levelsStage = (stage: "roteamento" | "conteudo"): string[] => {
  const levels: string[] = [];
  for (const [level, spy] of [
    ["warn", notices],
    ["error", errors],
  ] as const) {
    for (const call of spy.mock.calls) {
      const ctx = call[1] as { estagio?: string } | undefined;
      if (ctx?.estagio === stage) levels.push(level);
    }
  }
  return levels;
};

beforeEach(() => {

  limparMemoriaDeSessoes();
  archived.length = 0;
  despachados.length = 0;
  authentication = { ok: true, signatureVerified: true };
  notices = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("item 1 — the token route does not refuse, before archiving, what it does not use", () => {
  it("`session` of wrong type passes through stage 1 and the raw body reaches the archive", async () => {
    const body = { event: "message", session: 1, payload: { id: "wamid.SESS", from: "5531@c.us" } };

    await postPorToken(order(body), { params: Promise.resolve({ token: TOKEN }) });

    expect(archived, "o estágio 1 recusou a sessão e o corpo cru não foi arquivado").toHaveLength(1);
    expect(archived[0]).toMatchObject({
      raw_body: JSON.stringify(body),
      webhook_path_token: TOKEN,
      event_type: "message",
      external_id: "wamid.SESS",
    });
    expect(levelsStage("roteamento"), "a recusa veio do estágio 1").toEqual([]);
  });

  it("what does the wrong type session STILL cost there: stage 2 refuses it, and the line says so", async () => {
    const body = { event: "message", session: 1, payload: { id: "wamid.SESS" } };

    const response = await postPorToken(order(body), { params: Promise.resolve({ token: TOKEN }) });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { details: { campos: ["session"] } } });
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({ status: "error" });
    expect(String(archived[0]?.error_message)).toContain("session");
    expect(despachados).toHaveLength(0);
  });

  it("stage 1 of the token route continues refusing the id, which goes in a column of the file", async () => {
    const response = await postPorToken(order({ event: "message", payload: { id: 2 } }), {
      params: Promise.resolve({ token: TOKEN }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { details: { campos: ["payload.id"] } } });
    expect(archived).toHaveLength(0);
  });

  it("the GLOBAL route continues to refuse the session in stage 1 — it is there that resolves the organization", async () => {
    const response = await postGlobal(order({ event: "message", session: 1, payload: { id: "x" } }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { details: { campos: ["session"] } } });
    expect(archived).toHaveLength(0);
  });

  it("nothing is written before authentication: subscription refused is 401 and file is empty", async () => {
    authentication = { ok: false, reason: "invalid_signature" };

    const response = await postPorToken(order(EVENT_VALIDO), { params: Promise.resolve({ token: TOKEN }) });

    expect(response.status).toBe(401);
    expect(archived).toHaveLength(0);
    expect(despachados).toHaveLength(0);
  });
});

describe.each(ROUTES)("route $name", ({ chamar: callLocal, nivelDoEstagio1: levelStage1 }) => {
  describe("item 2 — refusal of the contract leaves a distinguishable trace in the file", () => {
    it("stage 2 refusal: line `error` with the field NAMES, without the values", async () => {
      const body = {
        event: "message",
        session: "default",
        payload: { id: "wamid.RECUSADO", from: Number(PHONE), timestamp: PHONE.repeat(1500) },
      };

      const response = await callLocal(body);

      expect(response.status).toBe(400);
      expect(archived, "o corpo cru se perdeu — o AC do PRD §3.3 manda arquivar").toHaveLength(1);
      const row = archived[0] ?? {};
      expect(row.raw_body).toBe(JSON.stringify(body));
      expect(row.status, "a recusa gravou a mesma palavra de um evento que deu certo").toBe("error");
      const message = String(row.error_message);
      expect(message, "o prefixo que a spec manda usar sumiu da linha arquivada").toMatch(
        /^contrato_violado: /,
      );
      expect(message).toContain("payload.from");
      expect(message).toContain("payload.timestamp");
      expect(message, "o valor recusado (dado de cliente) vazou para o arquivo").not.toContain(PHONE);
      expect(despachados).toHaveLength(0);
    });

    it("event within the contract follows `received`, without error message", async () => {
      const response = await callLocal(EVENT_VALIDO);

      expect(response.status).toBe(200);
      expect(archived).toHaveLength(1);
      expect(archived[0]?.status).toBe("received");
      expect(archived[0]?.error_message ?? null).toBeNull();


      expect(despachados).toEqual([EVENT_VALIDO]);
    });
  });

  describe("item 5 — the log level tracks who can trigger it", () => {
    it("refusal of stage 1 leaves at the level of those who reach THAT route", async () => {
      const response = await callLocal({ event: "message", session: "default", payload: { id: 2 } });

      expect(response.status).toBe(400);
      expect(levelsStage("roteamento")).toEqual([levelStage1]);
    });

    it("stage 2 refusal (after authentication) continues `error` — that's the thread that changed", async () => {
      const response = await callLocal({ event: "message", session: "default", payload: { id: "x", from: 5 } });

      expect(response.status).toBe(400);
      expect(levelsStage("conteudo")).toEqual(["error"]);
    });
  });
});
