
import type { SupabaseClient } from "@supabase/supabase-js";

import { contactOpenDeal, type OpenDealInPipeline } from "@/lib/leads/negocio-aberto-do-contato";


export type OpenLeadCaptureCard = OpenDealInPipeline;

export interface LeadCaptureReuseOptions {

  opcaoDaFonteLigada: boolean;
  organizationId: string;

  contactId: string | null | undefined;

  pipelineId: string;
}


export async function openCardReusedByLeadCapture(
  admin: SupabaseClient,
  options: LeadCaptureReuseOptions,
): Promise<OpenLeadCaptureCard | null> {
  if (!options.opcaoDaFonteLigada) return null;
  if (!options.contactId) return null;
  return contactOpenDeal(
    admin,
    options.organizationId,
    options.contactId,
    options.pipelineId,
  );
}
