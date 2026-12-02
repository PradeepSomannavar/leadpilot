import { beforeEach, describe, expect, it, vi } from "vitest";


const database = vi.hoisted(() => ({

  settings: null as Record<string, unknown> | null,
  linha: null as Record<string, unknown> | null,
  erro: null as { name: string; message: string } | null,
  chamadas: [] as Array<[string, ...unknown[]]>,
}));
const decryption = vi.hoisted(() => ({ falha: false }));
const warnings = vi.hoisted(() => [] as Array<[string, Record<string, unknown>]>);

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      database.chamadas.push(["from", table]);
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "not", "order", "limit"]) {
        chain[method] = (...args: unknown[]) => {
          database.chamadas.push([method, ...args]);
          return chain;
        };
      }
      chain.maybeSingle = async () =>
        table === "organizations"
          ? { data: database.settings === null ? null : { settings: database.settings }, error: null }
          : { data: database.linha, error: database.erro };
      return chain;
    },
  }),
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: (v: unknown) => v,
  decryptKey: (c: { ciphertext: unknown }) => {
    if (decryption.falha) throw Object.assign(new Error("apikey_segredo_que_nao_pode_vazar"), { name: "DecryptError" });
    return `decifrada:${String(c.ciphertext)}`;
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    warn: (msg: string, ctx: Record<string, unknown>) => warnings.push([msg, ctx]),
    info: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  },
}));

import { chaveDaOrganizacao, decidirNoPonto } from "@/lib/ai/decisao/ponto";


const ENABLED = {
  jev: {
    ligado: true,
    modo: "observacao",
    aceite: { em: "2026-09-23T12:00:00.000Z", por: "22222222-2222-4222-8222-222222222222" },
  },
};

beforeEach(() => {
  database.settings = ENABLED;
  database.linha = null;
  database.erro = null;
  database.chamadas.length = 0;
  decryption.falha = false;
  warnings.length = 0;
});

const QUESTIONS = {
  clima: { tipo: "score", instrucao: "Qual o clima?", criterios: ["ruim", "neutro", "bom"] },
} as const;

const VALID_BODY = {
  model: "jev-1.13.0",
  answers: {
    clima: { type: "score", score: 2.0, legend: {}, probabilities: { "2": 1 }, confidence: 0.9 },
  },
  usage: { input_tokens: 100, output_tokens: 0 },
};

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("decidirNoPonto", () => {
  it("without credentials, no bytes leave and no timeout is awaited", async () => {
    const fetchImpl = vi.fn();
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "oi", perguntas: QUESTIONS },
      { buscarChave: async () => null, fetchImpl },
    );

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("sem_credencial");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("with credentials, decides and returns telemetry usage", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok(VALID_BODY));
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "adorei!", perguntas: QUESTIONS },
      { buscarChave: async () => "tsk_x", fetchImpl },
    );

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.respostas.clima?.tipo).toBe("score");
    expect(r.uso.tokensDeEntrada).toBe(100);
    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init as RequestInit & { headers: Record<string, string> }).headers.Authorization).toBe("Bearer tsk_x");
  });

  it("credentials are fetched PER ORGANIZATION, never from a global key", async () => {
    const fetchKey = vi.fn().mockResolvedValue("tsk_x");
    await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-42", estado: "x", perguntas: QUESTIONS },
      { buscarChave: fetchKey, fetchImpl: vi.fn().mockResolvedValue(ok(VALID_BODY)) },
    );
    expect(fetchKey).toHaveBeenCalledWith("org-42");
  });

  it("a destination outside the allowlist fails closed without throwing", async () => {
    const fetchImpl = vi.fn();
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "x", perguntas: QUESTIONS },
      { buscarChave: async () => "tsk_x", fetchImpl, hostsPermitidos: ["exemplo.invalido"] },
    );

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("provedor_indisponivel");
    expect(fetchImpl, "egress bloqueado não chega a fazer a requisição").not.toHaveBeenCalled();
  });

  it("vendor failure does not throw: the call site follows the current path", async () => {
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "x", perguntas: QUESTIONS },
      {
        buscarChave: async () => "tsk_x",
        fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 529 })),
      },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("provedor_sobrecarregado");
    expect(r.defeitoNosso).toBe(false);
  });
});

describe("decidirNoPonto — the deadline covers key lookup", () => {
  it("a key not returned within the deadline means Jev timed out without waiting for the read", async () => {
    const fetchImpl = vi.fn();
    const start = Date.now();
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "x", perguntas: QUESTIONS, tetoMs: 50 },
      { buscarChave: () => new Promise((resolveValue) => setTimeout(() => resolveValue("tsk_x"), 2_500)), fetchImpl },
    );
    expect(Date.now() - start).toBeLessThan(1_000);
    expect(r.ok).toBe(false);
    if (r.ok) return;

    expect(r.motivo).toBe("provedor_indisponivel");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("the call receives only the remaining deadline", async () => {
    const start = Date.now();
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "x", perguntas: QUESTIONS, tetoMs: 300 },
      {
        buscarChave: () => new Promise((resolveValue) => setTimeout(() => resolveValue("tsk_x"), 200)),

        fetchImpl: (_u, init) =>
          new Promise((_ok, fail) => init?.signal?.addEventListener("abort", () => fail(new Error("abortado")))),
      },
    );
    expect(Date.now() - start).toBeLessThan(600);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("provedor_indisponivel");
  });

  it("control: fast key and vendor reply normally", async () => {
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "x", perguntas: QUESTIONS, tetoMs: 300 },
      { buscarChave: async () => "tsk_x", fetchImpl: vi.fn().mockResolvedValue(ok(VALID_BODY)) },
    );
    expect(r.ok).toBe(true);
  });
});

describe("chaveDaOrganizacao — only that company Jev key", () => {
  const ORG = "33333333-3333-4333-8333-333333333333";
  const SENTIMENT_POINT = "sentiment_classify";

  describe("only with that point task running", () => {
    const CREDENTIAL = { api_key_encrypted: "cifra", api_key_iv: "iv", api_key_tag: "tag" };

    it("task disabled: an enabled switch still neither reads nor sends the key", async () => {
      database.settings = { jev: { ...ENABLED.jev, tarefas: { clima: { estado: "desligada" } } } };
      database.linha = CREDENTIAL;
      const fetchImpl = vi.fn();
      const r = await decidirNoPonto(
        { ponto: SENTIMENT_POINT, organizationId: ORG, estado: "x", perguntas: QUESTIONS },
        { fetchImpl },
      );
      expect(r.ok === false && r.motivo).toBe("sem_credencial");
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(database.chamadas).not.toContainEqual(["from", "ai_provider_credentials"]);
    });

    it("with a point and another paused-task question in the package, nothing leaves; running allows it (control)", async () => {
      const withRequest = {
        ...QUESTIONS,
        humano: { tipo: "noul", instrucao: "pede uma pessoa?" },
      } as const;
      database.settings = { jev: { ...ENABLED.jev, tarefas: { humano: { estado: "desligada" } } } };
      database.linha = CREDENTIAL;
      const fetchImpl = vi.fn();
      const r = await decidirNoPonto(
        { ponto: SENTIMENT_POINT, organizationId: ORG, estado: "x", perguntas: withRequest },
        { fetchImpl },
      );
      expect(r.ok === false && r.motivo).toBe("sem_credencial");
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(database.chamadas).not.toContainEqual(["from", "ai_provider_credentials"]);

      database.settings = ENABLED;
      fetchImpl.mockResolvedValue(ok({ ...VALID_BODY, answers: { ...VALID_BODY.answers, humano: { type: "noul", noul: 0.2 } } }));
      const running = await decidirNoPonto(
        { ponto: SENTIMENT_POINT, organizationId: ORG, estado: "x", perguntas: withRequest },
        { fetchImpl },
      );
      expect(running.ok).toBe(true);
    });

    it("a point without a Jev task sends nothing and does not query the database", async () => {
      database.linha = CREDENTIAL;
      expect(await chaveDaOrganizacao(ORG, "stage_classifier")).toBeNull();
      expect(database.chamadas).toEqual([]);
    });

    describe("without a point, every question belongs to a task and all must be running", () => {
      const REQUESTS = {
        humano: { tipo: "noul", instrucao: "pede uma pessoa?" },
        opt_out: { tipo: "noul", instrucao: "pede para parar?" },
      } as const;

      it("one paused task sends nothing and does not even read credentials", async () => {
        database.settings = { jev: { ...ENABLED.jev, tarefas: { opt_out: { estado: "desligada" } } } };
        database.linha = CREDENTIAL;
        const fetchImpl = vi.fn();
        const r = await decidirNoPonto({ organizationId: ORG, estado: "x", perguntas: REQUESTS }, { fetchImpl });
        expect(r.ok === false && r.motivo).toBe("sem_credencial");
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(database.chamadas).not.toContainEqual(["from", "ai_provider_credentials"]);
      });

      it("both running (new, observing): key sent (control)", async () => {
        database.linha = CREDENTIAL;
        const fetchImpl = vi.fn().mockResolvedValue(
          ok({ model: "jev-1.13.0", answers: { humano: { type: "noul", noul: 0.9 }, opt_out: { type: "noul", noul: 0.1 } } }),
        );
        const r = await decidirNoPonto({ organizationId: ORG, estado: "x", perguntas: REQUESTS }, { fetchImpl });
        expect(r.ok).toBe(true);
        expect((fetchImpl.mock.calls[0]![1] as RequestInit & { headers: Record<string, string> }).headers.Authorization).toBe(
          "Bearer decifrada:cifra",
        );
      });

      it("a nontask question WITHOUT a point sends nothing and does not query the database", async () => {
        database.linha = CREDENTIAL;
        const fetchImpl = vi.fn();

        const withDot = await decidirNoPonto({ organizationId: ORG, estado: "x", perguntas: { clima: QUESTIONS.clima } }, { fetchImpl });
        expect(withDot.ok === false && withDot.motivo).toBe("sem_credencial");
        const withoutQuestion = await decidirNoPonto({ organizationId: ORG, estado: "x", perguntas: {} }, { fetchImpl });
        expect(withoutQuestion.ok === false && withoutQuestion.motivo).toBe("sem_credencial");
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(database.chamadas).toEqual([]);
      });
    });

    it("observing or deciding task: key sent (control)", async () => {
      for (const state of ["observando", "decidindo"]) {
        database.settings = { jev: { ...ENABLED.jev, tarefas: { clima: { estado: state } } } };
        database.linha = CREDENTIAL;
        expect(await chaveDaOrganizacao(ORG, SENTIMENT_POINT)).toBe("decifrada:cifra");
      }
    });
  });

  it("reads the newest ACTIVE VALIDATED typesafe credential filtered by organization", async () => {
    database.linha = { api_key_encrypted: "cifra", api_key_iv: "iv", api_key_tag: "tag" };
    const key = await chaveDaOrganizacao(ORG, SENTIMENT_POINT);

    expect(key).toBe("decifrada:cifra");
    expect(database.chamadas).toContainEqual(["from", "ai_provider_credentials"]);
    // Service role passa por cima da RLS: sem este filtro, a chave de outra
    // empresa pagaria a conta desta.
    expect(database.chamadas).toContainEqual(["eq", "organization_id", ORG]);
    expect(database.chamadas).toContainEqual(["eq", "provider", "typesafe"]);
    expect(database.chamadas).toContainEqual(["eq", "is_active", true]);
    expect(database.chamadas).toContainEqual(["not", "validated_at", "is", null]);
    expect(database.chamadas).toContainEqual(["order", "created_at", { ascending: false }]);
  });

  it("without credentials, returns null quietly", async () => {
    expect(await chaveDaOrganizacao(ORG, SENTIMENT_POINT)).toBeNull();
    expect(warnings).toEqual([]);
  });

  it("failed reads return null and leave a trace", async () => {
    database.erro = { name: "PostgrestError", message: "relation does not exist" };
    expect(await chaveDaOrganizacao(ORG, SENTIMENT_POINT)).toBeNull();
    expect(warnings).toHaveLength(1);
  });

  it("broken decryption returns null; logs only the error CLASS", async () => {
    database.linha = { api_key_encrypted: "cifra", api_key_iv: "iv", api_key_tag: "tag" };
    decryption.falha = true;
    expect(await chaveDaOrganizacao(ORG, SENTIMENT_POINT)).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).not.toContain("apikey_segredo");
    expect(warnings[0]![1].erro).toBe("DecryptError");
  });

  it("the point default path delivers the decrypted key to the vendor", async () => {
    database.linha = { api_key_encrypted: "cifra", api_key_iv: "iv", api_key_tag: "tag" };
    const fetchImpl = vi.fn().mockResolvedValue(ok(VALID_BODY));
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: ORG, estado: "x", perguntas: QUESTIONS },
      { fetchImpl },
    );
    expect(r.ok).toBe(true);
    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init as RequestInit & { headers: Record<string, string> }).headers.Authorization).toBe(
      "Bearer decifrada:cifra",
    );
  });

  describe("only with the switch enabled (LGPD): storing a key is not consent", () => {
    const CREDENTIAL = { api_key_encrypted: "cifra", api_key_iv: "iv", api_key_tag: "tag" };

    it.each([
      ["nada gravado", {}],
      ["desligado", { jev: { ligado: false, modo: "decide", aceite: ENABLED.jev.aceite } }],
      ["ligado SEM o aceite do administrador", { jev: { ligado: true, modo: "decide", aceite: null } }],
      ["config torta", { jev: "sim" }],
    ])("%s: the validated key is not sent", async (_label, settings) => {
      database.settings = settings;
      database.linha = CREDENTIAL;
      expect(await chaveDaOrganizacao(ORG, SENTIMENT_POINT)).toBeNull();

      expect(warnings).toEqual([]);
      expect(database.chamadas).not.toContainEqual(["from", "ai_provider_credentials"]);
    });

    it("reads THIS organization switch", async () => {
      database.linha = CREDENTIAL;
      await chaveDaOrganizacao(ORG, SENTIMENT_POINT);
      expect(database.chamadas).toContainEqual(["from", "organizations"]);
      expect(database.chamadas).toContainEqual(["eq", "id", ORG]);
    });

    it("a missing organization counts as disabled", async () => {
      database.settings = null;
      database.linha = CREDENTIAL;
      expect(await chaveDaOrganizacao(ORG, SENTIMENT_POINT)).toBeNull();
    });

    it("with a validated key and disabled Jev, the default path stays on the machine", async () => {


      database.settings = {};
      database.linha = CREDENTIAL;
      const fetchImpl = vi.fn();
      const r = await decidirNoPonto(
        { ponto: "sentiment_classify", organizationId: ORG, estado: "x", perguntas: QUESTIONS },
        { fetchImpl },
      );
      expect(r.ok === false && r.motivo).toBe("sem_credencial");
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  it("without a database credential, the default path stays on the machine", async () => {
    const fetchImpl = vi.fn();
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: ORG, estado: "x", perguntas: QUESTIONS },
      { fetchImpl },
    );
    expect(r.ok === false && r.motivo).toBe("sem_credencial");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("the egress allowlist derives from the same client base", () => {
  it("the configured base (e2e stub) passes the allowlist and receives the call", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok(VALID_BODY));
    const r = await decidirNoPonto(
      { ponto: "sentiment_classify", organizationId: "org-1", estado: "x", perguntas: QUESTIONS },
      { buscarChave: async () => "tsk_x", fetchImpl, baseUrl: "http://127.0.0.1:4010" },
    );
    expect(r.ok).toBe(true);
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("http://127.0.0.1:4010/v1/systemone");
  });
});
