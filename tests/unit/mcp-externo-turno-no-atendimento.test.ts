// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/runtime/mcp_token", () => ({
  mintEphemeralToken: async () => ({ id: "7f1c2d3e-0000-4000-8000-0000000000aa" }),
  revokeEphemeralToken: async () => undefined,
}));
vi.mock("@/lib/automation/outbound-url", () => ({ assertSafeOutboundUrl: () => {} }));
vi.mock("@/lib/automation/outbound-ip", () => ({ assertSafeResolvedDestination: async () => {} }));

vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import { buildMcpTurnTools } from "@/lib/agent-engine/edge/crm/mcp-tools";
import { CABECALHOS_DO_CONTATO } from "@/lib/mcp/servidor-externo/chamada";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import { cifrarChaveMcpExterno } from "@/lib/mcp/servidor-externo/segredo";
import {
  TIMEOUT_DA_CHAMADA_NO_TURNO_MS,
  TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS,
} from "@/lib/mcp/servidor-externo/tempos-do-turno";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const OTHER_ORG = "9e9e9e9e-0000-4000-8000-000000000002";
const CONTACT = "4f1c2d3e-0000-4000-8000-00000000c0a1";
const CONVERSATION = "4f1c2d3e-0000-4000-8000-0000000c0a7a";
const KEY = "chave-do-estoque-123";
const PHRASE = "Temos 3 Corollas 2021 a partir de R$ 119.900.";

const CATALOG = ["crm_search_products", "crm_list_followups"];

type Modo = "normal" | "500" | "travaNaChamada" | "travaNoHandshake";

let http: Server;
let base = "";
let modo: Modo = "normal";
const requests: Array<{ metodo: string | undefined; cabecalhos: IncomingHttpHeaders; corpo: string }> = [];
const calls: string[] = [];

function responder(message: any): any | null {

  if (message?.id === undefined || message?.method === undefined) return null;
  const { id, method, params } = message;
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {

        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "estoque-mcp-stub", version: "1.0.0" },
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
            name: "buscar_carros",
            description: "Consulta o estoque ao vivo.",
            inputSchema: {
              type: "object",
              properties: { consulta: { type: "string" } },
              required: ["consulta"],
            },

            annotations: { readOnlyHint: true },
          },
          {
            name: "resumo_estoque",
            description: "Quantos carros por faixa de preço.",
            inputSchema: { type: "object", properties: {} },
            annotations: { readOnlyHint: true },
          },
        ],
      },
    };
  }
  if (method === "tools/call") {
    if (modo === "travaNaChamada") return null;
    calls.push(String(params?.name));
    return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: PHRASE }] } };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `desconhecido: ${method}` } };
}

beforeAll(async () => {
  http = createServer((req, response) => {
    const record = { metodo: req.method, cabecalhos: req.headers, corpo: "" };
    requests.push(record);
    if (modo === "500") {
      response.writeHead(500).end("boom");
      return;
    }
    if (req.method === "GET") {
      response.writeHead(405).end();
      return;
    }
    if (req.method === "DELETE") {
      response.writeHead(200).end();
      return;
    }
    req.on("data", (piece) => (record.corpo += piece));
    req.on("end", () => {
      let messages: any[] = [];
      try {
        const bruto = JSON.parse(record.corpo || "[]");
        messages = Array.isArray(bruto) ? bruto : [bruto];
      } catch {
        response.writeHead(400).end();
        return;
      }
      if (modo === "travaNaChamada" && messages.some((m) => m?.method === "tools/call")) return;
      if (modo === "travaNoHandshake") return;
      const responses = messages.map(responder).filter((r) => r !== null);
      response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "stub-1" });
      response.end(JSON.stringify(responses.length === 1 ? responses[0] : responses));
    });
  });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
});

afterAll(async () => {

  http.closeAllConnections?.();
  await new Promise<void>((ok) => http.close(() => ok()));
});

beforeEach(() => {
  modo = "normal";
  requests.length = 0;
  calls.length = 0;
});

afterEach(() => {
  modo = "normal";
});

function database(op: {
  registrado?: boolean;
  registradoEm?: string;
  contatoNaOrg?: string;
  endpoint?: string;
}) {
  const organization = op.registradoEm ?? ORG;
  const ownerContact = op.contatoNaOrg ?? ORG;
  const queries: string[] = [];
  const customer = {
    from: (table: string) => {
      queries.push(table);
      const filters: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (column: string, value: unknown) => ((filters[column] = value), chain),
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        insert: () => chain,
        update: () => chain,
        delete: () => chain,
        maybeSingle: async () => {
          const ofOrg = filters.id === organization;
          if (table === "organizations") {
            if (op.registrado === false || !ofOrg) return { data: { settings: {} }, error: null };
            return {
              data: {
                settings: { mcp_externo: { endpoint: op.endpoint ?? base } },
                ...cifrarChaveMcpExterno(KEY),
              },
              error: null,
            };
          }
          if (table === "contacts") {
            const home =
              filters.id === CONTACT &&
              filters.organization_id === ownerContact &&
              typeof filters.organization_id === "string";
            return { data: home ? { id: CONTACT, phone_number: "+5511987654321" } : null, error: null };
          }
          if (table === "conversations") {
            const home = filters.id === CONVERSATION && filters.contact_id === CONTACT;
            return { data: home ? { channel: "whatsapp" } : null, error: null };
          }
          return { data: null, error: null };
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
      };
      return chain;
    },
  };
  return { consultas: queries, cliente: customer as never };
}

function agentConfig(toolIds: string[]) {
  return {
    agentId: "3f7c1e50-0000-4000-8800-000000000358",
    toolIds,
    followup: null,
    pipelineIds: undefined,
    mcpExternoNoAtendimento: true,
    proposalAiDraftEnabled: false,
  } as never;
}

const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never;


function shift(
  op: {
    toolIds: string[];
    organizationId?: string;
    registrado?: boolean;
    registradoEm?: string;
    contatoNaOrg?: string;
    endpoint?: string;
  },
) {
  const databaseShift = database(op);
  return buildMcpTurnTools(
    { supabase: databaseShift.cliente },
    {
      organizationId: op.organizationId ?? ORG,
      jobId: "6a1c2d3e-0000-4000-8000-0000000003f8",
      contactId: CONTACT,
      conversationId: CONVERSATION,
    },
    agentConfig(op.toolIds),
    log,
    { readOnly: false },
  );
}

const names = (mcp: { tools: Record<string, unknown> } | null) => Object.keys(mcp?.tools ?? {}).sort();


const posts = () => requests.filter((r) => r.metodo === "POST");

describe("engine turn turns on and calls external MCP server (#3586)", () => {
  it("reading marked + option on: the tool enters the shift and the `tools/call` leaves with the contact's identity", async () => {
    const mcp = await shift({
      toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],
    });


    expect(names(mcp)).toEqual([...CATALOG, "buscar_carros"].sort());


    const tool = (mcp as any).tools.buscar_carros as {
      execute: (a: unknown) => Promise<unknown>;
    };
    const answer = await tool.execute({ consulta: "corolla" });

    expect(calls).toEqual(["buscar_carros"]);
    expect(answer).toEqual({ texto: PHRASE });



    const ofCall = posts().at(-1)!;
    expect(ofCall.corpo).toContain('"buscar_carros"');
    expect(ofCall.cabecalhos[CABECALHOS_DO_CONTATO.id.toLowerCase()]).toBe(CONTACT);
    expect(ofCall.cabecalhos.authorization).toBe(`Bearer ${KEY}`);
  });

  it("the WRITE mark does not become read: the shift lists, but does not call the ERP (shift scope rule)", async () => {
    const mcp = await shift({
      toolIds: [...CATALOG, toolIdRemoto("resumo_estoque", "escrita")],
    });
    const tool = (mcp as any).tools.resumo_estoque as {
      execute: (a: unknown) => Promise<unknown>;
    };
    const answer = (await tool.execute({})) as { permitido?: boolean; motivo?: string };

    expect(calls).toEqual([]);
    expect(answer.permitido).toBe(false);
    expect(answer.motivo).toBeTruthy();
  });
});

describe("opposite side: the third one out of the air does not take down or stop the turn", () => {
  it("endpoint that refuses connection: shift with today's catalog, nothing remote, zero requests", async () => {
    const mcp = await shift({
      toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],

      endpoint: "http://127.0.0.1:1/mcp",
    });

    expect(names(mcp)).toEqual([...CATALOG].sort());
    expect(calls).toEqual([]);
  });

  it("server that responds 500: shift remains the same, without gross error and without ghost tool", async () => {
    modo = "500";
    const mcp = await shift({
      toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],
    });

    expect(names(mcp)).toEqual([...CATALOG].sort());
    expect(calls).toEqual([]);
  });

  it(
    "server that accepts the connection and hangs on HANDSHAKE: discovery cuts in ~8 s and the turn starts without remote",
    { timeout: 30_000 },
    async () => {
      modo = "travaNoHandshake";
      const start = Date.now();
      const mcp = await shift({
        toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],
      });
      const gasto = Date.now() - start;



      expect(mcp === null || names(mcp).every((n) => CATALOG.includes(n))).toBe(true);
      expect(gasto).toBeLessThan(TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS + 4_000);
    },
  );

  it(
    "server that ACCEPTS the connection and hangs on the call: the turn cuts off at ~8 s and continues",
    { timeout: 30_000 },
    async () => {
      modo = "travaNaChamada";
      const mcp = await shift({
        toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],
      });
      expect(names(mcp)).toContain("buscar_carros");

      const tool = (mcp as any).tools.buscar_carros as {
        execute: (a: unknown) => Promise<unknown>;
      };
      const start = Date.now();


      const answer = await tool.execute({ consulta: "corolla" });
      const gasto = Date.now() - start;

      expect(calls, "o stub travado não deveria registrar chamada").toEqual([]);
      expect(answer).toBeTruthy();


      expect(gasto).toBeLessThan(TIMEOUT_DA_CHAMADA_NO_TURNO_MS + 4_000);
    },
  );
});

describe("Opposite side: serverless organization and another organization's server", () => {
  it("organization without registered server: shift identical to today and zero requests", async () => {
    const withoutServer = await shift({
      toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],
      registrado: false,
    });
    const onlyCatalog = await shift({ toolIds: [...CATALOG], registrado: false });

    expect(names(withoutServer)).toEqual(names(onlyCatalog));
    expect(requests, "abriu rede sem servidor registrado").toEqual([]);
  });

  it("server registered in ANOTHER organization: is not listed or called on this shift", async () => {
    const mcp = await shift({
      toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],

      registradoEm: OTHER_ORG,
    });

    expect(names(mcp)).toEqual([...CATALOG].sort());
    expect(requests, "o turno falou com o servidor de outra organização").toEqual([]);
  });

  it("contact from ANOTHER organization: server does not load and nothing is called (closed failure)", async () => {
    const mcp = await shift({
      toolIds: [...CATALOG, toolIdRemoto("buscar_carros", "leitura")],
      contatoNaOrg: OTHER_ORG,
    });

    expect(names(mcp)).toEqual([...CATALOG].sort());
    expect(requests).toEqual([]);
    expect(calls).toEqual([]);
  });
});
