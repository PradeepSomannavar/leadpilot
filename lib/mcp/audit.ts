/** Audit log dedicado para tool calls MCP. */
import { audit } from "@/lib/audit";
import type { McpContext } from "./types";

interface AuditMcpToolCallInput {
  ctx: McpContext;
  toolName: string;
  args: Record<string, unknown>;
  durationMs: number;
  success: boolean;
  errorMessage?: string;
  resultSummary?: string;
  /**
   * Tamanho, em bytes, do JSON devolvido ao modelo (`tamanhoDoResultado`). Só o
   * NÚMERO: é ele que custa token, e o conteúdo pode ter dado pessoal.
   */
  resultBytes?: number;
  /** O DESFECHO da chamada quando não é sucesso puro: */
  desfecho?: "sem_resultado" | "recusa" | "ok" | "negado" | "erro_externo";
  motivo?: string;
  /** A CONEXÃO de servidor MCP externo de onde a chamada saiu (#4445): */
  conexao?: string;
  /** O TERMO desta chamada, quando a tool declara um (`termoBuscado`). */
  termo?: string;
  /**
   * A ligação de onde a chamada veio, quando quem chama é o agente de VOZ
   * (`workers/voice-agent/agenda-da-voz.ts`).
   */
  chamadaDeVoz?: string;
}

const ARGS_REDACT_KEYS = new Set([
  "authorization",
  "api_key",
  "token",
  "password",
  "cpf",
]);

function redactArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (ARGS_REDACT_KEYS.has(k.toLowerCase())) {
      out[k] = "[redacted]";
    } else if (typeof v === "string" && v.length > 500) {
      out[k] = `${v.slice(0, 500)}...[truncated]`;
    } else {
      out[k] = v;
    }
  }
  return out;
}

export async function auditMcpToolCall(input: AuditMcpToolCallInput): Promise<void> {
  const { ctx, toolName, args, durationMs, success, errorMessage, resultSummary, resultBytes, desfecho, motivo, termo, conexao, chamadaDeVoz } =
    input;

  const metadata: Record<string, unknown> = {
    actor_type: ctx.actor.type,
    actor_id: ctx.actor.id,
    tool_name: toolName,
    args: redactArgs(args),
    duration_ms: durationMs,
    success,
  };

  if (resultSummary) metadata.result_summary = resultSummary.slice(0, 280);
  if (typeof resultBytes === "number" && Number.isFinite(resultBytes) && resultBytes >= 0) {
    metadata.result_bytes = Math.floor(resultBytes);
  }
  if (errorMessage) metadata.error = errorMessage.slice(0, 500);
  if (desfecho) metadata.desfecho = desfecho;
  if (motivo) metadata.motivo = motivo.slice(0, 200);
  // A conexão do servidor externo (#4445): o NOME dela, nunca o endpoint — o
  // endereço pode ter querystring de terceiro e o audit é append-only.
  if (conexao) metadata.conexao = conexao.slice(0, 120);
  // O termo, para a contagem "não achei POR TERMO" (`fn_agent_tool_usage_por_termo`).
  // Mesmo corte do motivo: é texto do cliente e o audit não guarda romance.
  if (termo) metadata.termo = termo.slice(0, 200);
  // O contato da conversa, quando o turno o injetou no ctx (hoje: ferramenta
  // de servidor MCP externo em turno de atendimento, #2147).
  if (ctx.contatoDoTurno) metadata.contact_id = ctx.contatoDoTurno;
  if (chamadaDeVoz) metadata.voice_call_id = chamadaDeVoz;
  if (ctx.actor.type === "ai_agent" && ctx.actor.api_token_id) {
    metadata.actor_api_token_id = ctx.actor.api_token_id;
  }

  await audit({
    action: "mcp.tool_called",
    // Quem age via MCP é um TOKEN, nunca uma linha de auth.users: para um token
    // comum, ctx.actor.id é o id do próprio token (lib/mcp/auth.ts), e mandá-lo …
    actorUserId: null,
    // `||`, não `??`: a ligação de voz não tem token e passa `""`, que a coluna
    // uuid recusaria — e o insert do audit morreria calado.
    actorApiTokenId: ctx.apiTokenId || null,
    organizationId: ctx.organizationId,
    resourceType: "mcp_tool",
    // `resource_id` é uuid no banco; o nome da tool ia aqui como texto e o
    // insert morria com "invalid input syntax for type uuid:
    resourceId: null,
    requestId: ctx.requestId,
    metadata,
  });
}
