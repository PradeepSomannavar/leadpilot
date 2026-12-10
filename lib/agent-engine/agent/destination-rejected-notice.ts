
import type { SupabaseClient } from "@supabase/supabase-js";

import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";


export const DESTINATION_REJECTED_NOTICE_TITLE =
  "Transfer to the intent's pipeline rejected";

export function destinationRejectedNoticeTitle(language: Idioma): string {
  return translate(DESTINATION_REJECTED_NOTICE_TITLE, language);
}

/** Sem PII: diz o que aconteceu com o negócio, nunca quem é o cliente. */
export function destinationRejectedNoticeBody(reason: string, languageLocal: Idioma = "en"): string {
  const base = translate(
    "The deal stays OPEN in the source pipeline: the rejection doesn't close or move anything.",
    languageLocal,
  );


  if (reason === "required_fields_missing") {
    return `${base} ${translate(
      "The destination stage requires mandatory fields this deal doesn't have. Open the deal, fill in what's missing and redo the action.",
      languageLocal,
    )}`;
  }
  return `${base} ${translate("Reason:", languageLocal)} ${reason}.`;
}

export interface DestinationNoticeInput {
  organizationId: string;

  leadId: string;

  motivo: string;
}


export async function openDestinationRejectedNotice(
  admin: SupabaseClient,
  input: DestinationNoticeInput,
): Promise<void> {
  try {
    const { data: org } = await admin
      .from("organizations")
      .select("locale")
      .eq("id", input.organizationId)
      .maybeSingle();
    const languageLocal2 = normalizeLanguage((org as { locale?: string | null } | null)?.locale);
    const titleLocal = destinationRejectedNoticeTitle(languageLocal2);

    const { data: alreadyOpen, error: errorFromSearch } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("kind", "other")
      .eq("ref_kind", "lead")
      .eq("ref_id", input.leadId)
      .eq("status", "open")
      .eq("title", titleLocal)
      .limit(1)
      .maybeSingle();
    if (errorFromSearch) throw new Error(`looking up open notification: ${errorFromSearch.message}`);
    if (alreadyOpen) return;

    const { error: errorOfInsert } = await admin.from("agent_inbox_items").insert({
      organization_id: input.organizationId,
      kind: "other",
      severity: "warn",
      title: titleLocal,
      body: destinationRejectedNoticeBody(input.motivo, languageLocal2),
      ref_kind: "lead",
      ref_id: input.leadId,
    });
    if (errorOfInsert) throw new Error(`notification didn't reach the Hub: ${errorOfInsert.message}`);
  } catch (err) {
    logger.warn("[destino-da-intencao] não abri o aviso da recusa na Central", {
      organizationId: input.organizationId,
      leadId: input.leadId,
      motivo: input.motivo,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
    });
  }
}
