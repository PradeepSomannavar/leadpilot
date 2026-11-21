import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SESSAO = {
  id: "sess-1",
  organization_id: "org-1",
  waha_session_name: "default",
  webhook_secret_encrypted: "\\x00",
  status: "WORKING",
  is_warmup_complete: true,
  warmup_started_at: null,
};

const TOKEN = "token-da-rota-de-producao-0001";

const arquivados: Record<string, unknown>[] = [];
const despachados: unknown[] = [];
let autenticacao: { ok: true; signatureVerified: boolean } | { ok: false; reason: string } = {
  ok: true,
  signatureVerified: true,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      // A rota lê o id da linha arquivada (`insert().select("id")`) e depois grava
      // o desfecho nela (`update().eq("id", …)`) — ver `lib/waha/desfecho-do-webhook.ts`.
      insert: (linha: Record<string, unknown>) => {
        arquivados.push(linha);
        return { select: () => ({ maybeSingle: async () => ({ data: { id: "log-1" }, error: null }) }) };
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    rpc: async () => ({ data: "segredo-decifrado-longo", error: null }),
  }),
}));

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => ({ data: SESSAO, error: null }),
}));

vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

vi.mock("@/lib/waha/webhook-auth", () => ({
  authenticateWahaWebhook: () => autenticacao,
}));

vi.mock("@/lib/waha/ingest", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchWahaEvent: async (_a: unknown, _s: unknown, envelope: unknown) => {
    despachados.push(envelope);
  },
}));

import { logger } from "@/lib/logger";
import { POST as postGlobal } from "@/app/api/v1/webhooks/waha/route";
import { POST as postPorToken } from "@/app/api/v1/webhooks/waha/[token]/route";
import { limparMemoriaDeSessoes } from "@/lib/waha/sessao-do-webhook";

const pedido = (corpo: unknown) =>
  ({
    text: async () => (typeof corpo === "string" ? corpo : JSON.stringify(corpo)),
    headers: new Headers({ "x-webhook-hmac": "sha512=abc" }),
  }) as never;

const ROTAS = [
  { nome: "global", nivelDoEstagio1: "error", chamar: (corpo: unknown) => postGlobal(pedido(corpo)) },
  {
    nome: "por token",
    nivelDoEstagio1: "warn",
    chamar: (corpo: unknown) => postPorToken(pedido(corpo), { params: Promise.resolve({ token: TOKEN }) }),
  },
] as const;

const EVENTO_VALIDO = {
  event: "message",
  session: "default",
  payload: { id: "wamid.OK", from: "5531988887777@c.us", body: "oi" },
};

/** Um telefone que, se aparecer no arquivo, é dado de cliente vazado. */
const TELEFONE = "5531988887777";

let avisos: ReturnType<typeof vi.spyOn>;
let erros: ReturnType<typeof vi.spyOn>;

/** Os níveis em que a recusa de um estágio foi registrada, na ordem. */
const niveisDoEstagio = (estagio: "roteamento" | "conteudo"): string[] => {
  const niveis: string[] = [];
  for (const [nivel, espiao] of [
    ["warn", avisos],
    ["error", erros],
  ] as const) {
    for (const chamada of espiao.mock.calls) {
      const ctx = chamada[1] as { estagio?: string } | undefined;
      if (ctx?.estagio === estagio) niveis.push(nivel);
    }
  }
  return niveis;
};

beforeEach(() => {
  // A sessão `default` é reutilizada entre casos.
  limparMemoriaDeSessoes();
  arquivados.length = 0;
  despachados.length = 0;
  autenticacao = { ok: true, signatureVerified: true };
  avisos = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  erros = vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("item 1 — a rota por token não recusa, antes de arquivar, o que ela não usa", () => {
  it("`session` de tipo errado passa pelo estágio 1 e o corpo cru chega ao arquivo", async () => {
    const corpo = { event: "message", session: 1, payload: { id: "wamid.SESS", from: "5531@c.us" } };

    await postPorToken(pedido(corpo), { params: Promise.resolve({ token: TOKEN }) });

    expect(arquivados, "o estágio 1 recusou a sessão e o corpo cru não foi arquivado").toHaveLength(1);
    expect(arquivados[0]).toMatchObject({
      raw_body: JSON.stringify(corpo),
      webhook_path_token: TOKEN,
      event_type: "message",
      external_id: "wamid.SESS",
    });
    expect(niveisDoEstagio("roteamento"), "a recusa veio do estágio 1").toEqual([]);
  });

  it("o que a sessão de tipo errado AINDA custa ali: o estágio 2 a recusa, e a linha diz isso", async () => {
    const corpo = { event: "message", session: 1, payload: { id: "wamid.SESS" } };

    const res = await postPorToken(pedido(corpo), { params: Promise.resolve({ token: TOKEN }) });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { details: { campos: ["session"] } } });
    expect(arquivados).toHaveLength(1);
    expect(arquivados[0]).toMatchObject({ status: "error" });
    expect(String(arquivados[0]?.error_message)).toContain("session");
    expect(despachados).toHaveLength(0);
  });

  it("o estágio 1 da rota por token segue recusando o id, que vai numa coluna do arquivo", async () => {
    const res = await postPorToken(pedido({ event: "message", payload: { id: 2 } }), {
      params: Promise.resolve({ token: TOKEN }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { details: { campos: ["payload.id"] } } });
    expect(arquivados).toHaveLength(0);
  });

  it("a rota GLOBAL continua recusando a sessão no estágio 1 — lá é ela que resolve a organização", async () => {
    const res = await postGlobal(pedido({ event: "message", session: 1, payload: { id: "x" } }));

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { details: { campos: ["session"] } } });
    expect(arquivados).toHaveLength(0);
  });

  it("nada é gravado antes da autenticação: assinatura recusada é 401 e arquivo vazio", async () => {
    autenticacao = { ok: false, reason: "invalid_signature" };

    const res = await postPorToken(pedido(EVENTO_VALIDO), { params: Promise.resolve({ token: TOKEN }) });

    expect(res.status).toBe(401);
    expect(arquivados).toHaveLength(0);
    expect(despachados).toHaveLength(0);
  });
});

describe.each(ROTAS)("rota $nome", ({ chamar, nivelDoEstagio1 }) => {
  describe("item 2 — a recusa do contrato deixa rastro distinguível no arquivo", () => {
    it("recusa do estágio 2: linha `error` com os NOMES dos campos, sem os valores", async () => {
      const corpo = {
        event: "message",
        session: "default",
        payload: { id: "wamid.RECUSADO", from: Number(TELEFONE), timestamp: TELEFONE.repeat(1500) },
      };

      const res = await chamar(corpo);

      expect(res.status).toBe(400);
      expect(arquivados, "o corpo cru se perdeu — o AC do PRD §3.3 manda arquivar").toHaveLength(1);
      const linha = arquivados[0] ?? {};
      expect(linha.raw_body).toBe(JSON.stringify(corpo));
      expect(linha.status, "a recusa gravou a mesma palavra de um evento que deu certo").toBe("error");
      const mensagem = String(linha.error_message);
      expect(mensagem, "o prefixo que a spec manda usar sumiu da linha arquivada").toMatch(
        /^contrato_violado: /,
      );
      expect(mensagem).toContain("payload.from");
      expect(mensagem).toContain("payload.timestamp");
      expect(mensagem, "o valor recusado (dado de cliente) vazou para o arquivo").not.toContain(TELEFONE);
      expect(despachados).toHaveLength(0);
    });

    it("evento dentro do contrato segue `received`, sem mensagem de erro", async () => {
      const res = await chamar(EVENTO_VALIDO);

      expect(res.status).toBe(200);
      expect(arquivados).toHaveLength(1);
      expect(arquivados[0]?.status).toBe("received");
      expect(arquivados[0]?.error_message ?? null).toBeNull();
      // O estágio 1 de cada rota é LOOSE: o dispatch recebe o corpo inteiro,
      // sem campo perdido no caminho.
      expect(despachados).toEqual([EVENTO_VALIDO]);
    });
  });

  describe("item 5 — o nível do log acompanha quem pode provocá-lo", () => {
    it("recusa do estágio 1 sai no nível de quem alcança AQUELA rota", async () => {
      const res = await chamar({ event: "message", session: "default", payload: { id: 2 } });

      expect(res.status).toBe(400);
      expect(niveisDoEstagio("roteamento")).toEqual([nivelDoEstagio1]);
    });

    it("recusa do estágio 2 (depois da autenticação) continua `error` — ali é o fio que mudou", async () => {
      const res = await chamar({ event: "message", session: "default", payload: { id: "x", from: 5 } });

      expect(res.status).toBe(400);
      expect(niveisDoEstagio("conteudo")).toEqual(["error"]);
    });
  });
});
