import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { streamText } from "ai";

import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import {
  lerLoginCodex,
  lerLoginCodexRenovandoSeProxima,
  renovarAssinaturaNoTurno,
} from "@/lib/ai/credenciais/login-codex";
import { chamarComRetryUnicoEm401 } from "@/lib/ai/pontos/renovacao-da-assinatura";
import { sincronizarAvisoDaAssinatura } from "@/lib/ai/credenciais/aviso-da-assinatura";

vi.mock("ai", () => ({
  generateText: vi.fn(),
  streamText: vi.fn(),
  stepCountIs: () => () => false,
  asSchema: vi.fn(),
  tool: (t: unknown) => t,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/ai/credenciais/aviso-da-assinatura", () => ({
  sincronizarAvisoDaAssinatura: vi.fn(async () => "aberto"),
}));
vi.mock("@/lib/ai/credenciais/login-codex", () => ({
  lerLoginCodexRenovandoSeProxima: vi.fn(async () => ({
    access_token: "token-de-assinatura-de-teste",
    refresh_token: "refresh-de-teste",
    expires_at: Date.now() + 60_000,
  })),
  lerLoginCodex: vi.fn(),
  renovarAssinaturaNoTurno: vi.fn(),
  JANELA_DA_TRAVA_MS: 30_000,
}));

const ORG = "33333333-3333-4333-8333-333333333333";
const TOKEN_OLD = "token-de-assinatura-de-teste";
const TOKEN_NEW = "at-renovado";


function pair(access_token: string) {
  return {
    access_token,
    refresh_token: "refresh-de-teste",
    client_id: "cid-de-teste",
    scopes: ["chatgpt.tokens.use.direct"],
    expires_at: Date.now() + 3_600_000,
  } as never;
}


function error401(): Error {
  return Object.assign(new Error("Provided authentication token is expired"), {
    statusCode: 401,
    name: "AI_APICallError",
  });
}

function poolOfSignature() {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "openai-assinatura",
              default_model: "gpt-5.6-luna",
              params: {},
              enabled_models: [],
              monthly_budget_cents: null,
            },
          },
        ],
      };
    }


    if (sql.includes("from ai_provider_credentials")) return { rows: [] };
    if (sql.includes("insert into llm_calls")) return { rows: [{ id: "call-401" }] };
    return { rows: [] };
  });
  return { query } as never;
}

const tokensByAttempt: string[] = [];

const registry = {
  "openai-assinatura": (apiKey: string) => {
    tokensByAttempt.push(apiKey);
    return {
      specificationVersion: "v3",
      provider: "openai-assinatura",
      modelId: "gpt-5.6-luna",
      doGenerate: async () => {
        throw new Error("SENTINELA: o ramo da assinatura usou generateText");
      },
      doStream: async () => {
        throw new Error("SENTINELA: o stream foi consumido fora do dublê");
      },
    } as never;
  },
} as never;

function answerBoa() {
  return {
    text: Promise.resolve("Estamos abertos das 9h às 18h."),
    usage: Promise.resolve({
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
    response: Promise.resolve({ id: "resp-1", modelId: "gpt-5.6-luna" }),
    steps: Promise.resolve([]),
    responseMessages: Promise.resolve([]),
    toolCalls: Promise.resolve([]),
    finishReason: Promise.resolve("stop"),
  };
}

function answerRecusada(error: Error) {
  return {
    ...answerBoa(),
    text: Promise.reject(error),
  };
}

function scriptOfProvider(steps: Array<"ok" | "401">) {
  let index = 0;
  const error = error401();
  vi.mocked(streamText).mockImplementation(((options: { onError?: (a: { error: unknown }) => void }) => {
    const step = steps[index] ?? "ok";
    index += 1;
    if (step === "401") {

      options.onError?.({ error: error });
      return answerRecusada(error) as never;
    }
    return answerBoa() as never;
  }) as never);
  return () => index;
}


let errorsOfShift: Array<{ msg: string; campos?: Record<string, unknown> }>;
let noticesOfShift: Array<{ msg: string; campos?: Record<string, unknown> }>;

async function run() {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: (msg: string, fields?: Record<string, unknown>) => noticesOfShift.push({ msg, campos: fields }),
    error: (msg: string, fields?: Record<string, unknown>) => errorsOfShift.push({ msg, campos: fields }),
  };
  return runModelCall(
    poolOfSignature(),
    { anthropicApiKey: "chave...te", openaiApiKey: "chave...te", cacheTtl: "1h" },
    {
      tenantId: ORG,
      purpose: "agent_turn",
      messages: [{ role: "user", content: "que horas abrem?" }],
    },
    {
      registry,
      log: log as never,


      dormir: async () => undefined,
    },
  );
}

beforeEach(() => {
  tokensByAttempt.length = 0;
  errorsOfShift = [];
  noticesOfShift = [];
  vi.mocked(streamText).mockReset();
  vi.mocked(renovarAssinaturaNoTurno).mockReset();
  vi.mocked(renovarAssinaturaNoTurno).mockResolvedValue({
    ok: true,
    tokens: {
      access_token: TOKEN_NEW,
      refresh_token: "rt-renovado",
      expires_at: Date.now() + 3_600_000,
    },
  });
  vi.mocked(lerLoginCodexRenovandoSeProxima).mockClear();
  vi.mocked(lerLoginCodex).mockReset();
  vi.mocked(lerLoginCodex).mockResolvedValue(pair(TOKEN_NEW));
  vi.mocked(sincronizarAvisoDaAssinatura).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("401 → renew → 200: the turn is delivered with the NEW token", () => {
  it("⭐ two POSTs, ONE renewal, and the answer arrives", async () => {
    scriptOfProvider(["401", "ok"]);

    const result = await run();

    expect(vi.mocked(renovarAssinaturaNoTurno), "o 401 não renovou nada").toHaveBeenCalledTimes(1);
    expect(vi.mocked(renovarAssinaturaNoTurno).mock.calls[0]?.[0]).toMatchObject({ orgId: ORG });
    expect(vi.mocked(streamText), "não repetiu a chamada depois de renovar").toHaveBeenCalledTimes(2);
    expect(result.result.text).toBe("Estamos abertos das 9h às 18h.");
    expect(result.provider).toBe("openai-assinatura");
  });

  it("⭐ the 2nd attempt comes out with the RENEWED token, not the one that gave 401 (#4361)", async () => {
    scriptOfProvider(["401", "ok"]);

    await run();

    expect(tokensByAttempt, "cada tentativa deve sair por um POST").toHaveLength(2);
    expect(tokensByAttempt[0], "a 1ª tentativa deve sair com o token em uso").toBe(TOKEN_OLD);
    expect(tokensByAttempt[1], "a 2ª tentativa repetiu o token que acabou de dar 401").toBe(TOKEN_NEW);
  });

  it("credential is REREAD before repeating (#4361)", async () => {
    scriptOfProvider(["401", "ok"]);

    await run();

    expect(vi.mocked(lerLoginCodex), "repetiu sem reler a credencial").toHaveBeenCalledTimes(1);
    expect(vi.mocked(lerLoginCodex).mock.calls[0]?.[0]).toMatchObject({ orgId: ORG });
  });

  it("⭐ rereading returning the SAME token: don’t insist — ONE POST, with the reason (#4361)", async () => {
    scriptOfProvider(["401", "401"]);
    vi.mocked(lerLoginCodex).mockResolvedValue(pair(TOKEN_OLD));

    await expect(run()).rejects.toThrow("Provided authentication token is expired");

    expect(vi.mocked(streamText), "insistiu com o token que a releitura confirmou velho").toHaveBeenCalledTimes(1);
    expect(tokensByAttempt).toEqual([TOKEN_OLD]);

    expect(
      noticesOfShift.some((a) => a.campos?.motivo === "releitura_sem_token_novo"),
      "a desistência não saiu no log com o motivo",
    ).toBe(true);
  });
});

describe("em_curso: the turn WAITS for the renewal of those who have the lock (#4361)", () => {
  it("⭐ rereads until the winner writes the new token, and repeats with HIM", async () => {
    vi.mocked(renovarAssinaturaNoTurno).mockResolvedValue({ ok: false, motivo: "em_curso" });
    scriptOfProvider(["401", "ok"]);

    vi.mocked(lerLoginCodex)
      .mockResolvedValueOnce(pair(TOKEN_OLD))
      .mockResolvedValueOnce(pair("at-do-vencedor"));

    const result = await run();

    expect(result.result.text).toBe("Estamos abertos das 9h às 18h.");
    expect(vi.mocked(lerLoginCodex), "não esperou a renovação em curso").toHaveBeenCalledTimes(2);
    expect(tokensByAttempt[0]).toBe(TOKEN_OLD);
    expect(tokensByAttempt[1], "a 2ª tentativa não esperou o token do vencedor").toBe("at-do-vencedor");

    expect(vi.mocked(sincronizarAvisoDaAssinatura), "em_curso virou aviso de conta").not.toHaveBeenCalled();
  });

  it("⭐ the wait is over without a new token: give up with the reason, ONE POST only", async () => {
    vi.mocked(renovarAssinaturaNoTurno).mockResolvedValue({ ok: false, motivo: "em_curso" });
    scriptOfProvider(["401", "401"]);

    vi.mocked(lerLoginCodex).mockResolvedValue(pair(TOKEN_OLD));

    await expect(run()).rejects.toThrow("Provided authentication token is expired");

    expect(vi.mocked(streamText), "repetiu com o token velho depois de esperar à toa").toHaveBeenCalledTimes(1);
    expect(tokensByAttempt).toEqual([TOKEN_OLD]);
    expect(
      noticesOfShift.some((a) => a.campos?.motivo === "em_curso_sem_token_novo"),
      "a espera esgotada não saiu no log com o motivo",
    ).toBe(true);
  });

  it("⭐ `em_curso` (another process renewing) DOES NOT open a disconnected account notice", async () => {
    vi.mocked(renovarAssinaturaNoTurno).mockResolvedValue({ ok: false, motivo: "em_curso" });
    scriptOfProvider(["401", "401"]);
    vi.mocked(lerLoginCodex).mockResolvedValue(pair(TOKEN_OLD));

    await expect(run()).rejects.toThrow();


    expect(vi.mocked(sincronizarAvisoDaAssinatura)).not.toHaveBeenCalled();
  });
});

describe("401 → renew → 401: two POSTs and period (no loop)", () => {
  it("⭐ the call fails AFTER a renewal and a repeat — never a third", async () => {
    scriptOfProvider(["401", "401"]);

    await expect(run()).rejects.toThrow("Provided authentication token is expired");

    expect(vi.mocked(renovarAssinaturaNoTurno)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamText), "insistiu além do retry único").toHaveBeenCalledTimes(2);


    expect(tokensByAttempt).toEqual([TOKEN_OLD, TOKEN_NEW]);
  });

  it("⭐ the refusal BECOMES a notice in the Center, with the reason — it is not just in the log", async () => {
    vi.mocked(renovarAssinaturaNoTurno).mockResolvedValue({
      ok: false,
      motivo: "falha",
      motivoDetalhe: "refresh_token_revoked",
    });
    scriptOfProvider(["401", "401"]);

    await expect(run()).rejects.toThrow();



    expect(vi.mocked(sincronizarAvisoDaAssinatura), "a recusa não virou aviso").toHaveBeenCalledTimes(1);
    expect(vi.mocked(sincronizarAvisoDaAssinatura).mock.calls[0]?.[1]).toMatchObject({
      organizationId: ORG,
      conectada: false,
      recusa: "falha:refresh_token_revoked",
    });
  });
});

describe("renewal REFUSED: does not insist (#4361)", () => {
  it("⭐ login refusal = ONE POST only, error with reason, no second 401 guaranteed", async () => {
    vi.mocked(renovarAssinaturaNoTurno).mockResolvedValue({
      ok: false,
      motivo: "falha",
      motivoDetalhe: "refresh_token_revoked",
    });
    scriptOfProvider(["401", "401"]);

    await expect(run()).rejects.toThrow("Provided authentication token is expired");

    expect(vi.mocked(renovarAssinaturaNoTurno)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamText), "insistiu depois de recusa de renovação").toHaveBeenCalledTimes(1);
    expect(tokensByAttempt).toEqual([TOKEN_OLD]);

    expect(
      noticesOfShift.some((a) => a.campos?.motivo === "renovacao_recusada"),
      "a desistência por recusa não saiu no log com o motivo",
    ).toBe(true);
  });
});

describe("the single retry contract, in the function that now has a caller", () => {
  it("returns `tentativas: 2` in BOTH outcomes", async () => {
    const renew = vi.fn(async () => undefined);

    const first200 = vi
      .fn()
      .mockResolvedValueOnce({ status: 401, corpo: "recusado" })
      .mockResolvedValueOnce({ status: 200, corpo: "ok" });
    expect(await chamarComRetryUnicoEm401({ tentar: first200, renovarApos401: renew })).toEqual({
      status: 200,
      corpo: "ok",
      tentativas: 2,
    });

    const two401 = vi
      .fn()
      .mockResolvedValueOnce({ status: 401, corpo: "recusado" })
      .mockResolvedValueOnce({ status: 401, corpo: "recusado de novo" });
    expect(await chamarComRetryUnicoEm401({ tentar: two401, renovarApos401: renew })).toEqual({
      status: 401,
      corpo: "recusado de novo",
      tentativas: 2,
    });


    const otherError = vi.fn().mockResolvedValue({ status: 500, corpo: "fora do ar" });
    expect(await chamarComRetryUnicoEm401({ tentar: otherError, renovarApos401: renew })).toEqual({
      status: 500,
      corpo: "fora do ar",
      tentativas: 1,
    });
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it("⭐ renewal that responds `repetir: false` returns FIRST error with reason, no second POST", async () => {
    const tryValue = vi.fn(async () => ({ status: 401, corpo: "recusado" }));
    const renewAfter401 = vi.fn(async () => ({ repetir: false as const, motivo: "em_curso_sem_token_novo" }));

    const result = await chamarComRetryUnicoEm401({ tentar: tryValue, renovarApos401: renewAfter401 });

    expect(result).toEqual({
      status: 401,
      corpo: "recusado",
      tentativas: 1,
      motivoDaRenovacao: "em_curso_sem_token_novo",
    });
    expect(tryValue).toHaveBeenCalledTimes(1);
  });
});
