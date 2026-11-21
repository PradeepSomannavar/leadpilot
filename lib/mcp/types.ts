import type { MeetingBookingContext } from "@/lib/agenda/meet-delivery";
/** Tipos compartilhados do MCP server interno (Spec 11). */
import type { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import type { Role } from "@/lib/auth/types";

export interface McpContext {
  /** Somente o runtime in-process fornece o job original, nunca o cliente MCP. */
  meetingBooking?: MeetingBookingContext;
  /** Chave `Idempotency-Key` da requisição MCP externa, quando enviada. */
  idempotencyKey?: string;
  /** Job estável do runtime in-process; nunca vem dos argumentos da tool. */
  sourceJobId?: string;
  /** O CONTATO que este turno atende — contexto de CONFIANÇA do handler. */
  contatoDoTurno?: string;
  organizationId: string;
  role: Role;
  actor: Actor;
  apiTokenId: string;
  /** Escopos da linha autenticada; nunca argumentos da ferramenta. */
  tokenScopes?: readonly string[];
  requestId: string;
  /** Service-role admin client. Tools devem filtrar `organization_id` em toda query. */
  supabase: SupabaseClient;
}

export type McpToolCategory = "read" | "write" | "handoff";

export interface McpToolDefinition<TInput extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  inputSchema: TInput;
  category: McpToolCategory;
  /** Role mínima para invocar. Read default agent; Write default manager. */
  requiresRole: Role;
  /**
   * Scope obrigatório no `api_tokens.scopes` (ex: `mcp:read`, `mcp:write`).
   * Ausência → -32002 forbidden.
   */
  requiresScope: "mcp:read" | "mcp:write";
  /**
   * Atende token de empresa SUSPENSA (`McpAuthResult.orgSuspensa`). Só a
   * privacidade (LGPD nunca é bloqueada — decisão do dono, 30/09);
   */
  permiteOrgSuspensa?: true;
  /** Limpa os args ANTES da auditoria (os dois ingressos: runtime e `/api/mcp`). */
  redigirParaAuditoria?: (args: Record<string, unknown>) => Record<string, unknown>;
  /** ESCRITA DELEGADA AO CONTATO (servidores MCP por agente, migration 9095). */
  escritaDelegadaAoContato?: true;
  /** A ferramenta é de um SERVIDOR MCP EXTERNO (#4445) — e de qual conexão. */
  remotoExterno?: {
    conexao: string;
    /** `true` só quando a configuração da organização liberou ESTE nome nesta conexão. */
    escritaLiberada: boolean;
  };
  /** O que a tool DECLARA quando a resposta é um vazio que NÃO é sucesso. */
  motivoDoVazio?: (resultado: unknown) => string | null;
  /**
   * O que a tool DECLARA como o "termo" desta chamada — o que a pessoa escreveu
   * na busca, para o painel poder contar "não achei" POR TERMO e não só …
   */
  termoBuscado?: (input: z.infer<z.ZodObject<TInput>>) => string | null;
  handler: (input: z.infer<z.ZodObject<TInput>>, ctx: McpContext) => Promise<unknown>;
}
