import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRow } from "@/lib/event-log/dispatcher";

export interface ActionResultDetail {
  type: string;
  status: "success" | "failed" | "skipped" | "postponed";
  error?: string;
  detail?: Record<string, unknown>;
}

export interface ActionCtx {
  /** Privado à execução: nunca vem do payload nem do contexto de condições. */
  serviceBoundaries?: Map<string, Promise<ServiceBoundary>>;
  admin: SupabaseClient;
  organizationId: string;
  ruleId: string;
  /** Nome da regra como o operador a nomeou — entra nos avisos que ele lê. */
  ruleName: string;
  event: EventRow;
  context: Record<string, unknown>; // mesmo objeto avaliado pelas condições
  requestId: string;
  /**
   * Posição da ação em `rule.actions` (a lista inteira, não uma filtrada). Compõe
   * o id da entrega do webhook de saída (#1529).
   */
  actionIndex?: number;
  /**
   * A lista inteira `rule.actions`, como gravada. Também compõe o id da entrega
   * (#1529):
   */
  ruleActions?: ReadonlyArray<{ type: string; config?: Record<string, unknown> }>;
  /**
   * Na pré-checagem: o envio avisa que a agenda o faria PULAR (`nao_enviar`
   * com compromisso).
   */
  anotarPuloPelaAgenda?: (appointmentId: string | null) => void;
  /** Na execução: a decisão de pular congelada na primeira avaliação do evento. */
  puloCongeladoPelaAgenda?: { appointment_id: string | null };
}

export interface ActionExecutor {
  type: string;
  /**
   * Pré-checagem opcional: se retornar um ISO timestamp, o EVENTO INTEIRO é
   * adiado para essa hora ANTES de qualquer ação executar (all-or-nothing …
   */
  postponeUntil?(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null>;
  execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail>;
}
