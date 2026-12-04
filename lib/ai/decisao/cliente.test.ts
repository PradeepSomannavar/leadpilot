import { describe, expect, it, vi } from "vitest";



const envMock = vi.hoisted(() => ({ JEV_API_BASE_URL: "" as string | undefined }));
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

import { decidir, MODELO_DO_JEV, TETO_PADRAO_MS } from "@/lib/ai/decisao/cliente";

const KEY = "tsk_teste";
const QUESTIONS = {
  clima: { tipo: "score", instrucao: "Qual o clima?", criterios: ["péssimo", "neutro", "ótimo"] },
} as const;

function httpResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const VALID_BODY = {
  model: "jev-1.13.0",
  answers: {
    clima: {
      type: "score",
      score: 1.4,
      legend: { "0": "péssimo", "1": "neutro", "2": "ótimo" },
      probabilities: { "0": 0.1, "1": 0.4, "2": 0.5 },
      confidence: 0.82,
    },
  },
  usage: { input_tokens: 412, output_tokens: 0 },
};

describe("System One client", () => {
  it("builds the request according to the vendor contract", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(200, VALID_BODY));
    await decidir(
      { chave: KEY, estado: "cliente disse: adorei!", perguntas: QUESTIONS },
      { fetchImpl },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.typesafe.ai/v1/systemone");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;


    expect(body.model).toBe("jev-1.13.0");
    expect(MODELO_DO_JEV).toBe("jev-1.13.0");
    expect(body.state).toBe("cliente disse: adorei!");
    expect(body.questions).toEqual({
      clima: { type: "score", instructions: "Qual o clima?", criteria: ["péssimo", "neutro", "ótimo"] },
    });
  });

  it("returns the typed response with telemetry usage", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(200, VALID_BODY));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sentiment = r.respostas.clima;
    expect(sentiment?.tipo).toBe("score");
    if (sentiment?.tipo !== "score") return;
    expect(sentiment.score).toBe(1.4);
    expect(sentiment.confianca).toBe(0.82);
    expect(r.uso).toEqual({ tokensDeEntrada: 412, tokensDeSaida: 0 });
    expect(r.modelo, "a versão que DE FATO respondeu vai à telemetria").toBe("jev-1.13.0");
  });

  it.each([

    [401, "credencial_invalida", true, false],
    [403, "credencial_invalida", true, false],
    [402, "sem_credito", true, false],


    [404, "sem_credito", true, false],
    [400, "contrato_invalido", true, true],
    [422, "contrato_invalido", true, true],
    [429, "limite_de_taxa", false, false],
    [529, "provedor_sobrecarregado", false, false],
    [500, "provedor_indisponivel", false, false],
    [503, "provedor_indisponivel", false, false],
  ] as const)(
    "HTTP %i does not throw — reason %s, requiresAction %s, ourFault %s",
    async (status, reason, requiresAction, ourFault) => {
      const fetchImpl = vi.fn().mockResolvedValue(httpResponse(status, { error: "x" }));
      const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.motivo).toBe(reason);
      expect(r.exigeAcao).toBe(requiresAction);
      expect(r.defeitoNosso).toBe(ourFault);
      expect(r.status).toBe(status);
    },
  );

  it("401 is NOT our fault: a revoked key requires operator action", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(401, {}));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok === false && r.defeitoNosso).toBe(false);
    expect(r.ok === false && r.exigeAcao).toBe(true);
  });

  it("passes retry-after seconds to the circuit breaker", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(429, {}, { "retry-after": "30" }));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok === false && r.retryAfterMs).toBe(30_000);
  });

  it("passes retry-after as an HTTP date", async () => {
    const fromHere = new Date(Date.now() + 60_000).toUTCString();
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(429, {}, { "retry-after": fromHere }));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;

    expect(r.retryAfterMs).toBeGreaterThan(58_000);
    expect(r.retryAfterMs).toBeLessThanOrEqual(60_000);
  });

  it("without retry-after, invents no wait", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(429, {}));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.retryAfterMs).toBeUndefined();
  });

  it("cuts off a slow vendor at the default 1,5 s cap", async () => {
    expect(TETO_PADRAO_MS).toBe(1_500);
    vi.useFakeTimers();
    try {

      const fetchImpl = vi.fn(
        (_url: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      );
      const promise = decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
      await vi.advanceTimersByTimeAsync(1_499);
      let finished = false;
      void promise.then(() => {
        finished = true;
      });
      await Promise.resolve();
      expect(finished, "não pode desistir antes do teto").toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const r = await promise;
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.motivo).toBe("provedor_indisponivel");
      expect(r.exigeAcao, "lentidão passa sozinha").toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the API base comes from the installation (e2e stub); empty means default", async () => {
    envMock.JEV_API_BASE_URL = "http://127.0.0.1:4010/";
    try {
      const fetchImpl = vi.fn().mockResolvedValue(httpResponse(200, VALID_BODY));
      await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
      expect(String(fetchImpl.mock.calls[0]![0])).toBe("http://127.0.0.1:4010/v1/systemone");
    } finally {
      envMock.JEV_API_BASE_URL = "";
    }
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(200, VALID_BODY));
    await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("https://api.typesafe.ai/v1/systemone");
  });

  it("network failure does not throw", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("fetch failed"));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("provedor_indisponivel");
  });

  it("an out-of-contract body does not throw or invent a response", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(200, { answers: { clima: { type: "?" } } }));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("resposta_ilegivel");
  });

  it("a 200 HTML proxy page is unreadable response, not downtime", async () => {


    const fetchImpl = vi.fn().mockResolvedValue(
      new Response("<html>bad gateway</html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("resposta_ilegivel");
    expect(r.status).toBe(200);
  });

  it("without a key, never leaves the machine", async () => {
    const fetchImpl = vi.fn();
    const r = await decidir({ chave: "", estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("sem_credencial");
    expect(fetchImpl, "sem credencial não se gasta requisição").not.toHaveBeenCalled();
  });

  it("422 is our fault; vendor overload is not", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(httpResponse(422, { error: "malformed" }));
    const r = await decidir({ chave: KEY, estado: "x", perguntas: QUESTIONS }, { fetchImpl });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.defeitoNosso, "422 sinaliza pergunta malformada nossa").toBe(true);

    const unavailable = await decidir(
      { chave: KEY, estado: "x", perguntas: QUESTIONS },
      { fetchImpl: vi.fn().mockResolvedValue(httpResponse(529, {})) },
    );
    expect(unavailable.ok).toBe(false);
    if (unavailable.ok) return;
    expect(unavailable.defeitoNosso).toBe(false);
  });
});
