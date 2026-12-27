import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { authorizationTtlMs } from "@/lib/ai/eligibility/gate";

export function formAuthorizationFields(payload: Record<string, unknown>) {
  return {
    ai_service_consent:
      typeof payload.ai_service_consent === "boolean" ? payload.ai_service_consent : null,
    submission_status: payload.submission_status === "completed" ? "completed" : "incomplete",
    ai_service_consent_version:
      typeof payload.ai_service_consent_version === "string" &&
      payload.ai_service_consent_version.length <= 120
        ? payload.ai_service_consent_version
        : "",
  };
}

export function leadCaptureFields(
  formFields: Record<string, unknown>,
  payload: Record<string, unknown>,
  authorizesAI: boolean,
): Record<string, unknown> {
  return { ...(authorizesAI ? formAuthorizationFields(payload) : {}), ...formFields };
}


export async function authorizeLeadCaptureForAi(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    sourceId: string;
    leadId: string;
    contactId: string;
    requestId: string;
  },
): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("fn_authorize_ai_form_capture", {
      p_organization_id: input.organizationId,
      p_source_id: input.sourceId,
      p_lead_id: input.leadId,
      p_contact_id: input.contactId,
      p_request_id: input.requestId,
      // inteira e a RECUSA deixaria de revogar.
      p_ttl_ms: Math.round(authorizationTtlMs(process.env)),
    });
    if (error) throw error;
    return data === true;
  } catch {
    logger.warn("[elegibilidade] autorização por formulário não gravada", {
      organization_id: input.organizationId,
      source_id: input.sourceId,
      request_id: input.requestId,
    });
    return false;
  }
}
