// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditSpy(e) }));



vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import { fetchDeSaida } from "@/lib/mcp/servidor-externo/chamada";
import type { FerramentaRemota } from "@/lib/mcp/servidor-externo/chamada";
import { carregarServidorMcpExterno } from "@/lib/mcp/servidor-externo/carregar";
import {
  CONEXAO_COMPARTILHADA,
  escritasLiberadasDaConexao,
  lerEscritaLiberada,
  mesclarEscritaLiberada,
  separarNomesDigitados,
} from "@/lib/mcp/servidor-externo/escrita-liberada";
import { resumirArgumentosDaEscrita } from "@/lib/mcp/servidor-externo/auditoria-da-escrita";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import { cifrarChaveMcpExterno } from "@/lib/mcp/servidor-externo/segredo";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const CONTACT = "4f1c2d3e-0000-4000-8000-00000000c0a1";
const KEY = "chave-do-erp-4445";

const TEXT_CONFIRMED = "Reserva confirmada para 20/11/2026 às 15h00 (America/Sao_Paulo).";
const TOKENS_AVAILABLE = "20/11 15h00, 21/11 09h30, 22/11 16h00";


const calls: Array<{ nome: unknown; argumentos: Record<string, unknown> }> = [];

type Message = {
  id?: unknown;
  method?: string;
  params?: { name?: unknown; arguments?: Record<string, unknown> };
};

let http: Server;
let base = "";


let erpMudo = false;

function responder(message: Message): unknown | null {
  if (message.id === undefined || message.method === undefined) return null;
  const { id, method, params } = message;
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "agenda-mcp-stub", version: "1.0.0" },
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

            name: "erp_consultar_disponibilidade",
            description: "Consulta os horários livres na agenda.",
            inputSchema: { type: "object", properties: { data: { type: "string" } } },
            annotations: { readOnlyHint: true },
          },
          {

            name: "erp_criar_agendamento",
            description: "Cria a reserva na agenda do sistema de fora.",
            inputSchema: {
              type: "object",
              properties: {
                inicio: { type: "string" },
                nome_cliente: { type: "string" },
                documento: { type: "string" },
                extras: { type: "object" },
              },
              required: ["inicio", "nome_cliente"],
            },
          },
          {
            name: "erp_cancelar_reserva",
            description: "Cancela uma reserva existente.",
            inputSchema: {
              type: "object",
              properties: { reserva_id: { type: "string" } },
              required: ["reserva_id"],
            },
          },
        ],
      },
    };
  }
  if (method === "tools/call") {
    const name = params?.name;
    calls.push({ nome: name, argumentos: (params?.arguments ?? {}) as Record<string, unknown> });
    if (name === "erp_consultar_disponibilidade") {
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: TOKENS_AVAILABLE }] } };
    }
    if (name === "erp_criar_agendamento") {
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: TEXT_CONFIRMED }] } };
    }
    return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `ok: ${String(name)}` }] } };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `método desconhecido: ${method}` } };
}

beforeAll(async () => {
  http = createServer((req, response) => {
    if (req.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    let body = "";
    req.on("data", (piece) => (body += piece));
    req.on("end", () => {
      let messages: Message[] = [];
      try {
        const bruto = JSON.parse(body || "[]") as Message | Message[];
        messages = Array.isArray(bruto) ? bruto : [bruto];
      } catch {
        response.writeHead(400).end();
        return;
      }
      if (erpMudo && messages.some((m) => m.method === "tools/call")) {
        setTimeout(() => {
          if (!response.writableEnded) response.writeHead(503).end();
        }, 20_000);
        return;
      }
      const responses = messages.map(responder).filter((r) => r !== null);
      response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "stub-4445" });
      response.end(JSON.stringify(responses.length === 1 ? responses[0] : responses));
    });
  });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
});

afterAll(async () => {
  await new Promise<void>((ok) => http.close(() => ok()));
});

beforeEach(() => {
  calls.length = 0;
  erpMudo = false;
  auditSpy.mockClear();
});

function fetchStub() {
  return fetchDeSaida(base, {
    conferirUrl: (url) => {
      if (!url.startsWith(base)) assertSafeOutboundUrl(url);
    },
    conferirIp: async (host) => {
      if (host !== "127.0.0.1") await assertSafeResolvedDestination(host);
    },
  });
}

const TOOLS: FerramentaRemota[] = [
  { name: "erp_consultar_disponibilidade", somenteLeitura: true },
  { name: "erp_criar_agendamento" },
  { name: "erp_cancelar_reserva" },
];

const auth = {
  organizationId: ORG,
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function databaseOfLie() {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return { from: () => chain } as never;
}

function context(): McpContext {
  const supabase = databaseOfLie();
  return {
    organizationId: ORG,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId: "3f7c1e50-0000-4000-8800-000000004445",
    supabase,
  } as unknown as McpContext;
}


function shift(opts: { liberadas: readonly string[]; escolhas: string[]; comContato?: boolean }) {
  const supabase = databaseOfLie();
  const withContact = opts.comContato !== false;
  return pickToolsFromMcp({
    supabase,
    ctx: context(),
    auth,
    toolIds: opts.escolhas,
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(withContact ? { contatoDoTurno: CONTACT } : {}),
    servidorMcpExterno: {
      servidor: { endpoint: base, chave: KEY },
      ferramentas: TOOLS,
      fetch: fetchStub(),
      ...(withContact ? { contato: CONTACT, cabecalhos: { "X-Deskcomm-Contato-Id": CONTACT } } : {}),
      escritasLiberadas: opts.liberadas,
    },
  });
}

type Executable = { execute: (a: unknown) => Promise<unknown> };

function tool(mounted: Record<string, unknown>, name: string): Executable {
  const f = mounted[name] as Executable | undefined;
  if (!f) throw new Error(`a ferramenta ${name} não montou neste turno`);
  return f;
}

function lastAuditOf(toolName: string): Record<string, unknown> {
  const events = auditSpy.mock.calls
    .map((c) => c[0] as { action?: string; metadata?: Record<string, unknown> })
    .filter((e) => e.action === "mcp.tool_called" && e.metadata?.tool_name === toolName);
  expect(events.length, `nenhuma entrada de auditoria para ${toolName}`).toBeGreaterThan(0);
  return events.at(-1)!.metadata as Record<string, unknown>;
}



describe("write release is an explicit LIST, per connection", () => {
  it("crosses by connection name: what was released in one is not valid in another", () => {
    const config = lerEscritaLiberada({
      mcp_externo_escrita: {
        conexoes: { [CONEXAO_COMPARTILHADA]: ["criar_agendamento"], "outro-servidor": ["cancelar_reserva"] },
      },
    });
    expect(escritasLiberadasDaConexao(config, CONEXAO_COMPARTILHADA)).toEqual(["criar_agendamento"]);
    expect(escritasLiberadasDaConexao(config, "outro-servidor")).toEqual(["cancelar_reserva"]);
    expect(escritasLiberadasDaConexao(config, "terceiro-servidor")).toEqual([]);
  });

  it("WILDERBOARD is not expanded or saved — `*`, `all` and `erp_*` do not release anything", () => {


    for (const wildcard of ["*", "all", "todos", "erp_*", "erp_?", "qualquer"]) {
      const config = lerEscritaLiberada({
        mcp_externo_escrita: { conexoes: { [CONEXAO_COMPARTILHADA]: [wildcard] } },
      });
      expect(config.conexoes, `"${wildcard}" virou liberação de conexão`).toEqual({});
      expect(escritasLiberadasDaConexao(config, CONEXAO_COMPARTILHADA)).toEqual([]);
    }
  });

  it("missing/malformed pocket = nothing released, and reading never casts", () => {
    for (const settings of [undefined, null, {}, { mcp_externo_escrita: "tudo" }, { mcp_externo_escrita: [] }]) {
      expect(lerEscritaLiberada(settings)).toEqual({ conexoes: {} });
    }
  });

  it("name outside the protocol is discarded; repeated counts once", () => {
    const config = lerEscritaLiberada({
      mcp_externo_escrita: {
        conexoes: { [CONEXAO_COMPARTILHADA]: ["criar agendamento", "a".repeat(80), "ok_tool", "ok_tool"] },
      },
    });
    expect(config.conexoes[CONEXAO_COMPARTILHADA]).toEqual(["ok_tool"]);
  });

  it("writes preserving the other pockets of jsonb, and empty list DELETES the pocket", () => {
    const recorded = mesclarEscritaLiberada(
      { conversions: { meta_page_id: "111" }, mcp_externo: { endpoint: "https://erp.loja/mcp" } },
      { conexoes: { [CONEXAO_COMPARTILHADA]: ["criar_agendamento"] } },
    );
    expect(recorded.conversions).toEqual({ meta_page_id: "111" });
    expect(recorded.mcp_externo).toEqual({ endpoint: "https://erp.loja/mcp" });
    expect(lerEscritaLiberada(recorded).conexoes[CONEXAO_COMPARTILHADA]).toEqual(["criar_agendamento"]);

    const apagado = mesclarEscritaLiberada(recorded, { conexoes: {} });
    expect(apagado.mcp_externo_escrita).toBeUndefined();
    expect(lerEscritaLiberada(apagado)).toEqual({ conexoes: {} });
  });

  it("the screen separates by line/comma and returns the wildcard to refuse with code", () => {
    expect(separarNomesDigitados("criar_agendamento\ncancelar_reserva, remarcar")).toEqual({
      nomes: ["criar_agendamento", "cancelar_reserva", "remarcar"],
      curingas: [],
    });
    expect(separarNomesDigitados("*\ncriar_agendamento")).toEqual({
      nomes: ["criar_agendamento"],
      curingas: ["*"],
    });
  });
});



describe("remote write arguments: shape, never the entire payload", () => {
  it("identifier passes; name, document and content do not", () => {
    const document = "123.456.789-00".repeat(10);
    const summary = resumirArgumentosDaEscrita({
      inicio: "2026-11-20T15:00:00-03:00",
      evento_id: "evt_9f2c1a",
      documento: document,
      cpf: "123.456.789-00",
      telefone: "+55 11 98888-7777",
      nome_cliente: "Ana Beatriz de Albuquerque e Silva",
      observacao: "prefere manhã, portão azul, falar com a filha",
      extras: { cartao: "4111111111111111", cvv: "123" },
      convidados: ["a", "b", "c"],
      confirmado: true,
    });


    expect(summary.inicio).toBe("2026-11-20T15:00:00-03:00");
    expect(summary.evento_id).toBe("evt_9f2c1a");
    expect(summary.confirmado).toBe(true);


    expect(summary.nome_cliente).toEqual({ tipo: "texto", caracteres: 34 });
    expect(summary.observacao).toEqual({ tipo: "texto", caracteres: 45 });
    expect(summary.documento).toEqual({ tipo: "texto", caracteres: 140 });


    expect(summary.cpf).toEqual({ tipo: "numero_como_texto", digitos: 11 });
    expect(summary.telefone).toEqual({ tipo: "numero_como_texto", digitos: 13 });


    expect(summary.extras).toEqual({ tipo: "objeto", chaves: ["cartao", "cvv"] });
    expect(summary.convidados).toEqual({ tipo: "array", itens: 3, primeiro: "a" });

    const serializado = JSON.stringify(summary);
    for (const prohibited of ["4111111111111111", "123.456.789-00", "Beatriz", "portão azul"]) {
      expect(serializado, `"${prohibited}" vazou para a trilha`).not.toContain(prohibited);
    }
  });

  it("deep nested object does not become a payload: only the keys of the first level", () => {
    const summary = resumirArgumentosDaEscrita({
      payload: { cliente: { nome: "Ana", documento: "12345678900" }, itens: [1, 2, 3] },
    });
    expect(summary.payload).toEqual({ tipo: "objeto", chaves: ["cliente", "itens"] });
    expect(JSON.stringify(summary)).not.toContain("12345678900");
  });
});



describe("shift load resolves `compartilhado` connection release", () => {
  function databaseWith(settings: unknown) {
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({ data: { settings, ...cifrarChaveMcpExterno(KEY) }, error: null }),
    };
    return { from: () => chain } as never;
  }

  it("without the pocket there is no writing released (factory)", async () => {
    const mountedLocal = await carregarServidorMcpExterno(databaseWith({ mcp_externo: { endpoint: base } }), ORG, {
      fetch: fetchStub(),
    });
    expect(mountedLocal?.escritasLiberadas).toEqual([]);
  });

  it("with your pocket, only delivers what was appointed for THIS connection", async () => {
    const mountedLocal = await carregarServidorMcpExterno(
      databaseWith({
        mcp_externo: { endpoint: base },
        mcp_externo_escrita: {
          conexoes: { [CONEXAO_COMPARTILHADA]: ["criar_agendamento"], "outro-servidor": ["apagar_tudo"] },
        },
      }),
      ORG,
      { fetch: fetchStub() },
    );
    expect(mountedLocal?.escritasLiberadas).toEqual(["criar_agendamento"]);
  });
});



describe("released writing runs on shift and returns to the model", () => {
  it("the released tool reaches the ERP and the confirmation returns to the model", async () => {


    const mounted = shift({
      liberadas: ["erp_criar_agendamento"],
      escolhas: [toolIdRemoto("erp_criar_agendamento", "escrita")],
    });

    const answer = await tool(mounted, "erp_criar_agendamento").execute({
      inicio: "2026-11-20T15:00:00-03:00",
      nome_cliente: "Ana",
    });

    expect(answer).toEqual({ texto: TEXT_CONFIRMED });
    expect(calls.map((c) => c.nome)).toEqual(["erp_criar_agendamento"]);
    expect(calls[0]?.argumentos).toMatchObject({ inicio: "2026-11-20T15:00:00-03:00" });
  });

  it("the liberated writing track brings tools, connection, conversation, summary and `ok`", async () => {
    const mounted = shift({
      liberadas: ["erp_criar_agendamento"],
      escolhas: [toolIdRemoto("erp_criar_agendamento", "escrita")],
    });
    await tool(mounted, "erp_criar_agendamento").execute({
      inicio: "2026-11-20T15:00:00-03:00",
      nome_cliente: "Ana Beatriz de Albuquerque e Silva",
      documento: "123.456.789-00",
      extras: { cartao: "4111111111111111" },
    });

    const metadata = lastAuditOf("erp_criar_agendamento");
    expect(metadata).toMatchObject({
      tool_name: "erp_criar_agendamento",
      conexao: CONEXAO_COMPARTILHADA,
      contact_id: CONTACT,
      success: true,
      desfecho: "ok",
    });

    expect(metadata.args).toMatchObject({
      inicio: "2026-11-20T15:00:00-03:00",
      nome_cliente: { tipo: "texto", caracteres: 34 },
      documento: { tipo: "numero_como_texto", digitos: 11 },
      extras: { tipo: "objeto", chaves: ["cartao"] },
    });
    expect(JSON.stringify(metadata)).not.toContain("4111111111111111");
    expect(JSON.stringify(metadata)).not.toContain("Beatriz de Albuquerque");
  });

  it("there is no release of the entire ORGANIZATION: the key `organizacao` does not release any connections", async () => {
    const legacy = lerEscritaLiberada({ mcp_externo_escrita: { organizacao: ["erp_cancelar_reserva"] } });
    expect(escritasLiberadasDaConexao(legacy, CONEXAO_COMPARTILHADA)).toEqual([]);
    expect(escritasLiberadasDaConexao(legacy, "6f1c2b9e-0000-4000-8000-000000000001")).toEqual([]);

    const mounted = shift({
      liberadas: escritasLiberadasDaConexao(legacy, CONEXAO_COMPARTILHADA),
      escolhas: [toolIdRemoto("erp_cancelar_reserva", "escrita")],
    });
    expect(await tool(mounted, "erp_cancelar_reserva").execute({ reserva_id: "r-1" })).toMatchObject({
      motivo: "escrita_nao_liberada",
    });
    expect(calls, "a chave `organizacao` liberou a chamada").toEqual([]);
  });
});

describe("tool not listed returns NOMINATED refusal", () => {
  it("`escrita_nao_liberada` with tool and connection, without network byte and `negado` on track", async () => {
    const mounted = shift({


      liberadas: ["erp_cancelar_reserva"],
      escolhas: [toolIdRemoto("erp_criar_agendamento", "escrita")],
    });

    const answer = (await tool(mounted, "erp_criar_agendamento").execute({
      inicio: "2026-11-20T15:00:00-03:00",
      nome_cliente: "Ana",
    })) as { erro?: string; motivo?: string; mensagem?: string; permitido?: boolean };

    expect(answer).toMatchObject({ permitido: false, motivo: "escrita_nao_liberada" });
    expect(answer.mensagem).toContain("erp_criar_agendamento");
    expect(answer.mensagem).toContain(CONEXAO_COMPARTILHADA);
    expect(calls, "a chamada saiu para o ERP sem liberação").toEqual([]);

    const metadata = lastAuditOf("erp_criar_agendamento");
    expect(metadata).toMatchObject({
      conexao: CONEXAO_COMPARTILHADA,
      contact_id: CONTACT,
      success: false,
      desfecho: "negado",
      motivo: "escrita_nao_liberada",
    });
  });

  it("WICKARD in the configuration does not release anything: the same call continues to be refused", async () => {


    const released = escritasLiberadasDaConexao(
      lerEscritaLiberada({
        mcp_externo_escrita: { conexoes: { [CONEXAO_COMPARTILHADA]: ["*", "all", "erp_*"] } },
      }),
      CONEXAO_COMPARTILHADA,
    );
    const mounted = shift({
      liberadas: released,
      escolhas: [toolIdRemoto("erp_criar_agendamento", "escrita")],
    });

    expect(await tool(mounted, "erp_criar_agendamento").execute({ inicio: "x", nome_cliente: "Ana" })).toMatchObject({
      motivo: "escrita_nao_liberada",
    });
    expect(calls).toEqual([]);
  });
});



describe("external system failure does not kill the shift", () => {
  it(
    "ERP mute: execution RESOLVES with `erro_externo`, without confirming the reservation, and the track records",
    async () => {


      erpMudo = true;
      const mounted = shift({
        liberadas: ["erp_criar_agendamento"],
        escolhas: [toolIdRemoto("erp_criar_agendamento", "escrita")],
      });

      const answer = (await tool(mounted, "erp_criar_agendamento").execute({
        inicio: "2026-11-20T15:00:00-03:00",
        nome_cliente: "Ana",
      })) as { error?: string; motivo?: string; mensagem?: string };

      expect(answer).toMatchObject({ error: "erro_externo", motivo: "erro_externo" });

      expect(answer.mensagem).toMatch(/DON'T tell the customer it was completed\./);
      expect(answer.mensagem).toContain("erp_criar_agendamento");

      const metadata = lastAuditOf("erp_criar_agendamento");
      expect(metadata).toMatchObject({
        conexao: CONEXAO_COMPARTILHADA,
        success: false,
        desfecho: "erro_externo",
      });

      expect(String(metadata.error).length).toBeGreaterThan(0);
    },
    30_000,
  );

  it("and the shift remains alive: the reading soon after responds normally", async () => {
    erpMudo = true;
    const mounted = shift({
      liberadas: ["erp_criar_agendamento"],
      escolhas: [toolIdRemoto("erp_criar_agendamento", "escrita"), toolIdRemoto("erp_consultar_disponibilidade", "leitura")],
    });
    await tool(mounted, "erp_criar_agendamento").execute({ inicio: "x", nome_cliente: "Ana" });

    erpMudo = false;
    expect(await tool(mounted, "erp_consultar_disponibilidade").execute({ data: "2026-11-20" })).toEqual({
      texto: TOKENS_AVAILABLE,
    });
  }, 30_000);
});



describe("controles", () => {
  it("remote READING continues to mount in turn with contact and does not bear the writing mark", async () => {
    const mounted = shift({
      liberadas: [],
      escolhas: [toolIdRemoto("erp_consultar_disponibilidade", "leitura")],
    });
    expect(await tool(mounted, "erp_consultar_disponibilidade").execute({ data: "2026-11-20" })).toEqual({
      texto: TOKENS_AVAILABLE,
    });
    expect(lastAuditOf("erp_consultar_disponibilidade")).toMatchObject({ success: true });
  });

  it("contactless (automation), remote writing is not blocked by release — behavior as before", async () => {
    const mounted = shift({
      liberadas: [],
      escolhas: [toolIdRemoto("erp_cancelar_reserva", "escrita")],
      comContato: false,
    });
    expect(await tool(mounted, "erp_cancelar_reserva").execute({ reserva_id: "r-9" })).toEqual({
      texto: "ok: erp_cancelar_reserva",
    });
  });

  it("catalog compiled tool is not touched by this slice", async () => {
    const mounted = shift({ liberadas: ["erp_criar_agendamento"], escolhas: ["crm_search_products"] });
    expect(mounted.crm_search_products).toBeDefined();
  });
});
