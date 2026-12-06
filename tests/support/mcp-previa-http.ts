import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { outboundFetch } from "@/lib/mcp/servidor-externo/chamada";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";

export interface FerramentaMcpSintetica {
  name: string;
  leitura?: boolean;
}
export interface ChamadaMcpObservada {
  metodo: string;
  ferramenta?: string;
  argumentos?: unknown;
  autenticada: boolean;
  contato?: string;
}

export async function abrirMcpDaPrevia(tools: FerramentaMcpSintetica[]) {
  const key = "credencial-sintetica-do-fornecedor-mcp";
  const calls: ChamadaMcpObservada[] = [];
  let refuse = false;
  const server = createServer(async (req, res) => {
    if (req.method !== "POST") { res.writeHead(req.method === "DELETE" ? 200 : 405).end(); return; }
    const parts: Buffer[] = [];
    try {
      for await (const part of req) parts.push(Buffer.from(part));
      const message = JSON.parse(Buffer.concat(parts).toString()) as {
        id?: number | string; method?: string;
        params?: { protocolVersion?: string; name?: string; arguments?: unknown };
      };
      const observada: ChamadaMcpObservada = {
        metodo: message.method ?? "",
        autenticada: req.headers.authorization === `Bearer ${key}`,
        ...(typeof req.headers["x-deskcomm-contato-id"] === "string"
          ? { contato: req.headers["x-deskcomm-contato-id"] } : {}),
      };
      if (message.method === "tools/call") {
        observada.ferramenta = message.params?.name;
        observada.argumentos = message.params?.arguments;
      }
      calls.push(observada);
      if (!observada.autenticada) { res.writeHead(401).end(); return; }
      if (message.id === undefined) { res.writeHead(202).end(); return; }
      const result = message.method === "initialize"
        ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} },
            serverInfo: { name: "fornecedor-sintetico", version: "1" } }
        : message.method === "tools/list"
          ? { tools: tools.map((f) => ({ name: f.name,
              inputSchema: { type: "object", properties: { consulta: { type: "string" } } },
              ...(f.leitura === undefined ? {} : { annotations: { readOnlyHint: f.leitura } }),
            })) }
          : message.method === "tools/call"
            ? { content: [{ type: "text", text: refuse ? "Consulta sintética recusada." : "O catálogo sintético está disponível." }],
                ...(refuse ? { isError: true } : {}) }
            : null;
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sessao-sintetica" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: result }));
    } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
  });
  server.requestTimeout = 3_000;
  server.headersTimeout = 3_000;
  server.setTimeout(3_000, (socket) => socket.destroy());
  try {
    await new Promise<void>((resolves, reject) => {
      const control = new AbortController();
      const timer = setTimeout(() => { control.abort(); reject(new Error("mcp_sintetico_listen_timeout")); }, 5_000);
      const failed = (error: Error) => { clearTimeout(timer); reject(error); };
      server.once("error", failed);
      server.listen({ host: "127.0.0.1", port: 0, signal: control.signal }, () => {
        clearTimeout(timer); server.removeListener("error", failed); resolves();
      });
    });
  } catch (error) { server.closeAllConnections(); server.close(); throw error; }
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const fetchOfProvider = outboundFetch(endpoint, {
    conferirUrl: (target) => { if (target !== endpoint) assertSafeOutboundUrl(target); },
    conferirIp: async (host) => { if (host !== "127.0.0.1") await assertSafeResolvedDestination(host); },
  });
  return {
    endpoint, chave: key, chamadas: calls, fetch: fetchOfProvider,
    recusar: () => { refuse = true; },
    async fechar() {
      if (!server.listening) return;
      await new Promise<void>((resolves, reject) => {
        const timer = setTimeout(() => reject(new Error("mcp_sintetico_cleanup_timeout")), 3_000);
        server.closeAllConnections();
        server.close((error) => { clearTimeout(timer); if (error) reject(error); else resolves(); });
      });
    },
  };
}
