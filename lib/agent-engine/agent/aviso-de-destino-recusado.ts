/**
 * O AVISO NA CENTRAL quando a transferência do ROTEADOR DE INTENÇÃO é recusada
 * (#2297, caminho 1).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

/** A marca do aviso (chave do dicionário) — é pelo título que a dedup o reconhece. */
export const TITULO_AVISO_DE_DESTINO_RECUSADO =
  "Transfer to the intent's pipeline rejected";

export function tituloDoAvisoDeDestinoRecusado(idioma: Idioma): string {
  return traduzir(TITULO_AVISO_DE_DESTINO_RECUSADO, idioma);
}

/** Sem PII: diz o que aconteceu com o negócio, nunca quem é o cliente. */
export function corpoDoAvisoDeDestinoRecusado(motivo: string, idioma: Idioma = "en"): string {
  const base = traduzir(
    "The deal stays OPEN in the source pipeline: the rejection doesn't close or move anything.",
    idioma,
  );
  // O motivo da régua vem como código (`required_fields_missing`) e é o caso
  // nomeado pela issue — a frase dele é a que a pessoa lê ao abrir o aviso.
  if (motivo === "required_fields_missing") {
    return `${base} ${traduzir(
      "The destination stage requires mandatory fields this deal doesn't have. Open the deal, fill in what's missing and redo the action.",
      idioma,
    )}`;
  }
  return `${base} ${traduzir("Reason:", idioma)} ${motivo}.`;
}

export interface EntradaDoAvisoDeDestino {
  organizationId: string;
  /** O negócio de ORIGEM, que continua aberto — é ele que o aviso aponta. */
  leadId: string;
  /** O código/mensagem da recusa, como `transfereParaOFunil` devolveu. */
  motivo: string;
}

/** Abre (se ainda não houver um aberto) o aviso da recusa na Central. */
export async function abreAvisoDeDestinoRecusado(
  admin: SupabaseClient,
  entrada: EntradaDoAvisoDeDestino,
): Promise<void> {
  try {
    const { data: org } = await admin
      .from("organizations")
      .select("locale")
      .eq("id", entrada.organizationId)
      .maybeSingle();
    const idioma = normalizarIdioma((org as { locale?: string | null } | null)?.locale);
    const titulo = tituloDoAvisoDeDestinoRecusado(idioma);

    const { data: jaAberto, error: erroDaBusca } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", entrada.organizationId)
      .eq("kind", "other")
      .eq("ref_kind", "lead")
      .eq("ref_id", entrada.leadId)
      .eq("status", "open")
      .eq("title", titulo)
      .limit(1)
      .maybeSingle();
    if (erroDaBusca) throw new Error(`looking up open notification: ${erroDaBusca.message}`);
    if (jaAberto) return;

    const { error: erroDoInsert } = await admin.from("agent_inbox_items").insert({
      organization_id: entrada.organizationId,
      kind: "other",
      severity: "warn",
      title: titulo,
      body: corpoDoAvisoDeDestinoRecusado(entrada.motivo, idioma),
      ref_kind: "lead",
      ref_id: entrada.leadId,
    });
    if (erroDoInsert) throw new Error(`notification didn't reach the Hub: ${erroDoInsert.message}`);
  } catch (err) {
    logger.warn("[destino-da-intencao] não abri o aviso da recusa na Central", {
      organizationId: entrada.organizationId,
      leadId: entrada.leadId,
      motivo: entrada.motivo,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
    });
  }
}
