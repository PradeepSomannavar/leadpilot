// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Mesmo mock de `tests/unit/busca-vazia-nao-e-sucesso.test.ts`: a auditoria é
// a trilha que o painel de capacidades lê, então ela é observada, não sussurrada.
const auditSpy = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditSpy(e) }));

vi.mock("node:dns/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:dns/promises")>();
  return { ...real, lookup: vi.fn(real.lookup) };
});

// A chave de cifragem da instalação tem de existir ANTES de `lib/env.ts` ser
// carregado — é ela que a descoberta usa para ABRIR a chave das colunas.
vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";
import {
  CABECALHOS_DO_CONTATO,
  chamarFerramentaRemota,
  fetchDeSaida,
  listarFerramentasDoServidor,
} from "./chamada";
import { lookup } from "node:dns/promises";
import { carregarServidorMcpExterno, carregarServidorMcpExternoDoTurno } from "./carregar";
import { lerEndpointMcpExterno, mesclarServidorMcpExterno } from "./registro";
import { cifrarChaveMcpExterno } from "./segredo";
import { toolIdRemoto } from "./ids";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const KEY = "chave-do-erp-123";
const SENTENCE = 'Achei 5 ou mais produtos com "pelicula iphone 15".';
const DATA = {
  produtos: [{ name: "PELÍCULA 3D IPHONE 14 PRO / 15 / 15 PRO / 16", price: "79.9" }],
};

let http: Server;
let base = "";
const authorizationsReceived: Array<string | null | undefined> = [];
/** TODA requisição que chegou ao stub, com os cabeçalhos como saíram no fio. */
const requests: Array<{ metodo: string | undefined; cabecalhos: IncomingHttpHeaders }> = [];
let lastCall: { nome: unknown; argumentos: unknown } | null = null;

function respondA(message: any): any | null {
  if (message?.id === undefined || message?.method === undefined) return null;
  const { id, method, params } = message;
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        // Ecoa a versão pedida: um servidor que devolve a própria versão é
        // recusado pelo cliente, e o teste morreria por协议, não por código.
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "erp-mcp-stub", version: "1.0.0" },
      },
    };
  }
  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: [
          {
            name: "erp_achar",
            description: "Busca preço, estoque e ordem de serviço consultando o ERP.",
            inputSchema: {
              type: "object",
              properties: { consulta: { type: "string", description: "O que procurar" } },
              required: ["consulta"],
            },
            // Declara leitura de verdade (item 8): sem isto a ferramenta sairia
            // como ESCRITA e o gate de funil a recusaria por vacuidade.
            annotations: { readOnlyHint: true },
          },
        ],
      },
    };
  }
  if (method === "tools/call") {
    lastCall = { nome: params?.name, argumentos: params?.arguments };
    // Mesma chave, pedindo comissão: o ERP diz 403 (issue #2147). A permissão
    // fica lá, onde o dado mora — o cliente só propaga o recuso.
    const refused = String(params?.arguments?.consulta ?? "").includes("comissao");
    return {
      jsonrpc: "2.0",
      id,
      result: refused
        ? { content: [{ type: "text", text: "403: seu nível não alcança comissão." }], isError: true }
        : {
            content: [{ type: "text", text: SENTENCE }],
            structuredContent: DATA,
          },
    };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `método desconhecido: ${method}` } };
}

beforeAll(async () => {
  http = createServer((req, res) => {
    requests.push({ metodo: req.method, cabecalhos: req.headers });
    if (req.method === "GET") {
      res.writeHead(405).end();
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(200).end();
      return;
    }
    let body = "";
    req.on("data", (piece) => (body += piece));
    req.on("end", () => {
      authorizationsReceived.push(req.headers.authorization);
      let messages: any[] = [];
      try {
        const raw = JSON.parse(body || "[]");
        messages = Array.isArray(raw) ? raw : [raw];
      } catch {
        res.writeHead(400).end();
        return;
      }
      const responses = messages.map(respondA).filter((r) => r !== null);
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "stub-1" });
      res.end(JSON.stringify(responses.length === 1 ? responses[0] : responses));
    });
  });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
});

afterAll(async () => {
  await new Promise<void>((ok) => http.close(() => ok()));
});

beforeEach(() => {
  authorizationsReceived.length = 0;
  requests.length = 0;
  lastCall = null;
  auditSpy.mockClear();
});

const server = () => ({ endpoint: base, chave: KEY });

function fetchOfStub() {
  return fetchDeSaida(base, {
    conferirUrl: (url) => {
      if (!url.startsWith(base)) assertSafeOutboundUrl(url);
    },
    conferirIp: async (host) => {
      if (host !== "127.0.0.1") await assertSafeResolvedDestination(host);
    },
  });
}

// ─── Registro ───────────────────────────────────────────────────────────────

describe("registro in organizations.settings.mcp_externo (#2147)", () => {
  it("mescla in dois níveis and preserva the outros bolsos of the jsonb", () => {
    const settings = {
      conversions: { meta_page_id: "111" },
      proposals: { enabled: true },
      llm: { provider: "openai" },
    };

    const stored = mesclarServidorMcpExterno(settings, {
      endpoint: "https://erp.loja/mcp",
      chave: KEY,
    });

    // O outro dono de `settings` continua intacto — é o bolso compartilhado.
    expect(stored.conversions).toEqual({ meta_page_id: "111" });
    expect(stored.proposals).toEqual({ enabled: true });
    expect(stored.llm).toEqual({ provider: "openai" });
    // E o bolso do MCP externo NÃO guarda mais a chave (item 3): ela vive
    // cifrada nas colunas, que a RLS não entrega a membro nenhum.
    expect(stored.mcp_externo).toEqual({ endpoint: "https://erp.loja/mcp" });
    expect(JSON.stringify(stored)).not.toContain(KEY);

    // E a leitura devolve o que foi gravado.
    expect(lerEndpointMcpExterno(stored)).toBe("https://erp.loja/mcp");
  });

  it("endpoint vazio apaga the registro and returns the outros bolsos how estavam", () => {
    const settings = {
      conversions: { meta_page_id: "111" },
      mcp_externo: { endpoint: "https://erp.loja/mcp", chave: KEY },
    };

    const stored = mesclarServidorMcpExterno(settings, { endpoint: "", chave: "" });

    expect(stored.mcp_externo).toBeUndefined();
    expect(stored.conversions).toEqual({ meta_page_id: "111" });
    expect(lerEndpointMcpExterno(stored)).toBeNull();
  });

  it("the reading rejection what nãthe dá for chamar: without registro, URL that nãthe é http(s)", () => {
    expect(lerEndpointMcpExterno(undefined)).toBeNull();
    expect(lerEndpointMcpExterno(null)).toBeNull();
    expect(lerEndpointMcpExterno({})).toBeNull();
    expect(lerEndpointMcpExterno({ mcp_externo: { endpoint: "erp.loja/mcp" } })).toBeNull();
    expect(lerEndpointMcpExterno({ mcp_externo: { endpoint: "ftp://erp.loja" } })).toBeNull();
    expect(lerEndpointMcpExterno({ mcp_externo: { endpoint: 12 } })).toBeNull();
  });

  it("endereçthe with SEGREDO DENTRO nãthe é registrável (item 5)", () => {
    expect(lerEndpointMcpExterno({ mcp_externo: { endpoint: "https://erp.loja/mcp?token=abc" } })).toBeNull();
    expect(lerEndpointMcpExterno({ mcp_externo: { endpoint: "https://erp.loja/mcp#abc" } })).toBeNull();
    expect(lerEndpointMcpExterno({ mcp_externo: { endpoint: "***@erp.loja/mcp" } })).toBeNull();
  });
});

// ─── Descoberta (a ponte entre registro e turno) ────────────────────────────

describe("descoberta of the tools anunciadas (#2147)", () => {
  function databaseWith(settings: unknown) {
    // A linha devolvida traz as QUATRO colunas cifradas: é por elas que a chave
    // abre (migration 0580) — o jsonb não tem chave nenhuma para entregar.
    const encrypted = cifrarChaveMcpExterno(KEY);
    const ids: Array<string | undefined> = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (column: string, value: unknown) =>
        (ids.push(column === "id" ? (value as string) : undefined), chain),
      maybeSingle: async () => ({ data: { settings, ...encrypted }, error: null }),
    };
    return { ids, cliente: { from: () => chain } as never };
  }

  it("without registro returns null and nãthe contata rede none", async () => {
    const { cliente: customer } = databaseWith({ proposals: { enabled: true } });
    expect(await carregarServidorMcpExterno(customer, ORG)).toBeNull();
  });

  it("the reading é SEMPRE by the organizaçãthe of the turno, NEVER by the id vindo of fora (item 2)", async () => {
    const first = databaseWith({ mcp_externo: { endpoint: base } });
    const second = databaseWith({ mcp_externo: { endpoint: base } });
    await carregarServidorMcpExterno(first.cliente, "00000000-0000-4000-8000-000000000001");
    await carregarServidorMcpExterno(second.cliente, "00000000-0000-4000-8000-000000000002");
    expect(first.ids).toEqual(["00000000-0000-4000-8000-000000000001"]);
    expect(second.ids).toEqual(["00000000-0000-4000-8000-000000000002"]);
  });

  it("server registrado that nãthe responde returns null — the turno nãthe morre by isso", async () => {
    const { cliente: customer } = databaseWith({ mcp_externo: { endpoint: "http://127.0.0.1:1/mcp" } });
    expect(await carregarServidorMcpExterno(customer, ORG, { fetch: fetchOfStub() })).toBeNull();
  });

  it("with registro returns endpoint + chave ABERTA of the colunas and what the server anunciou", async () => {
    // A chave foi CIFRADA no banco e aberta aqui — o jsonb não a contém, e é
    // por isso que a descoberta é a prova de ponta a ponta da migration 0580.
    const { cliente: customer, ids } = databaseWith({ mcp_externo: { endpoint: base } });
    const built = await carregarServidorMcpExterno(customer, ORG, { fetch: fetchOfStub() });
    expect(built?.servidor).toEqual({ endpoint: base, chave: KEY });
    expect(built?.ferramentas.map((f) => f.name)).toEqual(["erp_achar"]);
    expect(ids).toEqual([ORG]);
  });
});

describe("without escolha in the agent, NADA abre rede (#2147, item 7)", () => {
  // Registro EXISTENTE e servidor de pé: o único motivo para não haver rede é
  // o `tool_ids` do agente não ter escolha remota.
  function databaseRegistered() {
    const queries: string[] = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({
        data: { settings: { mcp_externo: { endpoint: base } }, ...cifrarChaveMcpExterno(KEY) },
        error: null,
      }),
    };
    return { consultas: queries, cliente: { from: (t: string) => (queries.push(t), chain) } as never };
  }
  function fetchSpy() {
    const real = fetchOfStub();
    return vi.fn((...args: Parameters<typeof real>) => real(...args));
  }

  it("agent só with tools compiladas: nem database, nem fetch, nem byte in the server", async () => {
    const { consultas: queries, cliente: customer } = databaseRegistered();
    const spy = fetchSpy();
    const built = await carregarServidorMcpExternoDoTurno(customer, ORG, ["crm_search_products"], {
      fetch: spy,
    });
    expect(built).toBeNull();
    expect(spy, "abriu rede sem escolha remota no agente").not.toHaveBeenCalled();
    expect(authorizationsReceived, "o servidor remoto recebeu pedido").toEqual([]);
    expect(queries).toEqual([]);
  });

  it("with escolha remota the descoberta acontece (the gate nãthe é geral demais)", async () => {
    const { cliente: customer } = databaseRegistered();
    const spy = fetchSpy();
    const built = await carregarServidorMcpExternoDoTurno(
      customer,
      ORG,
      ["crm_search_products", toolIdRemoto("erp_achar", "leitura")],
      { fetch: spy },
    );
    expect(built?.ferramentas.map((f) => f.name)).toEqual(["erp_achar"]);
    expect(spy).toHaveBeenCalled();
    expect(authorizationsReceived.length).toBeGreaterThan(0);
  });
});

// ─── Invocação ──────────────────────────────────────────────────────────────

describe("invocaçãthe of the tool remota (#2147)", () => {
  it("lista the tools of the server with the chave in the cabeçalho", async () => {
    const tools = await listarFerramentasDoServidor(server(), { fetch: fetchOfStub() });
    expect(tools.map((f) => f.name)).toEqual(["erp_achar"]);
    expect(authorizationsReceived.at(-1)).toBe(`Bearer ${KEY}`);
  });

  it("chama and returns the frase medida in the issue, with the dados junto", async () => {
    const result = await chamarFerramentaRemota(server(), "erp_achar", {
      consulta: "pelicula iphone 15",
    }, { fetch: fetchOfStub() });

    expect(result.texto).toBe(SENTENCE);
    expect(result.dados).toEqual(DATA);
    expect(authorizationsReceived.at(-1)).toBe(`Bearer ${KEY}`);
    expect(lastCall).toMatchObject({
      nome: "erp_achar",
      argumentos: { consulta: "pelicula iphone 15" },
    });
  });

  it("the 403 of the ERP sobe how error — the permissãthe continues morando in the server", async () => {
    await expect(
      chamarFerramentaRemota(server(), "erp_achar", { consulta: "comissao" }, { fetch: fetchOfStub() }),
    ).rejects.toThrow(/403/);
  });
});

// ─── O guard de saída (item 4) ──────────────────────────────────────────────

describe("the saíof the of the processo passes by the guard anti-SSRF (#2147, item 4)", () => {
  it("without none opçãthe injetada, the loopback NÃthe leaves — the default é the guard", async () => {
    await expect(
      chamarFerramentaRemota(server(), "erp_achar", { consulta: "oi" }),
    ).rejects.toThrow(/unsafe_url|private_host/);
    expect(authorizationsReceived, "saiu byte antes da conferência").toEqual([]);
  });

  it("literal of metadados of the nuvem é recusado in the pedaçthe textual, without rede", async () => {
    const guard = fetchDeSaida("https://erp.loja/mcp");
    await expect(guard("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(
      /unsafe_url/,
    );
  });

  it("host fora of the cadastrado failure closed, before of the DNS", async () => {
    // O guard injetado SÓ relaxa o loopback; um host diferente do registrado
    // continua caindo na allowlist.
    const guard = fetchDeSaida(base, { conferirUrl: () => {} });
    await expect(guard("https://fora-da-allowlist.loja/mcp")).rejects.toThrow(/egress|fora/i);
  });

  it("host cadastrado that RESOLVE for faixa privada nãthe leaves — the peçthe of DNS é call", async () => {
    // O pedaço textual aceita `erp.loja`; quem barra o rebinding é a
    // resolução. Sem a chamada a `conferirIp`, o fetch sairia.
    const outputs: string[] = [];
    const guard = fetchDeSaida("https://erp.loja/mcp", {
      conferirUrl: () => {},
      conferirIp: async (host) => {
        throw new Error(`unsafe_url:private_ip ${host}`);
      },
      fetchImpl: (async (url: string) => {
        outputs.push(url);
        return new Response("{}");
      }) as unknown as typeof fetch,
    });
    await expect(guard("https://erp.loja/mcp")).rejects.toThrow(/private_ip erp\.loja/);
    expect(outputs, "saiu byte sem conferir o IP resolvido").toEqual([]);
  });

  it("without `conferirIp` injetado, the default resolve the host and barra the faixa privada", async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }] as never);
    const outputs: string[] = [];
    const guard = fetchDeSaida("https://erp.loja/mcp", {
      conferirUrl: () => {},
      fetchImpl: (async (url: string) => {
        outputs.push(url);
        return new Response("{}");
      }) as unknown as typeof fetch,
    });
    await expect(guard("https://erp.loja/mcp")).rejects.toThrow(/private_ip/);
    expect(vi.mocked(lookup)).toHaveBeenCalledWith("erp.loja", { all: true });
    expect(outputs, "saiu byte com o host resolvendo para 10.0.0.5").toEqual([]);
  });

  it("controle: the same default deixa sair when the host resolve for IP público", async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }] as never);
    const outputs: string[] = [];
    const guard = fetchDeSaida("https://erp.loja/mcp", {
      conferirUrl: () => {},
      fetchImpl: (async (url: string) => {
        outputs.push(url);
        return new Response("{}");
      }) as unknown as typeof fetch,
    });
    await guard("https://erp.loja/mcp");
    expect(outputs).toEqual(["https://erp.loja/mcp"]);
  });
});

// ─── O turno do agente ──────────────────────────────────────────────────────

const auth = {
  organizationId: ORG,
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function context(supabase: unknown): McpContext {
  return {
    organizationId: ORG,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId: "3f7c1e50-0000-4000-8000-000000000484",
    supabase,
  } as unknown as McpContext;
}

function databaseOfFake() {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return { from: () => chain };
}

describe("the turno of the agent enxerga and chama the tool remota (#2147)", () => {
  it("without registro nada muda: só the catálogo compilado está in the turno", () => {
    const builtLocal = pickToolsFromMcp({
      supabase: databaseOfFake() as never,
      ctx: context(databaseOfFake()),
      auth,
      toolIds: ["crm_search_products"],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
    });

    expect(Object.keys(builtLocal)).toEqual(["crm_search_products"]);
    expect(builtLocal.erp_achar).toBeUndefined();
  });

  it("with registro and ESCOLHA of the agent the remota aparece to the lado of the compiladas and executa", async () => {
    const supabase = databaseOfFake();
    const builtLocal = pickToolsFromMcp({
      supabase: supabase as never,
      ctx: context(supabase),
      auth,
      // Item 6: a remota só entra pelo `tool_ids` do agente, com o prefixo.
      toolIds: ["crm_search_products", toolIdRemoto("erp_achar", "leitura")],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      servidorMcpExterno: {
        servidor: { endpoint: base, chave: KEY },
        ferramentas: await listarFerramentasDoServidor(
          { endpoint: base, chave: KEY },
          { fetch: fetchOfStub() },
        ),
        // Junta de teste: sem ela o guard recusaria o loopback, que é
        // justamente o que o teste logo acima prova que ele faz.
        fetch: fetchOfStub(),
      },
    });

    // Enxerga: a remota AO LADO da compilada, sem substituir nenhuma.
    expect(Object.keys(builtLocal).sort()).toEqual(["crm_search_products", "erp_achar"]);

    // Chama: o mesmo seam que o turno usa (auditoria, papel e escopo valem
    // para a ferramenta remota porque ela passa pelo MESMO wrapMcpTool).
    const tool = builtLocal.erp_achar as unknown as {
      execute: (a: unknown) => Promise<unknown>;
    };
    const response = await tool.execute({ consulta: "pelicula iphone 15" });

    expect(response).toEqual({ texto: SENTENCE, dados: DATA });
    expect(lastCall?.nome).toBe("erp_achar");

    const audit = auditSpy.mock.calls.at(-1)?.[0] as {
      action?: string;
      metadata?: Record<string, unknown>;
    };
    expect(audit.action).toBe("mcp.tool_called");
    expect(audit.metadata).toMatchObject({ tool_name: "erp_achar", success: true });
  });

  it("server registrado mas agent without escolha: nada remoto monta (item 7)", () => {
    const supabase = databaseOfFake();
    const builtLocal = pickToolsFromMcp({
      supabase: supabase as never,
      ctx: context(supabase),
      auth,
      toolIds: ["crm_search_products"],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      servidorMcpExterno: {
        servidor: { endpoint: base, chave: KEY },
        ferramentas: [{ name: "erp_achar" }],
      },
    });

    expect(Object.keys(builtLocal)).toEqual(["crm_search_products"]);
    expect(builtLocal.erp_achar).toBeUndefined();
  });

  it("agent with escolha mas without server registrado: the catálogo é the of before (item 7)", () => {
    const supabase = databaseOfFake();
    const builtLocal = pickToolsFromMcp({
      supabase: supabase as never,
      ctx: context(supabase),
      auth,
      toolIds: ["crm_search_products", toolIdRemoto("erp_achar", "escrita")],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      // `servidorMcpExterno` ausente = `carregarServidorMcpExterno` devolveu
      // `null`: sem registro, sem descoberta, sem rede.
    });

    expect(Object.keys(builtLocal)).toEqual(["crm_search_products"]);
    expect(builtLocal.erp_achar).toBeUndefined();
  });
});

const CONTACT = "4f1c2d3e-0000-4000-8000-00000000c0a1";
const OTHER_ORG = "9e9e9e9e-0000-4000-8000-000000000002";
const PHONE_IN_DATABASE = "+5511987654321";
const CONVERSATION = "4f1c2d3e-0000-4000-8000-0000000c0a7a";

function databaseOfCustomerService(op: {
  contato?: { id: string; organization_id: string; phone_number: string | null } | null;
  erroNoContato?: boolean;
  canal?: string;
}) {
  const queries: string[] = [];
  const customer = {
    from: (table: string) => {
      queries.push(table);
      const filters: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (column: string, value: unknown) => ((filters[column] = value), chain),
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "organizations") {
            return {
              data: { settings: { mcp_externo: { endpoint: base } }, ...cifrarChaveMcpExterno(KEY) },
              error: null,
            };
          }
          if (table === "contacts") {
            if (op.erroNoContato) return { data: null, error: { message: "leitura falhou" } };
            const c = op.contato;
            // Service role não tem RLS: quem separa as organizações é o filtro.
            const matches =
              c && c.id === filters.id && c.organization_id === filters.organization_id;
            return { data: matches ? { id: c.id, phone_number: c.phone_number } : null, error: null };
          }
          if (table === "conversations") {
            // A conversa do turno, e só se for DESTE contato nesta organização.
            const matches =
              filters.id === CONVERSATION &&
              filters.contact_id === CONTACT &&
              filters.organization_id === ORG;
            return { data: matches && op.canal ? { channel: op.canal } : null, error: null };
          }
          return { data: null, error: null };
        },
      };
      return chain;
    },
  };
  return { consultas: queries, cliente: customer as never };
}

const contactOfOrg = { id: CONTACT, organization_id: ORG, phone_number: PHONE_IN_DATABASE };

/** Os três cabeçalhos de identidade como chegaram ao stub (nomes em minúsculas no fio). */
function identityInWire(cab: IncomingHttpHeaders) {
  return {
    id: cab[CABECALHOS_DO_CONTATO.id.toLowerCase()],
    telefone: cab[CABECALHOS_DO_CONTATO.telefone.toLowerCase()],
    canal: cab[CABECALHOS_DO_CONTATO.canal.toLowerCase()],
  };
}

describe("uso durante the atendimento: opçãthe of the agent + identidade of the contact (#2147)", () => {
  it("(the) opçãthe DESLIGADA + contact: nada carrega — nem database, nem rede (igual the before)", async () => {
    const { consultas: queries, cliente: customer } = databaseOfCustomerService({ contato: contactOfOrg, canal: "whatsapp" });
    for (const options of [
      { contatoDoTurno: CONTACT },
      { contatoDoTurno: CONTACT, noAtendimento: false },
    ]) {
      const built = await carregarServidorMcpExternoDoTurno(
        customer,
        ORG,
        [toolIdRemoto("erp_achar", "leitura")],
        { ...options, fetch: fetchOfStub() },
      );
      expect(built).toBeNull();
    }
    expect(queries).toEqual([]);
    expect(requests, "o servidor remoto recebeu pedido").toEqual([]);
  });

  it("(b) opçãthe LIGADA + contact: listar and chamar levam the três cabeçalhos with the valores of the database", async () => {
    const { cliente: customer } = databaseOfCustomerService({ contato: contactOfOrg, canal: "whatsapp" });
    const built = await carregarServidorMcpExternoDoTurno(
      customer,
      ORG,
      [toolIdRemoto("erp_achar", "leitura")],
      { contatoDoTurno: CONTACT, noAtendimento: true, conversaDoTurno: CONVERSATION, fetch: fetchOfStub() },
    );
    expect(built?.ferramentas.map((f) => f.name)).toEqual(["erp_achar"]);
    expect(built?.contato).toBe(CONTACT);

    const expected = { id: CONTACT, telefone: "5511987654321", canal: "whatsapp" };
    const ofListing = requests.filter((r) => r.metodo === "POST");
    expect(ofListing.length).toBeGreaterThan(0);
    for (const r of ofListing) expect(identityInWire(r.cabecalhos)).toEqual(expected);

    // Chamar, pelo MESMO caminho do turno (pickToolsFromMcp → wrapMcpTool).
    requests.length = 0;
    const supabase = databaseOfFake();
    const builtLocal = pickToolsFromMcp({
      supabase: supabase as never,
      ctx: context(supabase),
      auth,
      toolIds: [toolIdRemoto("erp_achar", "leitura")],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      contatoDoTurno: CONTACT,
      servidorMcpExterno: { ...built!, fetch: fetchOfStub() },
    });
    const tool = builtLocal.erp_achar as unknown as { execute: (a: unknown) => Promise<unknown> };
    expect(tool, "a leitura remota identificada não montou no turno com contato").toBeDefined();
    expect(await tool.execute({ consulta: "pelicula iphone 15" })).toEqual({ texto: SENTENCE, dados: DATA });

    const ofCall = requests.filter((r) => r.metodo === "POST");
    expect(ofCall.length).toBeGreaterThan(0);
    for (const r of ofCall) expect(identityInWire(r.cabecalhos)).toEqual(expected);
    // A chave segue sendo a do cadastro — a identidade não a substitui.
    for (const r of ofCall) expect(r.cabecalhos.authorization).toBe(`Bearer ${KEY}`);

    // Item 3: a chamada remota fica auditada com o contato da conversa.
    const audit = auditSpy.mock.calls.at(-1)?.[0] as { metadata?: Record<string, unknown> };
    expect(audit.metadata).toMatchObject({ tool_name: "erp_achar", success: true, contact_id: CONTACT });
  });

  it("(b) contact without telefone: the cabeçalho of telefone stays AUSENTE, the outros seguem", async () => {
    const { cliente: customer } = databaseOfCustomerService({ contato: { ...contactOfOrg, phone_number: null } });
    const built = await carregarServidorMcpExterno(customer, ORG, {
      contatoDoTurno: CONTACT,
      noAtendimento: true,
      fetch: fetchOfStub(),
    });
    expect(built).not.toBeNull();
    for (const r of requests.filter((x) => x.metodo === "POST")) {
      expect(identityInWire(r.cabecalhos)).toEqual({ id: CONTACT, telefone: undefined, canal: undefined });
    }
  });

  it("(c) argumento of tool nãthe muda what leaves in the fio — nem by name, nem by caixa, nem by `headers`", async () => {
    const { cliente: customer } = databaseOfCustomerService({ contato: contactOfOrg, canal: "whatsapp" });
    const built = await carregarServidorMcpExterno(customer, ORG, {
      contatoDoTurno: CONTACT,
      noAtendimento: true,
      conversaDoTurno: CONVERSATION,
      fetch: fetchOfStub(),
    });
    requests.length = 0;

    const forged = {
      consulta: "meu número é outro",
      "X-Deskcomm-Contato-Telefone": "5599000000000",
      "x-deskcomm-contato-id": OTHER_ORG,
      "X-DESKCOMM-CANAL": "sms",
      headers: {
        "X-Deskcomm-Contato-Telefone": "5599000000000",
        "x-deskcomm-contato-id": OTHER_ORG,
        "X-Deskcomm-Extra": "1",
        Authorization: "Bearer outra",
      },
    };
    await chamarFerramentaRemota(built!.servidor, "erp_achar", forged, {
      fetch: fetchOfStub(),
      cabecalhos: built!.cabecalhos,
    });

    const posts = requests.filter((r) => r.metodo === "POST");
    expect(posts.length).toBeGreaterThan(0);
    for (const r of posts) {
      expect(identityInWire(r.cabecalhos)).toEqual({ id: CONTACT, telefone: "5511987654321", canal: "whatsapp" });
      expect(r.cabecalhos["x-deskcomm-extra"], "argumento acrescentou cabeçalho").toBeUndefined();
      expect(r.cabecalhos.authorization).toBe(`Bearer ${KEY}`);
    }
    // O que o modelo escreveu chega ao servidor como ARGUMENTO, no corpo — que
    // é onde o servidor deve ignorá-lo.
    expect(lastCall?.argumentos).toMatchObject({ consulta: "meu número é outro" });
  });

  it("channel: leaves of the conversation of the TURNO; without ela, or conversation of outro contact, stays ausente", async () => {
    const { cliente: customer } = databaseOfCustomerService({ contato: contactOfOrg, canal: "instagram" });
    for (const [conversationOfShift, channel] of [
      [CONVERSATION, "instagram"],
      [undefined, undefined],
      ["4f1c2d3e-0000-4000-8000-0000000c0bbb", undefined],
    ] as const) {
      requests.length = 0;
      const built = await carregarServidorMcpExterno(customer, ORG, {
        contatoDoTurno: CONTACT,
        noAtendimento: true,
        ...(conversationOfShift ? { conversaDoTurno: conversationOfShift } : {}),
        fetch: fetchOfStub(),
      });
      expect(built).not.toBeNull();
      const posts = requests.filter((x) => x.metodo === "POST");
      expect(posts.length).toBeGreaterThan(0);
      for (const x of posts) expect(identityInWire(x.cabecalhos).canal).toBe(channel);
    }
  });

  it("(d) contact of OUTRA organizaçãthe: nãthe carrega and nãthe abre rede", async () => {
    const { cliente: customer } = databaseOfCustomerService({ contato: { ...contactOfOrg, organization_id: OTHER_ORG } });
    const built = await carregarServidorMcpExterno(customer, ORG, {
      contatoDoTurno: CONTACT,
      noAtendimento: true,
      fetch: fetchOfStub(),
    });
    expect(built).toBeNull();
    expect(requests).toEqual([]);
  });

  it("(d) reading of the contact with error: nãthe carrega and nãthe abre rede (failure fechada)", async () => {
    const { cliente: customer } = databaseOfCustomerService({ erroNoContato: true });
    const built = await carregarServidorMcpExterno(customer, ORG, {
      contatoDoTurno: CONTACT,
      noAtendimento: true,
      fetch: fetchOfStub(),
    });
    expect(built).toBeNull();
    expect(requests).toEqual([]);
  });

  it("turno without contact continues how before: carrega, and without cabeçalho of identidade", async () => {
    const { cliente: customer } = databaseOfCustomerService({ contato: contactOfOrg });
    const built = await carregarServidorMcpExterno(customer, ORG, { noAtendimento: true, fetch: fetchOfStub() });
    expect(built?.ferramentas.map((f) => f.name)).toEqual(["erp_achar"]);
    expect(built).not.toHaveProperty("cabecalhos");
    for (const r of requests) {
      expect(identityInWire(r.cabecalhos)).toEqual({ id: undefined, telefone: undefined, canal: undefined });
    }
  });

  it("server montado for OUTRO contact: the reading remota nãthe monta neste turno", () => {
    const supabase = databaseOfFake();
    const builtLocal = pickToolsFromMcp({
      supabase: supabase as never,
      ctx: context(supabase),
      auth,
      toolIds: [toolIdRemoto("erp_achar", "leitura")],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      contatoDoTurno: CONTACT,
      servidorMcpExterno: {
        servidor: { endpoint: base, chave: KEY },
        ferramentas: [{ name: "erp_achar", somenteLeitura: true }],
        contato: "00000000-0000-4000-8000-0000000000ff",
        cabecalhos: { [CABECALHOS_DO_CONTATO.id]: "00000000-0000-4000-8000-0000000000ff" },
      },
    });
    expect(builtLocal.erp_achar).toBeUndefined();
  });
});
