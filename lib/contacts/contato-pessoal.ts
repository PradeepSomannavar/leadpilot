/** A RÉGUA ÚNICA DE "CONTATO PESSOAL" (spec 21). */

import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/** O mínimo que a régua precisa ver de uma linha de `contacts`. */
export interface MarcaDePessoal {
  is_personal?: boolean | null;
}

/** A PERGUNTA, num lugar só. */
export function ehContatoPessoal(contato: MarcaDePessoal | null | undefined): boolean {
  return contato?.is_personal === true;
}

/** O que a leitura respondeu. */
export type LeituraDePessoal = { pessoal: boolean; erro: string | null };

/** Mensagem de erro curta: o recibo de evento não carrega stack. */
function mensagemDoErro(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 160) : "desconhecido";
}

/** A consulta canônica: `contacts.is_personal` da organização do chamador. */
export async function lerPessoalDoContato(
  admin: Admin,
  onde: { organizationId: string; contactId: string | null | undefined },
): Promise<LeituraDePessoal> {
  if (!onde.contactId) return { pessoal: false, erro: null };
  try {
    const { data, error } = await admin
      .from("contacts")
      .select("is_personal")
      .eq("organization_id", onde.organizationId)
      .eq("id", onde.contactId)
      .maybeSingle();
    if (error) return { pessoal: false, erro: error.message };
    return { pessoal: ehContatoPessoal(data as MarcaDePessoal | null), erro: null };
  } catch (err) {
    return { pessoal: false, erro: mensagemDoErro(err) };
  }
}

/**
 * O mesmo, para quem só tem a conversa (o worker de mídia recebe
 * `message.conversation_id` e nada mais).
 */
export async function lerPessoalDaConversa(
  admin: Admin,
  onde: { organizationId: string; conversationId: string | null | undefined },
): Promise<LeituraDePessoal> {
  if (!onde.conversationId) return { pessoal: false, erro: null };
  let contactId: string | null;
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("contact_id")
      .eq("organization_id", onde.organizationId)
      .eq("id", onde.conversationId)
      .maybeSingle();
    if (error) return { pessoal: false, erro: error.message };
    contactId = (data as { contact_id?: string | null } | null)?.contact_id ?? null;
  } catch (err) {
    return { pessoal: false, erro: mensagemDoErro(err) };
  }
  return lerPessoalDoContato(admin, { organizationId: onde.organizationId, contactId });
}
