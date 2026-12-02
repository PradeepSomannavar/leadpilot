import { beforeEach, describe, expect, it, vi } from "vitest";

const { envMock, linhaDaInstalacao: rowOfInstallation, leiturasDaInstalacao: readingsOfInstallation, leiturasDaSessao: readingsOfSession, decifragens, despachados } = vi.hoisted(() => ({
  envMock: {
    WAHA_HMAC_SECRET: "",
    WAHA_WEBHOOK_REQUIRE_SIGNATURE: "false",
    AI_BUDGET_ENFORCEMENT: undefined as string | undefined,
    DISCLOSURE_MODE: undefined as string | undefined,
    PROMISE_SEMANTIC_ENABLED: undefined as string | undefined,
  },
  linhaDaInstalacao: { atual: null as Record<string, unknown> | null },
  leiturasDaInstalacao: { n: 0 },
  leiturasDaSessao: { n: 0 },
  decifragens: { n: 0 },
  despachados: [] as unknown[],
}));

vi.mock("@/lib/env", () => ({ env: envMock }));

const SESSION = {
  id: "sess-1",
  organization_id: "org-1",
  waha_session_name: "default",
  webhook_secret_encrypted: "\\x00",
  status: "WORKING",
  is_warmup_complete: true,
  warmup_started_at: null,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "platform_settings") {
        return {
          select: () => ({
            eq: () => ({
              abortSignal: () => ({
                maybeSingle: async () => {
                  readingsOfInstallation.n += 1;
                  return { data: rowOfInstallation.atual, error: null };
                },
              }),
            }),
          }),
        };
      }


      return {
        insert: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: "log-1" }, error: null }) }) }),
        update: () => ({ eq: async () => ({ error: null }) }),
      };
    },


    rpc: async () => {
      decifragens.n += 1;
      return { data: null, error: null };
    },
  }),
}));

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => {
    readingsOfSession.n += 1;
    return { data: SESSION, error: null };
  },
}));

vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

vi.mock("@/lib/waha/ingest", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchWahaEvent: async (_a: unknown, s: unknown, envelope: unknown) => {
    despachados.push(envelope);
  },
}));

import { POST as postSemToken } from "@/app/api/v1/webhooks/waha/route";
import { POST as postComToken } from "@/app/api/v1/webhooks/waha/[token]/route";
import { comportamentoEmVigor, esquecerComportamento } from "@/lib/instalacao/comportamento";
import { limparMemoriaDeSessoes } from "@/lib/waha/sessao-do-webhook";

const BODY = { event: "message", session: "default", payload: { id: "wamid.X" } };


const withoutSignature = () =>
  ({
    text: async () => JSON.stringify(BODY),
    headers: new Headers(),
  }) as never;

const row = (require: boolean | null) => ({
  orcamento_de_ia: null,
  exigir_assinatura_no_webhook: require,
  divulgacao_de_pagamento: null,
  promessa_semantica: null,
});

beforeEach(() => {

  esquecerComportamento();
  readingsOfInstallation.n = 0;
  readingsOfSession.n = 0;
  decifragens.n = 0;
  despachados.length = 0;

  limparMemoriaDeSessoes();
});

describe("tokenless route — cold process", () => {
  it("the screen REQUIRES a signature and the .env does not: delivery without signature is refused", async () => {
    envMock.WAHA_WEBHOOK_REQUIRE_SIGNATURE = "false";
    rowOfInstallation.atual = row(true);
    expect(comportamentoEmVigor(), "a memória devia começar vazia").toBeNull();

    const response = await postSemToken(withoutSignature());

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "unauthenticated", message: "signature_required" },
    });
    expect(despachados, "a entrega sem assinatura chegou à ingestão").toHaveLength(0);
    expect(readingsOfInstallation.n, "a rota não leu a linha da instalação").toBeGreaterThan(0);
  });

  it("the screen REQUIRES signature and the .env requires it: delivery enters", async () => {


    envMock.WAHA_WEBHOOK_REQUIRE_SIGNATURE = "true";
    rowOfInstallation.atual = row(false);

    const response = await postSemToken(withoutSignature());

    expect(response.status).toBe(200);
    expect(despachados).toHaveLength(1);
  });

  it("without a line (the installation never opened the screen), the .env is valid — the one from before", async () => {
    envMock.WAHA_WEBHOOK_REQUIRE_SIGNATURE = "true";
    rowOfInstallation.atual = null;

    const response = await postSemToken(withoutSignature());

    expect(response.status).toBe(401);
    expect(despachados).toHaveLength(0);
  });
});

describe("route by token — cold process", () => {
  const ctx = { params: Promise.resolve({ token: "token-da-sessao-1" }) };

  it("the screen REQUIRES a signature and the .env does not: delivery without signature is refused", async () => {
    envMock.WAHA_WEBHOOK_REQUIRE_SIGNATURE = "false";
    rowOfInstallation.atual = row(true);
    expect(comportamentoEmVigor(), "a memória devia começar vazia").toBeNull();

    const response = await postComToken(withoutSignature(), ctx);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "unauthenticated", message: "signature_required" },
    });
    expect(despachados).toHaveLength(0);
  });
});

describe("session memory with the secret that production returns", () => {
  it("session with '\\x00' (decrypts to null): 10 events in the same process = 1 read and 1 decrypt", async () => {


    envMock.WAHA_WEBHOOK_REQUIRE_SIGNATURE = "false";
    rowOfInstallation.atual = row(false);

    for (let i = 0; i < 10; i++) {
      expect((await postSemToken(withoutSignature())).status).toBe(200);
    }

    expect(despachados).toHaveLength(10);
    expect(readingsOfSession.n, "cada evento voltou ao banco pela sessão").toBe(1);
    expect(decifragens.n, "cada evento voltou ao banco pelo segredo").toBe(1);
  });
});
