/**
 * Config da borda CRM pós-fusão. O transporte MCP HTTP do Vendaval MORREU: o CRM
 * é o mesmo processo/banco agora.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface CrmEdgeConfig {
  /** admin client (service role) — usado só pelas bordas que chamam handlers do app. */
  supabase: SupabaseClient;
  /**
   * ai_agents.id do agente PUBLICADO deste turno (Fase 2B) — vira o actor.id do
   * envio (audit/metadata do CRM). Ausente = id genérico do engine.
   */
  agentActorId?: string;
}

/** Falha de transporte da borda (Supabase/WAHA fora) — transiente, o job re-tenta. */
export class CrmTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CrmTransportError';
  }
}

export function crmEdgeConfigFromEnv(env: {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}): CrmEdgeConfig {
  return {
    supabase: createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}
