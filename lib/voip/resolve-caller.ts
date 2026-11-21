/**
 * Identificador de ligações — quem está do outro lado de uma chamada, pelo
 * número.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { encontrarContatoPorTelefoneComBloqueio } from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";

/** Quem ligou, com o bloqueio E o pessoal lidos na mesma consulta que resolveu o contato. */
export interface ContatoDaChamada {
  id: string;
  /** Só `true` positivo recusa (fail-open: `false`/`null` segue como hoje). */
  is_blocked: boolean;
  /** Spec 21, etapa 14: pessoal na ligação é recusado como bloqueado. */
  is_personal: boolean;
}

/** Acha o contato pelo número, ou cria um novo se não existir nenhum. */
export async function resolveOrCreateCallerContact(
  admin: SupabaseClient,
  orgId: string,
  rawPhone: string,
): Promise<ContatoDaChamada | null> {
  const canonico = canonicalPhoneBR(rawPhone);
  if (!canonico || canonico === "unknown") return null;

  const existente = await encontrarContatoPorTelefoneComBloqueio(admin, orgId, canonico);
  if (existente)
    return {
      id: existente.id,
      is_blocked: existente.is_blocked === true,
      is_personal: existente.is_personal === true,
    };

  const { data, error } = await admin
    .from("contacts")
    .insert({
      organization_id: orgId,
      phone_number: canonico,
      source: "voip",
      source_metadata: { origem: "chamada_recebida" },
    })
    .select("id")
    .single();

  if (!error && data) return { id: data.id as string, is_blocked: false, is_personal: false };

  // Corrida: outra chamada (ou mensagem WhatsApp do mesmo número) criou o
  // contato entre o lookup e este insert — uniq_contacts_org_phone reprova …
  if (error?.code === "23505") {
    const depois = await encontrarContatoPorTelefoneComBloqueio(admin, orgId, canonico);
    if (depois)
      return {
        id: depois.id,
        is_blocked: depois.is_blocked === true,
        is_personal: depois.is_personal === true,
      };
  }
  return null;
}
