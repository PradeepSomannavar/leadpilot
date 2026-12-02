/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditSpy(e) }));
const logSpy = vi.fn();
vi.mock("@/lib/logger", () => ({
  logger: {
    info: (...a: unknown[]) => logSpy(...a),
    warn: (...a: unknown[]) => logSpy(...a),
    error: (...a: unknown[]) => logSpy(...a),
    debug: (...a: unknown[]) => logSpy(...a),
  },
}));

vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

import { cifrar } from "../cifra";
import { toolIdRemoto } from "../ids";
import { bancoEmMemoria, type BancoEmMemoria } from "./banco-em-memoria.test-helper";
import { carregarServidoresDoAgenteNoTurno, type ServidorDoAgenteNoTurno } from "./carregar";
import { consumirPedido, credencialDoContato, escoposDoPedido, renovarCredencial } from "./credencial";
import { ErroDeOauth, descobrir, registrarCliente } from "./oauth";
import { TIMEOUT_DA_CHAMADA_NO_TURNO_MS, TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS } from "../tempos-do-turno";
import { iniciarAutorizacao, processarRetorno } from "./retorno";
import { revogarAcessosDoContato, revogarAcessosDoServidor, revogarVencidas } from "./revogacao";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const ORG_Y = "0f0f0f0f-0000-4000-8000-0000000000f0";
const AGENT = "a9e1c111-0000-4000-8000-000000000001";
const SERVER = "5e5e5e5e-0000-4000-8000-000000000001";
const CONTACT_A = "c0000000-0000-4000-8000-00000000000a";
const CONTACT_B = "c0000000-0000-4000-8000-00000000000b";
const CONVERSATION_A = "d0000000-0000-4000-8000-00000000000a";
const CONVERSATION_B = "d0000000-0000-4000-8000-00000000000b";
const OTHER_SERVER = "5e5e5e5e-0000-4000-8000-000000000002";

// ─── O stub: MCP + authorization server no mesmo processo ──────────────────

let http: Server;
let origin = "";
let endpoint = "";
const stub = {
  anunciaS256: true,
  expiraEmSegundos: 3600,
  codigos: new Map<string, { usuario: string; challenge: string; redirect: string; escopo: string }>(),
  acessos: new Map<string, { usuario: string; escopo: string }>(),
  refreshs: new Map<string, { usuario: string; escopo: string }>(),
  revogados: [] as string[],
  chamadas: [] as Array<{ ferramenta: string; usuario: string; autorizacao: string | undefined; argumentos: unknown }>,
  refreshesFeitos: 0,
  emitidos: 0,
  fora: false,

  issuer: undefined as string | undefined,
  resource: undefined as string | undefined,
  /** O `/mcp` aceita o pedido e nunca responde. */
  trava: false,
};

function emit(user: string, scope: string) {
  stub.emitidos += 1;
  const at = `AT-MARCADOR-${user}-${stub.emitidos}`;
  const rt = `RT-MARCADOR-${user}-${stub.emitidos}`;
  stub.acessos.set(at, { usuario: user, escopo: scope });
  stub.refreshs.set(rt, { usuario: user, escopo: scope });
  return { access_token: at, refresh_token: rt, token_type: "Bearer", expires_in: stub.expiraEmSegundos, scope: scope };
}

function json(res: ServerResponse, status: number, body: unknown, cab: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json", ...cab });
  res.end(JSON.stringify(body));
}

function rpc(message: any, user: string, _scope: string): any {
  const { id, method, params } = message;
  if (method === "initialize") {
    return { jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "casa-stub", version: "1" } } };
  }
  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: [
          { name: "casa_ler", description: "Lê o estado da casa", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
          { name: "casa_ligar", description: "Liga um aparelho", inputSchema: { type: "object", properties: { aparelho: { type: "string" } }, required: ["aparelho"] } },
        ],
      },
    };
  }
  if (method === "tools/call") {
    return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `casa de ${user}: ${params?.name} ok` }] } };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "x" } };
}

beforeAll(async () => {
  http = createServer((req, res) => {
    const url = new URL(req.url ?? "/", origin);
    let body = "";
    req.on("data", (p) => (body += p));
    req.on("end", () => {
      if (stub.fora) return json(res, 503, { error: "fora" });
      if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
        return json(res, 200, { resource: stub.resource ?? endpoint, authorization_servers: [origin], scopes_supported: ["casa:leitura", "casa:escrita"] });
      }
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return json(res, 200, {
          issuer: stub.issuer ?? origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          revocation_endpoint: `${origin}/revoke`,
          ...(stub.anunciaS256 ? { code_challenge_methods_supported: ["S256"] } : { code_challenge_methods_supported: ["plain"] }),
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (url.pathname === "/register-gigante") {

        res.writeHead(201, { "content-type": "application/json" });
        res.write('{"client_id":"gigante","p":"');
        for (let i = 0; i < 16; i += 1) res.write("a".repeat(64 * 1024));
        return res.end('"}');
      }
      if (url.pathname === "/register-lento") {

        res.writeHead(201, { "content-type": "application/json" });
        res.write('{"client_id":"lento"');
        const drop = setInterval(() => res.write(" "), 50);
        const end = setTimeout(() => {
          clearInterval(drop);
          res.end("}");
        }, 4000);
        res.on("close", () => {
          clearInterval(drop);
          clearTimeout(end);
        });
        return;
      }
      if (url.pathname === "/register") {
        const r = JSON.parse(body);
        expect(r.token_endpoint_auth_method).toBe("none");
        return json(res, 201, { client_id: "cliente-dinamico-1", redirect_uris: r.redirect_uris });
      }
      if (url.pathname === "/authorize") {

        const p = url.searchParams;
        expect(p.get("code_challenge_method")).toBe("S256");
        expect(p.get("resource")).toBe(endpoint);
        const code = `code-${stub.codigos.size + 1}`;
        stub.codigos.set(code, { usuario: p.get("usuario")!, challenge: p.get("code_challenge")!, redirect: p.get("redirect_uri")!, escopo: p.get("scope") ?? "" });
        res.writeHead(302, { location: `${p.get("redirect_uri")}?code=${code}&state=${p.get("state")}` });
        return res.end();
      }
      if (url.pathname === "/token") {
        const f = new URLSearchParams(body);
        if (f.get("resource") !== endpoint) return json(res, 400, { error: "invalid_target" });
        if (f.get("grant_type") === "authorization_code") {
          const c = stub.codigos.get(f.get("code") ?? "");
          const challenge = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
          if (!c || c.challenge !== challenge || c.redirect !== f.get("redirect_uri")) return json(res, 400, { error: "invalid_grant" });
          // Como o beyond-MCP: o client_id do authorize tem de voltar NO CORPO.
          if (f.get("client_id") !== "cliente-dinamico-1") return json(res, 400, { error: "invalid_grant" });
          stub.codigos.delete(f.get("code")!);
          return json(res, 200, emit(c.usuario, c.escopo));
        }
        if (f.get("grant_type") === "refresh_token") {
          stub.refreshesFeitos += 1;
          const r = stub.refreshs.get(f.get("refresh_token") ?? "");
          if (!r) return json(res, 400, { error: "invalid_grant" });
          stub.refreshs.delete(f.get("refresh_token")!);
          return json(res, 200, emit(r.usuario, r.escopo));
        }
        return json(res, 400, { error: "unsupported_grant_type" });
      }
      if (url.pathname === "/revoke") {
        const t = new URLSearchParams(body).get("token")!;
        stub.revogados.push(t);
        stub.acessos.delete(t);
        stub.refreshs.delete(t);
        res.writeHead(200).end();
        return;
      }
      if (url.pathname === "/mcp") {
        if (req.method !== "POST") return void res.writeHead(405).end();
        if (stub.trava) return;
        const at = (req.headers.authorization ?? "").replace(/^Bearer /, "");
        const access = stub.acessos.get(at);
        if (!access) {
          return json(res, 401, { error: "unauthorized" }, {
            "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
          });
        }
        const messages = [JSON.parse(body)].flat();
        const call = messages.find((m) => m.method === "tools/call");
        if (call) {
          stub.chamadas.push({ ferramenta: call.params?.name, usuario: access.usuario, autorizacao: req.headers.authorization, argumentos: call.params?.arguments });
          if (call.params?.name === "casa_ligar" && !access.escopo.includes("casa:escrita")) {
            return json(res, 403, { error: "insufficient_scope" }, {
              "www-authenticate": 'Bearer error="insufficient_scope", scope="casa:escrita"',
            });
          }
        }
        const r = messages.filter((m) => m.id !== undefined).map((m) => rpc(m, access.usuario, access.escopo));
        return json(res, 200, r.length === 1 ? r[0] : r, { "mcp-session-id": "s1" });
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  endpoint = `${origin}/mcp`;
});

afterAll(async () => {
  http.closeAllConnections();
  await new Promise<void>((ok) => http.close(() => ok()));
});

/** Junta de teste: o stub mora no loopback, que o guard anti-SSRF recusa. */
const output: FetchLike = (u, i) => fetch(u, { ...i, redirect: "manual" });
const network = { fetch: output };

let database: BancoEmMemoria;

async function serverRegistered(options: { escritaDelegada?: boolean; escopos?: string[] } = {}) {
  const d = await descobrir(endpoint, network);
  const { metodosDeAutenticacaoNoToken: _m, ...meta } = d;
  const clientId = await registrarCliente(d.registration_endpoint!, { redirectUri: `http://localhost:3000/api/v1/mcp-oauth/callback/${SERVER}`, nomeDoCliente: "Cliente de teste", escopos: [] }, network);
  return {
    id: SERVER,
    organization_id: ORG,
    agent_id: AGENT,
    nome: "Minha Casa",
    slug: "casa",
    endpoint,
    modo_autenticacao: "oauth_por_contato",
    oauth_client_id: clientId,
    oauth_metadados: { ...meta, cliente_dinamico: true, descoberto_em: new Date().toISOString() },
    escopos_pedidos: options.escopos ?? ["casa:leitura"],
    escrita_delegada: options.escritaDelegada ?? false,
    retencao_apos_encerramento_horas: 0,
    ativo: true,
  };
}

beforeEach(async () => {
  Object.assign(stub, { anunciaS256: true, expiraEmSegundos: 3600, refreshesFeitos: 0, fora: false, issuer: undefined, resource: undefined, trava: false });
  stub.chamadas.length = 0;
  stub.revogados.length = 0;
  auditSpy.mockClear();
  logSpy.mockClear();
  database = bancoEmMemoria({
    ai_agent_mcp_servers: [await serverRegistered()],
    contacts: [
      { id: CONTACT_A, organization_id: ORG, is_anonymized: false },
      { id: CONTACT_B, organization_id: ORG, is_anonymized: false },
    ],

    platform_config: [{ chave: "MODULO_MCP_POR_AGENTE", valor: "ligado" }],
  });
});

const TOOL_IDS = [toolIdRemoto("casa_ler", "leitura", SERVER), toolIdRemoto("casa_ligar", "escrita", SERVER)];

function payload(contact: string | undefined, conversation?: string) {
  return carregarServidoresDoAgenteNoTurno(database.cliente as never, ORG, AGENT, TOOL_IDS, {
    ...(contact ? { contatoDoTurno: contact } : {}),
    ...(conversation ? { conversaDoTurno: conversation } : {}),
    fetch: output,
  });
}

async function contactAuthorizes(link: string, user: string, returnValue: { servidor?: string; iss?: string } = {}) {
  const state = link.split("/").pop()!;
  const start = await iniciarAutorizacao(database.cliente as never, state);
  if (!start.ok) throw new Error(start.motivo);
  const destination = new URL(start.destino);
  destination.searchParams.set("usuario", user);
  const r = await fetch(destination, { redirect: "manual" });
  const result = new URL(r.headers.get("location")!);
  return processarRetorno(
    database.cliente as never,
    {
      servidor: returnValue.servidor ?? result.pathname.split("/").pop()!,
      state: result.searchParams.get("state"),
      code: result.searchParams.get("code"),
      error: null,
      iss: returnValue.iss ?? null,
    },
    network,
  );
}

async function requestLink(contact: string, conversation: string, stateLocal: "sem_autorizacao" | "pronto" = "sem_autorizacao") {
  const [s] = await payload(contact, conversation);
  expect(s?.estado).toBe(stateLocal);
  const request = await s!.pedirAcesso!();
  return request!.link;
}

const auth = {
  organizationId: ORG,
  role: "ai_operator",
  actor: { type: "ai_agent", id: AGENT, role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function build(servers: ServidorDoAgenteNoTurno[], contact?: string) {
  const supabase = database.cliente as never;
  return pickToolsFromMcp({
    supabase,
    ctx: { organizationId: ORG, role: auth.role, actor: auth.actor, apiTokenId: auth.apiTokenId, requestId: "r1", supabase } as unknown as McpContext,
    auth,
    toolIds: TOOL_IDS,
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    servidoresDoAgente: servers,
    ...(contact ? { contatoDoTurno: contact } : {}),
  }) as unknown as Record<string, { execute: (a: unknown) => Promise<unknown> }>;
}



describe("módulo opcional disabled (doc 252)", () => {
  it("the turno nãthe monta server of the agent, nem the of chave nem the of OAuth", async () => {
    database.tabelas.platform_config = [{ chave: "MODULO_MCP_POR_AGENTE", valor: "desligado" }];
    expect(await payload(CONTACT_A, CONVERSATION_A)).toEqual([]);
    database.tabelas.platform_config = [];
    expect(await payload(CONTACT_A, CONVERSATION_A)).toEqual([]);
    expect(stub.chamadas).toEqual([]);

    database.tabelas.platform_config = [{ chave: "MODULO_MCP_POR_AGENTE", valor: "ligado" }];
    expect((await payload(CONTACT_A, CONVERSATION_A)).map((s) => s.estado)).toEqual(["sem_autorizacao"]);
  });
});

describe("descoberta RFC 9728 + 8414 and registro RFC 7591 [§3, 5]", () => {
  it("descobre the the by the 401 + resource_metadata and registra cliente público", async () => {
    const d = await descobrir(endpoint, network);
    expect(d.authorization_endpoint).toBe(`${origin}/authorize`);
    expect(d.revocation_endpoint).toBe(`${origin}/revoke`);
    expect(d.escopos_suportados).toEqual(["casa:leitura", "casa:escrita"]);
    expect(await registrarCliente(d.registration_endpoint!, { redirectUri: "http://x/cb", nomeDoCliente: "n", escopos: [] }, network)).toBe("cliente-dinamico-1");
  });

  it("authorization server without S256 → cadastro recusado with sem_s256 [5]", async () => {
    stub.anunciaS256 = false;
    await expect(descobrir(endpoint, network)).rejects.toMatchObject({ codigo: "sem_s256" });
    await expect(descobrir(endpoint, network)).rejects.toBeInstanceOf(ErroDeOauth);
  });

  it("issuer of the metadata of the the diferente of the emissor pedido → metadados_divergentes (RFC 8414 §3.3)", async () => {
    stub.issuer = "https://outro-emissor.example";
    await expect(descobrir(endpoint, network)).rejects.toMatchObject({ codigo: "metadados_divergentes" });
  });

  it("resource of the metadata of the recurso diferente of the endpoint → metadados_divergentes (RFC 9728 §3.3)", async () => {
    stub.resource = `${origin}/outro-mcp`;
    await expect(descobrir(endpoint, network)).rejects.toMatchObject({ codigo: "metadados_divergentes" });
    stub.resource = "https://outro-host.example/mcp";
    await expect(descobrir(endpoint, network)).rejects.toMatchObject({ codigo: "metadados_divergentes" });
  });

  it("controle: the mesmos identificadores with barra final and esquema in maiúsculo passam", async () => {
    stub.issuer = `${origin.replace("http://", "HTTP://")}/`;
    stub.resource = `${endpoint}/`;
    expect((await descobrir(endpoint, network)).emissor).toBe(origin);

    stub.resource = origin;
    expect((await descobrir(endpoint, network)).recurso).toBe(origin);
  });

  it("escopos of the pedido ficam limitados aos of the cadastro (step-up nãthe amplia)", () => {
    expect(escoposDoPedido(["a", "b"], ["b", "zzz"])).toEqual(["b"]);
    expect(escoposDoPedido(["a"], ["zzz"])).toEqual(["a"]);
    expect(escoposDoPedido(["a"], undefined)).toEqual(["a"]);
  });
});



describe("fluxo ponta the ponta: the autoriza, B recebe the próprio link [§8.2, 8.3, §5.1]", () => {
  it("without token: só the tool sintética monta; with token of the, the call leaves with the token of the", async () => {
    const withoutToken = await payload(CONTACT_A, CONVERSATION_A);
    const before = build(withoutToken, CONTACT_A);
    expect(Object.keys(before)).toEqual(["solicitar_acesso_casa"]);

    const response = (await before.solicitar_acesso_casa!.execute({})) as { texto: string; dados: { link: string } };
    expect(response.dados.link).toMatch(/\/api\/v1\/mcp-oauth\/iniciar\/[A-Za-z0-9_-]{43}$/);

    expect(database.tabelas.mcp_oauth_pedidos![0]).toMatchObject({ contact_id: CONTACT_A, conversation_id: CONVERSATION_A, organization_id: ORG });

    expect(await contactAuthorizes(response.dados.link, "alice")).toBe("autorizado");

    const withToken = await payload(CONTACT_A, CONVERSATION_A);
    const after = build(withToken, CONTACT_A);
    expect(Object.keys(after).sort()).toEqual(["casa__casa_ler", "casa__casa_ligar", "solicitar_acesso_casa"]);
    const read = (await after.casa__casa_ler!.execute({})) as { texto: string };
    expect(read.texto).toBe("casa de alice: casa_ler ok");
    expect(stub.chamadas.at(-1)).toMatchObject({ usuario: "alice", ferramenta: "casa_ler" });
  });

  it("B, logo after, nãthe herda the token of the: recebe the próprio link and, autorizando, usa the próprio [5.1]", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");

    const ofB = await payload(CONTACT_B, CONVERSATION_B);
    expect(ofB[0]?.estado).toBe("sem_autorizacao");
    expect(Object.keys(build(ofB, CONTACT_B))).toEqual(["solicitar_acesso_casa"]);

    await contactAuthorizes(await requestLink(CONTACT_B, CONVERSATION_B), "bruno");
    const toolsB = build(await payload(CONTACT_B, CONVERSATION_B), CONTACT_B);
    expect(((await toolsB.casa__casa_ler!.execute({})) as { texto: string }).texto).toBe("casa de bruno: casa_ler ok");
    expect(stub.chamadas.map((c) => c.usuario)).toEqual(["bruno"]);
  });

  it("server montado for the NEVER monta num turno of B (defesa in the montador) [5.1]", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const ofA = await payload(CONTACT_A, CONVERSATION_A);
    expect(Object.keys(build(ofA, CONTACT_B))).toEqual([]);
  });

  it("turno without contact (operador/automaçãthe) nãthe monta server oauth_por_contato [§3]", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    expect(await payload(undefined)).toEqual([]);
  });

  it("organizaçãthe Y nãthe enxerga the server nem the credencial of X [§8.7, 5.2]", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const ofY = await carregarServidoresDoAgenteNoTurno(database.cliente as never, ORG_Y, AGENT, TOOL_IDS, { contatoDoTurno: CONTACT_A, fetch: output });
    expect(ofY).toEqual([]);
    expect(await credencialDoContato(database.cliente as never, ORG_Y, SERVER, CONTACT_A)).toBeNull();
  });
});

describe("cliente público of the DCR with segredo espúrio gravado (regressãthe, VPS 2026-11-02)", () => {
  it("the navegador preencheu the client_secret: the troca ignora the segredo and manda the client_id in the corpo", async () => {
    Object.assign(database.tabelas.ai_agent_mcp_servers![0]!, cifrar("oauth_client_secret", "senha-do-crm-autopreenchida"));
    expect(await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice")).toBe("autorizado");
  });
});



describe("the link é of uso único, expira and the state é amarrado [5.4]", () => {
  it("state reusado, expirado or inexistente → pedido_invalido, without write credencial", async () => {
    const link = await requestLink(CONTACT_A, CONVERSATION_A);
    const state = link.split("/").pop()!;
    expect(await contactAuthorizes(link, "alice")).toBe("autorizado");
    const credentials = database.tabelas.contato_mcp_credenciais!.length;


    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state, code: "qualquer", error: null }, network)).toBe("pedido_invalido");
    expect((await iniciarAutorizacao(database.cliente as never, state)).ok).toBe(false);

    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state: "x".repeat(43), code: "c", error: null }, network)).toBe("pedido_invalido");
    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state: null, code: "c", error: null }, network)).toBe("pedido_invalido");

    const link2 = await requestLink(CONTACT_B, CONVERSATION_B);
    const state2 = link2.split("/").pop()!;
    database.tabelas.mcp_oauth_pedidos!.find((p) => p.id === state2)!.expira_em = new Date(Date.now() - 1000).toISOString();
    expect((await iniciarAutorizacao(database.cliente as never, state2)).ok).toBe(false);
    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state: state2, code: "c", error: null }, network)).toBe("pedido_invalido");

    expect(database.tabelas.contato_mcp_credenciais!.length).toBe(credentials);
  });

  it("dois callbacks simultâneos with the same state: só the consome", async () => {
    const state = (await requestLink(CONTACT_A, CONVERSATION_A)).split("/").pop()!;
    const [x, y] = await Promise.all([consumirPedido(database.cliente as never, state), consumirPedido(database.cliente as never, state)]);
    expect([x, y].filter(Boolean)).toHaveLength(1);
  });

  it("the contact nega in the the (error=access_denied) → nada gravado and the state morre", async () => {
    const state = (await requestLink(CONTACT_A, CONVERSATION_A)).split("/").pop()!;
    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state, code: null, error: "access_denied" }, network)).toBe("recusado_pelo_contato");
    expect(database.tabelas.contato_mcp_credenciais ?? []).toHaveLength(0);
    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state, code: "c", error: null }, network)).toBe("pedido_invalido");
  });
});

describe("the endereçthe of retorno é by server and the callback confere server and iss", () => {
  it("the authorize leva the redirect_uri DESTE server", async () => {
    const state = (await requestLink(CONTACT_A, CONVERSATION_A)).split("/").pop()!;
    const start = await iniciarAutorizacao(database.cliente as never, state);
    expect(start.ok && new URL(start.destino).searchParams.get("redirect_uri")).toMatch(
      new RegExp(`/api/v1/mcp-oauth/callback/${SERVER}$`),
    );
  });

  it("the state of the server that volta by the endereçthe of OUTRO é recusado, without troca of the code", async () => {
    stub.codigos.clear();
    const link = await requestLink(CONTACT_A, CONVERSATION_A);
    const codesBefore = stub.codigos.size;
    expect(await contactAuthorizes(link, "alice", { servidor: OTHER_SERVER })).toBe("pedido_invalido");
    expect(database.tabelas.contato_mcp_credenciais ?? []).toHaveLength(0);

    expect(stub.codigos.size).toBe(codesBefore + 1);
    expect(await processarRetorno(database.cliente as never, { servidor: SERVER, state: link.split("/").pop()!, code: "c", error: null }, network)).toBe("pedido_invalido");
  });

  it("iss (RFC 9207) of outro emissor é recusado; the of the emissor of the server passes", async () => {
    expect(await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice", { iss: "https://outro-as.example" })).toBe("pedido_invalido");
    expect(database.tabelas.contato_mcp_credenciais ?? []).toHaveLength(0);

    expect(await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice", { iss: `${origin}/` })).toBe("autorizado");
  });
});

describe("autorizaçãthe concluíof the with the conversation JÁ encerrada nasce with the revogaçãthe agendada", () => {
  it("retençãthe 0: nasce vencida, nãthe serve to the turno, and the cron revoga in the terceiro", async () => {
    database.tabelas.conversations = [{ id: CONVERSATION_A, organization_id: ORG, contact_id: CONTACT_A, status: "open" }];
    const link = await requestLink(CONTACT_A, CONVERSATION_A);
    database.tabelas.conversations![0]!.status = "closed";
    expect(await contactAuthorizes(link, "alice")).toBe("autorizado");
    const row = database.tabelas.contato_mcp_credenciais![0]!;
    expect(new Date(String(row.revogar_apos)).getTime()).toBeLessThanOrEqual(Date.now());
    expect(await credencialDoContato(database.cliente as never, ORG, SERVER, CONTACT_A)).toBeNull();
    expect(await revogarVencidas(database.cliente as never, network)).toMatchObject({ revogadas: 1 });
    expect(stub.revogados.some((t) => t.startsWith("RT-MARCADOR-alice"))).toBe(true);
  });

  it("with retençãthe of 2 h, nasce with revogar_apos = agora + 2 h; conversation aberta nãthe agenda", async () => {
    database.tabelas.ai_agent_mcp_servers![0]!.retencao_apos_encerramento_horas = 2;
    database.tabelas.conversations = [
      { id: CONVERSATION_A, organization_id: ORG, contact_id: CONTACT_A, status: "resolved" },
      { id: CONVERSATION_B, organization_id: ORG, contact_id: CONTACT_B, status: "open" },
    ];
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    await contactAuthorizes(await requestLink(CONTACT_B, CONVERSATION_B), "bruno");
    const ofA = database.tabelas.contato_mcp_credenciais!.find((c) => c.contact_id === CONTACT_A)!;
    const ofB = database.tabelas.contato_mcp_credenciais!.find((c) => c.contact_id === CONTACT_B)!;
    const hours = (new Date(String(ofA.revogar_apos)).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(1.9);
    expect(hours).toBeLessThanOrEqual(2);
    expect(ofB.revogar_apos).toBeNull();
  });
});

describe("saíof the OAuth: prazo até the fim of the corpo and teto of bytes", () => {
  it("corpo JSON acima of the teto é recusado (registro_falhou), same válido", async () => {
    await expect(
      registrarCliente(`${origin}/register-gigante`, { redirectUri: "http://x/cb", nomeDoCliente: "n", escopos: [] }, network),
    ).rejects.toMatchObject({ codigo: "registro_falhou" });
  });

  it("corpo the conta-gotas nãthe prende além of the prazo of the call", async () => {
    const start = Date.now();
    await expect(
      registrarCliente(`${origin}/register-lento`, { redirectUri: "http://x/cb", nomeDoCliente: "n", escopos: [] }, { ...network, timeoutMs: 300 }),
    ).rejects.toMatchObject({ codigo: "registro_falhou" });
    expect(Date.now() - start).toBeLessThan(2000);
  }, 10_000);
});



describe("token expirado renova without the contact perceber; corrida nãthe corrompe [§8.4, 5.8]", () => {
  it("expirado (or the less of 60 s) renova before of chamar", async () => {
    stub.expiraEmSegundos = 30;
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    stub.expiraEmSegundos = 3600;
    const [s] = await payload(CONTACT_A, CONVERSATION_A);
    expect(s?.estado).toBe("pronto");
    expect(stub.refreshesFeitos).toBe(1);
    expect(((await build([s!], CONTACT_A).casa__casa_ler!.execute({})) as { texto: string }).texto).toBe("casa de alice: casa_ler ok");
  });

  it("duas renovações concorrentes of the MESMA credencial: the refresh in the the, the duas ficam with the token vencedor", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const server = (await import("./registro")).lerLinhaDoServidor(database.tabelas.ai_agent_mcp_servers![0]!)!;
    const readLocal = (await credencialDoContato(database.cliente as never, ORG, SERVER, CONTACT_A))!;
    const [x, y] = await Promise.all([
      renovarCredencial(database.cliente as never, server, CONTACT_A, readLocal, network),
      renovarCredencial(database.cliente as never, server, CONTACT_A, readLocal, network),
    ]);
    expect(stub.refreshesFeitos).toBe(1);
    expect(x?.accessToken).toBeDefined();
    expect(x?.accessToken).toBe(y?.accessToken);
    const final = await credencialDoContato(database.cliente as never, ORG, SERVER, CONTACT_A);
    expect(final?.accessToken).toBe(x?.accessToken);
  });

  it("refresh with invalid_grant apaga the credencial and volta the 'without token'", async () => {
    stub.expiraEmSegundos = 1;
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    stub.refreshs.clear(); // o AS esqueceu todos os refresh tokens
    const [s] = await payload(CONTACT_A, CONVERSATION_A);
    expect(s?.estado).toBe("sem_autorizacao");
    expect(database.tabelas.contato_mcp_credenciais).toHaveLength(0);
  });

  it("401 numa call: renova the vez and repete", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const [s] = await payload(CONTACT_A, CONVERSATION_A);
    const tools = build([s!], CONTACT_A);
    stub.acessos.clear(); // o AS invalidou o access token, o refresh segue bom
    expect(((await tools.casa__casa_ler!.execute({})) as { texto: string }).texto).toBe("casa de alice: casa_ler ok");
    expect(stub.refreshesFeitos).toBe(1);
  });
});



describe("write in turno with contact [§4]", () => {
  it("escrita_delegada DESLIGADA: the write é recusada how before — agora with the código nomeado (#4445)", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const r = (await build(await payload(CONTACT_A, CONVERSATION_A), CONTACT_A).casa__casa_ligar!.execute({ aparelho: "luz" })) as { motivo?: string };
    expect(r.motivo).toBe("escrita_nao_liberada");
    expect(stub.chamadas).toHaveLength(0);
  });

  it("escrita_delegada LIGADA: roda with the token of the contact; without escopo, orienta the step-up (403 insufficient_scope)", async () => {
    database.tabelas.ai_agent_mcp_servers![0]!.escrita_delegada = true;
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const r = (await build(await payload(CONTACT_A, CONVERSATION_A), CONTACT_A).casa__casa_ligar!.execute({ aparelho: "luz" })) as { texto: string };
    expect(r.texto).toContain("solicitar_acesso_casa");
    expect(r.texto).toContain("casa:escrita");
    expect(stub.chamadas.at(-1)).toMatchObject({ usuario: "alice", ferramenta: "casa_ligar" });
    const audit = auditSpy.mock.calls.map((c) => c[0] as { action?: string; metadata?: { tool_name?: string } });
    expect(audit.some((a) => a.action === "mcp.tool_called" && a.metadata?.tool_name === "casa__casa_ligar")).toBe(true);
  });

  it("escrita_delegada LIGADA and escopo concedido: the theçãthe acontece in the conta of the contact", async () => {
    database.tabelas.ai_agent_mcp_servers![0]!.escrita_delegada = true;
    database.tabelas.ai_agent_mcp_servers![0]!.escopos_pedidos = ["casa:leitura", "casa:escrita"];
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const r = (await build(await payload(CONTACT_A, CONVERSATION_A), CONTACT_A).casa__casa_ligar!.execute({ aparelho: "luz" })) as { texto: string };
    expect(r.texto).toBe("casa de alice: casa_ligar ok");
  });
});

// ─── O token não vaza e argumento não manda ────────────────────────────────

describe("the token NEVER leaves of the server and argumento nãthe troca identidade [5.3, 5.7]", () => {
  it("none token marcador aparece in log, auditoria, resposta of tool, database in claro or pedido", async () => {
    database.tabelas.ai_agent_mcp_servers![0]!.escrita_delegada = true;
    const link = await requestLink(CONTACT_A, CONVERSATION_A);
    await contactAuthorizes(link, "alice");
    const tools = build(await payload(CONTACT_A, CONVERSATION_A), CONTACT_A);
    const outputs = [
      await tools.casa__casa_ler!.execute({}),
      await tools.casa__casa_ligar!.execute({ aparelho: "luz" }),
      await tools.solicitar_acesso_casa!.execute({}),
    ];
    const all = JSON.stringify({
      saidas: outputs,
      logs: logSpy.mock.calls,
      auditoria: auditSpy.mock.calls,
      banco: database.tabelas.contato_mcp_credenciais,
      pedidos: database.tabelas.mcp_oauth_pedidos,
    });
    expect(all).not.toMatch(/AT-MARCADOR|RT-MARCADOR/);
    expect(stub.chamadas.every((c) => c.autorizacao?.startsWith("Bearer AT-MARCADOR-alice"))).toBe(true);
  });

  it("argumentos with Authorization/contact nãthe alteram cabeçalho, endpoint nem contact", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    await contactAuthorizes(await requestLink(CONTACT_B, CONVERSATION_B), "bruno");
    const tools = build(await payload(CONTACT_A, CONVERSATION_A), CONTACT_A);
    await tools.casa__casa_ler!.execute({ Authorization: "Bearer AT-MARCADOR-bruno-2", contact_id: CONTACT_B, endpoint: "http://10.0.0.1/" });
    expect(stub.chamadas.at(-1)?.usuario).toBe("alice");

    await tools.solicitar_acesso_casa!.execute({ contact_id: CONTACT_B, escopos: ["casa:leitura"] });
    expect(database.tabelas.mcp_oauth_pedidos!.at(-1)?.contact_id).toBe(CONTACT_A);
  });
});



describe("terceiro fora of the ar nãthe derruba the turno [5.9]", () => {
  it("5xx of the server in the carga → server stays of fora, without exceçãthe", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    stub.fora = true;
    await expect(payload(CONTACT_A, CONVERSATION_A)).resolves.toEqual([]);
  });

  // #3957: o mesmo teto do servidor da organização (`tempos-do-turno.ts`); sem

  it("server that nãthe responde in the carga: corta in the teto of the turno and the turno continues without the tool", { timeout: 30_000 }, async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    stub.trava = true;
    const startLocal = Date.now();
    const servers = await payload(CONTACT_A, CONVERSATION_A);
    expect(Date.now() - startLocal).toBeLessThan(TIMEOUT_DA_DESCOBERTA_NO_TURNO_MS + 4_000);
    expect(servers).toEqual([]);
    expect(Object.keys(build(servers, CONTACT_A))).toEqual([]);
  });

  it("server that trava in the call: the tool corta in the teto of the turno", { timeout: 30_000 }, async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const tools = build(await payload(CONTACT_A, CONVERSATION_A), CONTACT_A);
    stub.trava = true;
    const startLocal = Date.now();
    await tools.casa__casa_ler!.execute({});
    expect(Date.now() - startLocal).toBeLessThan(TIMEOUT_DA_CHAMADA_NO_TURNO_MS + 4_000);
    expect(stub.chamadas).toEqual([]);
  });
});

describe("revogaçãthe in the encerramento and by LGPD [§8.5, §3]", () => {
  it("revogar_apos vencido: revoga in the the (RFC 7009), esvazia the tokens and marca revogado_em", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    const row = database.tabelas.contato_mcp_credenciais![0]!;
    row.revogar_apos = new Date(Date.now() - 1000).toISOString();
    expect(await credencialDoContato(database.cliente as never, ORG, SERVER, CONTACT_A)).toBeNull();

    const r = await revogarVencidas(database.cliente as never, network);
    expect(r).toMatchObject({ revogadas: 1, apagadas: 0 });
    expect(stub.revogados.some((t) => t.startsWith("RT-MARCADOR-alice"))).toBe(true);
    expect(stub.revogados.some((t) => t.startsWith("AT-MARCADOR-alice"))).toBe(true);
    expect(row.revogado_em).toEqual(expect.any(String));
    expect(row.access_token_encrypted).toBeNull();
    expect(row.refresh_token_encrypted).toBeNull();

    expect((await payload(CONTACT_A, CONVERSATION_A))[0]?.estado).toBe("sem_autorizacao");
  });

  it("contact anonimizado: revoga in the terceiro and APAGA the row", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    database.tabelas.contacts!.find((c) => c.id === CONTACT_A)!.is_anonymized = true;
    database.tabelas.contato_mcp_credenciais![0]!.revogar_apos = new Date(Date.now() - 1000).toISOString();
    expect(await revogarVencidas(database.cliente as never, network)).toMatchObject({ revogadas: 0, apagadas: 1 });
    expect(database.tabelas.contato_mcp_credenciais).toHaveLength(0);
  });

  it("the autorizaçãthe nova substitui and revoga the anterior", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    // Com token, o pedido sai pelo step-up (servidor `pronto`).
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A, "pronto"), "alice");
    expect(database.tabelas.contato_mcp_credenciais).toHaveLength(1);
    expect(stub.revogados.length).toBeGreaterThanOrEqual(1);
  });
});

describe("revogaçãthe: rodadas sobrepostas, orçamento, troca of origem and exclusãthe of the contact", () => {
  it("duas rodadas of the cron to the same time: the call to the terceiro by token and the auditoria", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    database.tabelas.contato_mcp_credenciais![0]!.revogar_apos = new Date(Date.now() - 1000).toISOString();
    auditSpy.mockClear();
    const [x, y] = await Promise.all([revogarVencidas(database.cliente as never, network), revogarVencidas(database.cliente as never, network)]);
    expect(x.revogadas + y.revogadas).toBe(1);
    expect(stub.revogados).toHaveLength(2);
    const revocations = auditSpy.mock.calls.filter((c) => (c[0] as { action?: string }).action === "contact.mcp_acesso_revogado");
    expect(revocations).toHaveLength(1);
  });

  it("orçamento esgotado: the rodada for and what nãthe coube stays for the próxima", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    database.tabelas.contato_mcp_credenciais![0]!.revogar_apos = new Date(Date.now() - 1000).toISOString();
    expect(await revogarVencidas(database.cliente as never, { ...network, orcamentoMs: 0 })).toMatchObject({ revogadas: 0, apagadas: 0 });
    expect(stub.revogados).toHaveLength(0);
    expect(await revogarVencidas(database.cliente as never, network)).toMatchObject({ revogadas: 1 });
  });

  it("acessos of the server: revoga with the configuraçãwhat the emitiu, apaga the rows and the pedidos pendentes", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    await requestLink(CONTACT_B, CONVERSATION_B);
    const server = (await import("./registro")).lerLinhaDoServidor(database.tabelas.ai_agent_mcp_servers![0]!)!;
    expect(await revogarAcessosDoServidor(database.cliente as never, server, network)).toBe(1);
    expect(stub.revogados.some((t) => t.startsWith("RT-MARCADOR-alice"))).toBe(true);
    expect(database.tabelas.contato_mcp_credenciais).toHaveLength(0);
    expect(database.tabelas.mcp_oauth_pedidos).toHaveLength(0);
  });

  it("before of excluir the contact: revoga in the terceiro and apaga; outra organizaçãthe nãthe alcançthe", async () => {
    await contactAuthorizes(await requestLink(CONTACT_A, CONVERSATION_A), "alice");
    expect(await revogarAcessosDoContato(database.cliente as never, ORG_Y, CONTACT_A, network)).toBe(0);
    expect(database.tabelas.contato_mcp_credenciais).toHaveLength(1);
    expect(stub.revogados).toHaveLength(0);

    expect(await revogarAcessosDoContato(database.cliente as never, ORG, CONTACT_A, network)).toBe(1);
    expect(stub.revogados.some((t) => t.startsWith("RT-MARCADOR-alice"))).toBe(true);
    expect(database.tabelas.contato_mcp_credenciais).toHaveLength(0);
    expect(auditSpy.mock.calls.map((c) => c[0])).toContainEqual(
      expect.objectContaining({ action: "contact.mcp_acesso_revogado", metadata: expect.objectContaining({ motivo: "exclusao_do_contato" }) }),
    );
  });
});

// Garantia de que a fixture abre a cifra que o código grava.
it("the fixture usa the mesma cifra of the produto", () => {
  expect(Object.keys(cifrar("x", "y"))).toEqual(["x_encrypted", "x_iv", "x_tag"]);
});
