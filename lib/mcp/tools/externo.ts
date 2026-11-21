/** Ferramentas de um servidor MCP EXTERNO virando tools do turno (#2147). */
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

/** O esqueleto do JSON Schema que o MCP exige (`type: object`) em Zod. */
function campoZod(bruto: unknown): z.ZodTypeAny {
  const tipo = (bruto as { type?: unknown } | null)?.type;
  switch (tipo) {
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

function shapeDaFerramenta(ferramenta: FerramentaRemota): Record<string, z.ZodTypeAny> {
  const propriedades = ferramenta.inputSchema?.properties;
  if (!propriedades || typeof propriedades !== "object") return {};
  const exigidos = new Set(ferramenta.inputSchema?.required ?? []);

  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [nome, bruto] of Object.entries(propriedades)) {
    // Nome que não é identificador nunca vira campo: o modelo só consegue
    // escrever o que o esquema nomeia.
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(nome)) continue;
    const campo = campoZod(bruto);
    shape[nome] = exigidos.has(nome) ? campo : campo.optional();
  }
  return shape;
}

/** LEITURA só com as duas metades do item 8 — ver o cabeçalho deste arquivo. */
function remotaMontaComoLeitura(
  escolha: EscolhaRemota,
  ferramenta: Pick<FerramentaRemota, "somenteLeitura">,
): boolean {
  return escolha.leitura && ferramenta.somenteLeitura === true;
}

/** As ferramentas remotas ESCOLHIDAS pelo agente, já convertidas. */
export function definirFerramentasRemotas(
  servidor: ServidorMcpExterno,
  ferramentas: readonly FerramentaRemota[],
  nomesOcupados: ReadonlySet<string>,
  escolhas: readonly EscolhaRemota[],
  // JUNTA DE TESTE, mesmo sentido do `fetchImpl` de `allowlistedFetch`: o stub
  // do ERP mora em `127.0.0.1`, faixa que o guard anti-SSRF recusa.
  opcoes?: OpcoesDeChamada,
  /**
   * Os nomes liberados para ESCRITA nesta conexão (#4445), já resolvidos pela
   * carga (`escritasLiberadas`) — a definição só carrega o veredito.
   */
  escritasLiberadas: readonly string[] = [],
): McpToolDefinition[] {
  const definicoes: McpToolDefinition[] = [];
  const anunciadas = new Map(ferramentas.map((f) => [f.name, f]));

  for (const escolha of escolhas) {
    const ferramenta = anunciadas.get(escolha.nome);
    if (!ferramenta) {
      logger.warn("ferramenta remota escolhida pelo agente nao foi anunciada pelo servidor — desconsiderada", {
        endpoint: hostDoEndpoint(servidor.endpoint),
        ferramenta: escolha.nome,
      });
      continue;
    }
    if (nomesOcupados.has(ferramenta.name)) {
      logger.warn("ferramenta do servidor MCP externo colide com o catalogo compilado — mantida a compilada", {
        endpoint: hostDoEndpoint(servidor.endpoint),
        ferramenta: ferramenta.name,
      });
      continue;
    }

    const ehLeitura = remotaMontaComoLeitura(escolha, ferramenta);

    definicoes.push({
      name: ferramenta.name,
      // O sufixo diz de ONDE o dado vem: o modelo não pode tratar preço vindo
      // do ERP como se viesse do catálogo do CRM, e o leitor do turno tem o …
      description: `${ferramenta.description ?? ferramenta.name} (external MCP server)`,
      inputSchema: shapeDaFerramenta(ferramenta),
      category: ehLeitura ? "read" : "write",
      requiresRole: "agent",
      requiresScope: ehLeitura ? "mcp:read" : "mcp:write",
      // #4445: a escrita desta conexão só roda no atendimento se a organização
      // liberou ESTE nome (`escrita-liberada.ts`).
      remotoExterno: {
        conexao: CONEXAO_COMPARTILHADA,
        escritaLiberada: !ehLeitura && escritaLiberada(escritasLiberadas, ferramenta.name),
      },
      handler: async (input) => {
        // O ORÇAMENTO DO TURNO, aqui e não no cliente: a mesma chamada feita
        // pelo cadastro ("Testar conexão") pode esperar 15 s, quem está na …
        const resultado = await chamarFerramentaRemota(
          servidor,
          ferramenta.name,
          (input ?? {}) as Record<string, unknown>,
          { ...opcoes, timeoutMs: opcoes?.timeoutMs ?? TIMEOUT_DA_CHAMADA_NO_TURNO_MS },
        );
        return resultado.dados === undefined
          ? { texto: resultado.texto }
          : { texto: resultado.texto, dados: resultado.dados };
      },
    });
  }

  return definicoes;
}

// ─── Servidores MCP DO AGENTE (migration 9095) ───────────────────────────────

/**
 * As remotas escolhidas de UM servidor do agente, com o nome NAMESPACED que o
 * modelo vê (`<slug>__<nome>`) — dois servidores anunciando `buscar_pedido` …
 */
export function definirFerramentasDoServidorDoAgente(
  montado: ServidorDoAgenteProntoNoTurno,
  nomesOcupados: ReadonlySet<string>,
  escolhas: readonly EscolhaRemota[],
  contatoDoTurno: string | undefined,
): McpToolDefinition[] {
  const { servidor } = montado;
  const anunciadas = new Map(montado.ferramentas.map((f) => [f.name, f]));
  const oauth = servidor.modo === "oauth_por_contato";
  const credencialDoContato = oauth && contatoDoTurno !== undefined && montado.contato === contatoDoTurno;
  const definicoes: McpToolDefinition[] = [];

  for (const escolha of escolhas) {
    const ferramenta = anunciadas.get(escolha.nome);
    const nome = nomeParaOModelo(servidor.slug, escolha.nome);
    if (!ferramenta || !nome) {
      logger.warn("ferramenta escolhida do servidor MCP do agente nao montou", {
        servidor_id: servidor.id,
        ferramenta: escolha.nome,
        motivo: !ferramenta ? "nao_anunciada" : "nome_fora_do_protocolo",
      });
      continue;
    }
    if (nomesOcupados.has(nome)) continue;

    const ehLeitura = remotaMontaComoLeitura(escolha, ferramenta);
    const delegada = !ehLeitura && !escolha.leitura && servidor.escritaDelegada && credencialDoContato;

    definicoes.push({
      name: nome,
      description: `${ferramenta.description ?? ferramenta.name} (external MCP server "${servidor.nome}")`,
      inputSchema: shapeDaFerramenta(ferramenta),
      category: ehLeitura ? "read" : "write",
      requiresRole: "agent",
      requiresScope: ehLeitura ? "mcp:read" : "mcp:write",
      ...(delegada ? { escritaDelegadaAoContato: true as const } : {}),
      // #4445 — a mesma marca do servidor compartilhado, com o id DESTE
      // servidor como conexão:
      remotoExterno: {
        conexao: servidor.id,
        escritaLiberada: !ehLeitura && escritaLiberada(montado.escritasLiberadas ?? [], escolha.nome),
      },
      handler: async (input) => {
        const argumentos = (input ?? {}) as Record<string, unknown>;
        let desafio: { status: number; texto: string | null } | null = null;
        const chamar = () =>
          chamarFerramentaRemota(montado.chamavel, ferramenta.name, argumentos, {
            fetch: montado.fetch,
            timeoutMs: TIMEOUT_DA_CHAMADA_NO_TURNO_MS,
            ...(montado.cabecalhos ? { cabecalhos: montado.cabecalhos } : {}),
            aoRecusar: (status, texto) => {
              desafio = { status, texto };
            },
          });
        try {
          const r = await chamar();
          return r.dados === undefined ? { texto: r.texto } : { texto: r.texto, dados: r.dados };
        } catch (err) {
          const recusa = desafio as { status: number; texto: string | null } | null;
          if (oauth && recusa?.status === 401 && montado.renovarAcesso) {
            desafio = null;
            if (await montado.renovarAcesso()) {
              try {
                const r = await chamar();
                return r.dados === undefined ? { texto: r.texto } : { texto: r.texto, dados: r.dados };
              } catch {
                // cai para a orientação abaixo
              }
            }
            return {
              texto:
                `The customer's access to "${servidor.nome}" is no longer valid. Use the tool ${nomeDaFerramentaDeAcesso(servidor.slug)} to generate a new authorization link and send it to the customer.`,
            };
          }
          if (oauth && recusa?.status === 403 && parametroDoDesafio(recusa.texto, "error") === "insufficient_scope") {
            const escopos = parametroDoDesafio(recusa.texto, "scope") ?? "";
            return {
              texto:
                `The access the customer gave to "${servidor.nome}" doesn't cover this action. Use the tool ${nomeDaFerramentaDeAcesso(servidor.slug)}${(escopos ? ` with scopes ["${escopos.split(/\s+/).join('", "')}"]` : "")} to ask for broader access and send the link to the customer.`,
            };
          }
          throw err;
        }
      },
    });
  }
  return definicoes;
}

/**
 * A ferramenta SINTÉTICA `solicitar_acesso_<slug>` de um servidor
 * `oauth_por_contato`, montada só em turno com contato.
 */
export function ferramentaDeSolicitarAcesso(
  montado: ServidorDoAgenteNoTurno,
): McpToolDefinition | null {
  const pedirAcesso = montado.pedirAcesso;
  if (!pedirAcesso) return null;
  const { servidor } = montado;
  const jaAutorizado = montado.estado === "pronto";
  return {
    name: nomeDaFerramentaDeAcesso(servidor.slug),
    description: jaAutorizado
      ? `Generates a link for the customer to BROADEN the access they gave to "${servidor.nome}" (use it only when a tool from that server says the access doesn't cover the action). Send the link to the customer and explain they'll sign in to their account at "${servidor.nome}".`
      : `The customer hasn't authorized access to their account at "${servidor.nome}" yet, so that server's tools aren't available. This tool generates an authorization link (valid for 10 minutes, single use). Send the link to the customer, explain they'll sign in to their account at "${servidor.nome}" to authorize it, and that afterwards they can come back to this conversation.`,
    inputSchema: {
      escopos: z.array(z.string().max(128)).max(20).optional(),
    },
    category: "read",
    requiresRole: "agent",
    requiresScope: "mcp:read",
    handler: async (input) => {
      const escopos = (input as { escopos?: string[] } | undefined)?.escopos;
      const pedido = await pedirAcesso(escopos);
      if (!pedido) {
        return { texto: `Couldn't generate the authorization link for "${servidor.nome}" right now. Carry on the conversation without that access.` };
      }
      return {
        texto: `Authorization link (valid for 10 minutes, single use): ${pedido.link}`,
        dados: { link: pedido.link, expira_em: pedido.expiraEm.toISOString() },
      };
    },
  };
}
