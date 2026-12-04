
import { z } from "zod";

import {
  chamarFerramentaRemota,
  type FerramentaRemota,
  type OpcoesDeChamada,
} from "@/lib/mcp/servidor-externo/chamada";
import type { EscolhaRemota } from "@/lib/mcp/servidor-externo/ids";
import { CONEXAO_COMPARTILHADA, escritaLiberada } from "@/lib/mcp/servidor-externo/escrita-liberada";
import { hostDoEndpoint, type ServidorMcpExterno } from "@/lib/mcp/servidor-externo/registro";
import type {
  ServidorDoAgenteNoTurno,
  ServidorDoAgenteProntoNoTurno,
} from "@/lib/mcp/servidor-externo/do-agente/carregar";
import { parametroDoDesafio } from "@/lib/mcp/servidor-externo/do-agente/oauth";
import { TIMEOUT_DA_CHAMADA_NO_TURNO_MS } from "@/lib/mcp/servidor-externo/tempos-do-turno";
import {
  nomeDaFerramentaDeAcesso,
  nomeParaOModelo,
} from "@/lib/mcp/servidor-externo/do-agente/registro";
import type { McpToolDefinition } from "@/lib/mcp/types";
import { logger } from "@/lib/logger";


function fieldZod(raw: unknown): z.ZodTypeAny {
  const type = (raw as { type?: unknown } | null)?.type;
  switch (type) {
    case "string":
      return z.string();
    case "number":
      return z.number();
    case "integer":
      return z.number().int();
    case "boolean":
      return z.boolean();
    case "array":
      return z.array(z.unknown());
    case "object":
      return z.record(z.string(), z.unknown());
    default:
      return z.unknown();
  }
}

function shapeOfTool(tool: FerramentaRemota): Record<string, z.ZodTypeAny> {
  const properties = tool.inputSchema?.properties;
  if (!properties || typeof properties !== "object") return {};
  const required = new Set(tool.inputSchema?.required ?? []);

  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [name, raw] of Object.entries(properties)) {
    // Nome que não é identificador nunca vira campo: o modelo só consegue

    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) continue;
    const field = fieldZod(raw);
    shape[name] = required.has(name) ? field : field.optional();
  }
  return shape;
}


function remoteBuildsAsReading(
  choice: EscolhaRemota,
  tool: Pick<FerramentaRemota, "somenteLeitura">,
): boolean {
  return choice.leitura && tool.somenteLeitura === true;
}


export function definirFerramentasRemotas(
  server: ServidorMcpExterno,
  tools: readonly FerramentaRemota[],
  namesBusy: ReadonlySet<string>,
  choices: readonly EscolhaRemota[],
  // JUNTA DE TESTE, mesmo sentido do `fetchImpl` de `allowlistedFetch`: o stub
  // do ERP mora em `127.0.0.1`, faixa que o guard anti-SSRF recusa.
  options?: OpcoesDeChamada,

  writesReleased: readonly string[] = [],
): McpToolDefinition[] {
  const definitions: McpToolDefinition[] = [];
  const advertised = new Map(tools.map((f) => [f.name, f]));

  for (const choice of choices) {
    const tool = advertised.get(choice.nome);
    if (!tool) {
      logger.warn("ferramenta remota escolhida pelo agente nao foi anunciada pelo servidor — desconsiderada", {
        endpoint: hostDoEndpoint(server.endpoint),
        ferramenta: choice.nome,
      });
      continue;
    }
    if (namesBusy.has(tool.name)) {
      logger.warn("ferramenta do servidor MCP externo colide com o catalogo compilado — mantida a compilada", {
        endpoint: hostDoEndpoint(server.endpoint),
        ferramenta: tool.name,
      });
      continue;
    }

    const isReading = remoteBuildsAsReading(choice, tool);

    definitions.push({
      name: tool.name,


      description: `${tool.description ?? tool.name} (external MCP server)`,
      inputSchema: shapeOfTool(tool),
      category: isReading ? "read" : "write",
      requiresRole: "agent",
      requiresScope: isReading ? "mcp:read" : "mcp:write",
      // #4445: a escrita desta conexão só roda no atendimento se a organização

      remotoExterno: {
        conexao: CONEXAO_COMPARTILHADA,
        escritaLiberada: !isReading && escritaLiberada(writesReleased, tool.name),
      },
      handler: async (input) => {


        const result = await chamarFerramentaRemota(
          server,
          tool.name,
          (input ?? {}) as Record<string, unknown>,
          { ...options, timeoutMs: options?.timeoutMs ?? TIMEOUT_DA_CHAMADA_NO_TURNO_MS },
        );
        return result.dados === undefined
          ? { texto: result.texto }
          : { texto: result.texto, dados: result.dados };
      },
    });
  }

  return definitions;
}




export function definirFerramentasDoServidorDoAgente(
  built: ServidorDoAgenteProntoNoTurno,
  namesBusy: ReadonlySet<string>,
  choices: readonly EscolhaRemota[],
  contactOfShift: string | undefined,
): McpToolDefinition[] {
  const { servidor: server } = built;
  const advertised = new Map(built.ferramentas.map((f) => [f.name, f]));
  const oauth = server.modo === "oauth_por_contato";
  const credentialOfContact = oauth && contactOfShift !== undefined && built.contato === contactOfShift;
  const definitions: McpToolDefinition[] = [];

  for (const choice of choices) {
    const tool = advertised.get(choice.nome);
    const name = nomeParaOModelo(server.slug, choice.nome);
    if (!tool || !name) {
      logger.warn("ferramenta escolhida do servidor MCP do agente nao montou", {
        servidor_id: server.id,
        ferramenta: choice.nome,
        motivo: !tool ? "nao_anunciada" : "nome_fora_do_protocolo",
      });
      continue;
    }
    if (namesBusy.has(name)) continue;

    const isReading = remoteBuildsAsReading(choice, tool);
    const delegated = !isReading && !choice.leitura && server.escritaDelegada && credentialOfContact;

    definitions.push({
      name: name,
      description: `${tool.description ?? tool.name} (external MCP server "${server.nome}")`,
      inputSchema: shapeOfTool(tool),
      category: isReading ? "read" : "write",
      requiresRole: "agent",
      requiresScope: isReading ? "mcp:read" : "mcp:write",
      ...(delegated ? { escritaDelegadaAoContato: true as const } : {}),


      remotoExterno: {
        conexao: server.id,
        escritaLiberada: !isReading && escritaLiberada(built.escritasLiberadas ?? [], choice.nome),
      },
      handler: async (input) => {
        const args = (input ?? {}) as Record<string, unknown>;
        let challenge: { status: number; texto: string | null } | null = null;
        const call = () =>
          chamarFerramentaRemota(built.chamavel, tool.name, args, {
            fetch: built.fetch,
            timeoutMs: TIMEOUT_DA_CHAMADA_NO_TURNO_MS,
            ...(built.cabecalhos ? { cabecalhos: built.cabecalhos } : {}),
            aoRecusar: (status, text) => {
              challenge = { status, texto: text };
            },
          });
        try {
          const r = await call();
          return r.dados === undefined ? { texto: r.texto } : { texto: r.texto, dados: r.dados };
        } catch (err) {
          const refusal = challenge as { status: number; texto: string | null } | null;
          if (oauth && refusal?.status === 401 && built.renovarAcesso) {
            challenge = null;
            if (await built.renovarAcesso()) {
              try {
                const r = await call();
                return r.dados === undefined ? { texto: r.texto } : { texto: r.texto, dados: r.dados };
              } catch {
                // cai para a orientação abaixo
              }
            }
            return {
              texto:
                `The customer's access to "${server.nome}" is no longer valid. Use the tool ${nomeDaFerramentaDeAcesso(server.slug)} to generate a new authorization link and send it to the customer.`,
            };
          }
          if (oauth && refusal?.status === 403 && parametroDoDesafio(refusal.texto, "error") === "insufficient_scope") {
            const scopes = parametroDoDesafio(refusal.texto, "scope") ?? "";
            return {
              texto:
                `The access the customer gave to "${server.nome}" doesn't cover this action. Use the tool ${nomeDaFerramentaDeAcesso(server.slug)}${(scopes ? ` with scopes ["${scopes.split(/\s+/).join('", "')}"]` : "")} to ask for broader access and send the link to the customer.`,
            };
          }
          throw err;
        }
      },
    });
  }
  return definitions;
}

/**
 * A ferramenta SINTÉTICA `solicitar_acesso_<slug>` de um servidor
 * `oauth_por_contato`, montada só em turno com contato.
 */
export function ferramentaDeSolicitarAcesso(
  built: ServidorDoAgenteNoTurno,
): McpToolDefinition | null {
  const requestAccess = built.pedirAcesso;
  if (!requestAccess) return null;
  const { servidor: server } = built;
  const alreadyAuthorized = built.estado === "pronto";
  return {
    name: nomeDaFerramentaDeAcesso(server.slug),
    description: alreadyAuthorized
      ? `Generates a link for the customer to BROADEN the access they gave to "${server.nome}" (use it only when a tool from that server says the access doesn't cover the action). Send the link to the customer and explain they'll sign in to their account at "${server.nome}".`
      : `The customer hasn't authorized access to their account at "${server.nome}" yet, so that server's tools aren't available. This tool generates an authorization link (valid for 10 minutes, single use). Send the link to the customer, explain they'll sign in to their account at "${server.nome}" to authorize it, and that afterwards they can come back to this conversation.`,
    inputSchema: {
      escopos: z.array(z.string().max(128)).max(20).optional(),
    },
    category: "read",
    requiresRole: "agent",
    requiresScope: "mcp:read",
    handler: async (input) => {
      const scopes = (input as { escopos?: string[] } | undefined)?.escopos;
      const request = await requestAccess(scopes);
      if (!request) {
        return { texto: `Couldn't generate the authorization link for "${server.nome}" right now. Carry on the conversation without that access.` };
      }
      return {
        texto: `Authorization link (valid for 10 minutes, single use): ${request.link}`,
        dados: { link: request.link, expira_em: request.expiraEm.toISOString() },
      };
    },
  };
}
