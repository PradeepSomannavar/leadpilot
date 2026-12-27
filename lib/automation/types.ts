import type { ServiceBoundary } from "@/lib/customer-service/fronteira";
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

  ruleName: string;
  event: EventRow;
  context: Record<string, unknown>;
  requestId: string;

  actionIndex?: number;

  ruleActions?: ReadonlyArray<{ type: string; config?: Record<string, unknown> }>;

  anotarPuloPelaAgenda?: (appointmentId: string | null) => void;

  puloCongeladoPelaAgenda?: { appointment_id: string | null };
}

export interface ActionExecutor {
  type: string;

  postponeUntil?(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null>;
  execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail>;
}
