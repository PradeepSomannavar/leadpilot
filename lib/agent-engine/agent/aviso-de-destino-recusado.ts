
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";


export const TITULO_AVISO_DE_DESTINO_RECUSADO =
  "Transfer to the intent's pipeline rejected";

export function tituloDoAvisoDeDestinoRecusado(language: Idioma): string {
  return traduzir(TITULO_AVISO_DE_DESTINO_RECUSADO, language);
}

/** Sem PII: diz o que aconteceu com o negócio, nunca quem é o cliente. */
export function corpoDoAvisoDeDestinoRecusado(reason: string, languageLocal: Idioma = "en"): string {
  const base = traduzir(
    "The deal stays OPEN in the source pipeline: the rejection doesn't close or move anything.",
    languageLocal,
  );


  if (reason === "required_fields_missing") {
    return `${base} ${traduzir(
      "The destination stage requires mandatory fields this deal doesn't have. Open the deal, fill in what's missing and redo the action.",
      languageLocal,
    )}`;
  }
  return `${base} ${traduzir("Reason:", languageLocal)} ${reason}.`;
}

export interface EntradaDoAvisoDeDestino {
  organizationId: string;

  leadId: string;

  motivo: string;
}


export async function abreAvisoDeDestinoRecusado(
  admin: SupabaseClient,
  input: EntradaDoAvisoDeDestino,
): Promise<void> {
  try {
    const { data: org } = await admin
      .from("organizations")
      .select("locale")
      .eq("id", input.organizationId)
      .maybeSingle();
    const languageLocal2 = normalizarIdioma((org as { locale?: string | null } | null)?.locale);
    const titleLocal = tituloDoAvisoDeDestinoRecusado(languageLocal2);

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
      body: corpoDoAvisoDeDestinoRecusado(input.motivo, languageLocal2),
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
