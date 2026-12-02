
import { codigoDoErro, provedorDaChamada } from "@/lib/ai/log-invocation";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export interface ChamadaDeIa {
  organization_id: string;
  agent_id?: string | null;
  contact_id?: string | null;

  purpose: string;

  provider?: string;
  model: string;
  input_tokens: number;
  output_tokens: number;

  cost_cents: number | null;
  latency_ms: number;

  erro?: { message: string; status?: number } | null;
}

export async function registrarChamadaDeIa(admin: Admin, call: ChamadaDeIa): Promise<void> {
  try {
    const errorLocal = call.erro ?? null;
    const { error } = await admin.from("llm_calls").insert({
      organization_id: call.organization_id,


      agent_id: call.agent_id && call.agent_id.trim() !== "" ? call.agent_id : null,
      contact_id:
        call.contact_id && call.contact_id.trim() !== "" ? call.contact_id : null,
      purpose: call.purpose,

      provider: provedorDaChamada(call.provider, call.model),
      model: call.model,
      input_tokens: Math.max(0, Math.round(call.input_tokens)),
      output_tokens: Math.max(0, Math.round(call.output_tokens)),
      cost_cents: call.cost_cents,
      latency_ms: Math.max(0, Math.round(call.latency_ms)),
      status: errorLocal ? "erro" : "ok",
      error_code: errorLocal ? codigoDoErro({ ...errorLocal }) : null,
      error_message: errorLocal ? errorLocal.message.slice(0, 500) : null,
    });
    if (error) {
      logger.warn("[llm-calls] insert failed", {
        error: error.message,
        organization_id: call.organization_id,
        purpose: call.purpose,
      });
    }
  } catch (err) {
    logger.warn("[llm-calls] insert threw", {
      error: err instanceof Error ? err.message : String(err),
      organization_id: call.organization_id,
      purpose: call.purpose,
    });
  }
}
