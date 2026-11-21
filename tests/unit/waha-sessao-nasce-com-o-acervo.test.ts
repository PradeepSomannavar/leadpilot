import { afterEach, describe, expect, it, vi } from "vitest";

import { CONVERSAS_IGNORADAS, WahaClient } from "@/lib/waha/client";

interface Chamada {
  metodo: string;
  caminho: string;
  corpo: Record<string, unknown> | null;
}

/** A sessão que o dublê "tem" do lado do canal. `null` = ainda não existe. */
interface SessaoDoDuble {
  name: string;
  status: string;
  engine: string;
  config: Record<string, unknown> | null;
}

function instrumentarWaha(inicial: SessaoDoDuble | null) {
  let sessao = inicial;
  const chamadas: Chamada[] = [];

  const corpo = (init?: RequestInit): Record<string, unknown> | null =>
    init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;

  const fetchFalso = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const caminho = new URL(String(url)).pathname;
    const metodo = (init?.method ?? "GET").toUpperCase();
    const enviado = corpo(init);
    chamadas.push({ metodo, caminho, corpo: enviado });

    const responder = (status: number, dados: unknown) =>
      ({ ok: status >= 200 && status < 300, status, json: async () => dados }) as unknown as Response;

    if (metodo === "POST" && caminho === "/api/sessions") {
      if (sessao) {
        return responder(422, {
          statusCode: 422,
          error: "Unprocessable Entity",
          message: `Session '${sessao.name}' already exists. Use PUT to update it.`,
        });
      }
      sessao = {
        name: String(enviado?.name ?? ""),
        status: "SCAN_QR_CODE",
        engine: "NOWEB",
        config: (enviado?.config as Record<string, unknown> | undefined) ?? null,
      };
      return responder(201, sessao);
    }

    if (metodo === "GET" && caminho.startsWith("/api/sessions/")) {
      if (!sessao) return responder(404, { statusCode: 404, error: "Not Found", message: "Session not found" });
      return responder(200, sessao);
    }

    if (metodo === "PUT" && caminho.startsWith("/api/sessions/")) {
      if (!sessao) return responder(404, { statusCode: 404, error: "Not Found", message: "Session not found" });
      sessao = { ...sessao, config: (enviado?.config as Record<string, unknown> | undefined) ?? null };
      return responder(200, sessao);
    }

    if (metodo === "POST" && caminho.endsWith("/start")) {
      if (!sessao) return responder(404, { statusCode: 404, error: "Not Found", message: "Session not found" });
      sessao = { ...sessao, status: "WORKING" };
      return responder(200, sessao);
    }

    return responder(500, { erro: `rota não dublada: ${metodo} ${caminho}` });
  });

  vi.stubGlobal("fetch", fetchFalso);
  return { chamadas, sessaoAtual: () => sessao };
}

const CLIENTE = () => new WahaClient("http://canal.local", "chave-de-teste");
const ACERVO = { store: { enabled: true, fullSync: true } };
const ACERVO_DESLIGADO = { store: { enabled: false, fullSync: false } };
const WEBHOOKS = [{ url: "https://crm.local/webhook", events: ["message.any"] }];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a criação da sessão do WhatsApp", () => {
  it("COM a opção ligada, o corpo leva o acervo do histórico junto com o filtro", async () => {
    const { chamadas } = instrumentarWaha(null);

    await CLIENTE().startSession("s1", { guardarHistorico: true });

    const criacao = chamadas.find((c) => c.metodo === "POST" && c.caminho === "/api/sessions");
    expect(criacao?.corpo?.config).toEqual({
      ignore: CONVERSAS_IGNORADAS,
      noweb: ACERVO,
    });
  });

  it("SEM a opção (padrão), o corpo continua sem store nenhum — a decisão da #999", async () => {
    const { chamadas } = instrumentarWaha(null);

    await CLIENTE().startSession("s1");

    const criacao = chamadas.find((c) => c.metodo === "POST" && c.caminho === "/api/sessions");
    expect(criacao?.corpo?.config).toEqual({ ignore: CONVERSAS_IGNORADAS });
    expect(JSON.stringify(criacao?.corpo)).not.toContain("noweb");
  });

  it("o createSession direto também leva o acervo quando a conexão pediu", async () => {
    const { chamadas } = instrumentarWaha(null);

    await CLIENTE().createSession("s2", { guardarHistorico: true });

    const criacao = chamadas.find((c) => c.metodo === "POST" && c.caminho === "/api/sessions");
    expect((criacao?.corpo?.config as Record<string, unknown>)?.noweb).toEqual(ACERVO);
  });
});

describe("ligar (e desligar) depois, sem desconectar", () => {
  it("a convergência grava o store na sessão que já existe e preserva o resto da config", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "WORKING",
      engine: "NOWEB",
      config: { ignore: CONVERSAS_IGNORADAS, webhooks: WEBHOOKS },
    });

    const aplicou = await CLIENTE().convergirConfigDaSessao("s1", { guardarHistorico: true });

    expect(aplicou).toBe(true);
    const put = chamadas.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({
      ignore: CONVERSAS_IGNORADAS,
      noweb: ACERVO,
      webhooks: WEBHOOKS,
    });
  });

  it("desligar depois (false EXPLÍCITO, o PATCH da tela) tira o acervo pelo mesmo caminho, sem apagar filtro nem webhook", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "WORKING",
      engine: "NOWEB",
      config: { ignore: CONVERSAS_IGNORADAS, noweb: ACERVO, webhooks: WEBHOOKS },
    });

    const aplicou = await CLIENTE().convergirConfigDaSessao("s1", { guardarHistorico: false });

    expect(aplicou).toBe(true);
    const put = chamadas.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({
      ignore: CONVERSAS_IGNORADAS,
      noweb: ACERVO_DESLIGADO,
      webhooks: WEBHOOKS,
    });
  });

  it("quem está com o acervo ligado e reconecta NÃO leva um PUT à toa (sem restart)", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: CONVERSAS_IGNORADAS, noweb: ACERVO },
    });

    const resultado = await CLIENTE().startSession("s1", { guardarHistorico: true });

    expect(resultado.status).toBe("WORKING");
    expect(chamadas.some((c) => c.metodo === "PUT")).toBe(false);
  });

  it("quem nunca ligou nada continua subindo sem PUT — número pareado não é afetado", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: CONVERSAS_IGNORADAS },
    });

    const resultado = await CLIENTE().startSession("s1");

    expect(resultado.status).toBe("WORKING");
    expect(chamadas.some((c) => c.metodo === "PUT")).toBe(false);
  });

  it("a opção ligada num número já pareado chega pelo start, mesmo com o filtro certo", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: CONVERSAS_IGNORADAS, webhooks: WEBHOOKS },
    });

    const resultado = await CLIENTE().startSession("s1", { guardarHistorico: true });

    expect(resultado.status).toBe("WORKING");
    const put = chamadas.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({
      ignore: CONVERSAS_IGNORADAS,
      noweb: ACERVO,
      webhooks: WEBHOOKS,
    });
  });
});

describe("sem a opção, o store fica como o canal o encontrou", () => {
  it("store ligado por fora + reconexão sem a opção = nenhum PUT", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: CONVERSAS_IGNORADAS, noweb: ACERVO },
    });

    const resultado = await CLIENTE().startSession("s1");

    expect(resultado.status).toBe("WORKING");
    expect(chamadas.some((c) => c.metodo === "PUT")).toBe(false);
  });

  it("sessão legada sem filtro + store ligado por fora: o PUT grava o filtro e preserva o store", async () => {
    const { chamadas } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { noweb: ACERVO, webhooks: WEBHOOKS },
    });

    await CLIENTE().startSession("s1");

    const put = chamadas.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({ ignore: CONVERSAS_IGNORADAS, noweb: ACERVO, webhooks: WEBHOOKS });
  });
});
