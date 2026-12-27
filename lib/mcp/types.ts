import type { MeetingBookingContext } from "@/lib/calendar/meet-delivery";

import type { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import type { Role } from "@/lib/auth/types";

export interface McpContext {
  meetingBooking?: MeetingBookingContext;
  idempotencyKey?: string;
  sourceJobId?: string;

  contatoDoTurno?: string;
  organizationId: string;
  role: Role;
  actor: Actor;
  apiTokenId: string;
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

  requiresRole: Role;
  requiresScope: "mcp:read" | "mcp:write";
  permiteOrgSuspensa?: true;

  redigirParaAuditoria?: (args: Record<string, unknown>) => Record<string, unknown>;

  escritaDelegadaAoContato?: true;

  remotoExterno?: {
    conexao: string;
    escritaLiberada: boolean;
  };
  motivoDoVazio?: (result: unknown) => string | null;

  termoBuscado?: (input: z.infer<z.ZodObject<TInput>>) => string | null;
  handler: (input: z.infer<z.ZodObject<TInput>>, ctx: McpContext) => Promise<unknown>;
}
