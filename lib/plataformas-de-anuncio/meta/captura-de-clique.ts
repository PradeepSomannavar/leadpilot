/**
 * O par ref↔UTM: criado quando alguém clica no botão da landing page (a rota
 * `app/api/v1/anuncios/meta/[org]/route.ts`), consumido quando a mensagem do …
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { desfazerOrigemDeduzida } from "@/lib/leads/origem-por-horario";
import { logger } from "@/lib/logger";

export interface ClickRefDaPaginaCasado {
  /** Só chaves de `CHAVES_DE_UTM`, como a rota as normalizou antes de gravar. */
  utm: Record<string, string>;
}

/**
 * Casa um ref com um contato — a UPDATE condicional que garante que um clique
 * só é consumido UMA vez. `matched_at is null` no WHERE é a trava:
 */
export async function casarClickRef(
  admin: SupabaseClient,
  organizationId: string,
  token: string,
  contactId: string,
): Promise<ClickRefDaPaginaCasado | null> {
  // Quem a dedução tinha posto no clique, lido ANTES do consumo (o UPDATE
  // troca o `contact_id`).
  const { data: antes, error: erroDaReserva } = await admin
    .from("meta_ads_click_refs")
    .select("contact_id, matched_at")
    .eq("organization_id", organizationId)
    .eq("token", token)
    .maybeSingle();
  // O consumo segue: a prova vale mesmo sem saber quem a dedução tinha posto.
  if (erroDaReserva) {
    logger.warn("[meta.captura-de-clique] leitura da reserva por dedução falhou", {
      organizationId,
      detalhe: erroDaReserva.message,
    });
  }
  const reserva = antes as { contact_id?: string | null; matched_at?: string | null } | null;
  const deduzidoPara =
    reserva && reserva.matched_at == null && reserva.contact_id && reserva.contact_id !== contactId
      ? reserva.contact_id
      : null;

  const { data, error } = await admin
    .from("meta_ads_click_refs")
    .update({ matched_at: new Date().toISOString(), contact_id: contactId })
    .eq("organization_id", organizationId)
    .eq("token", token)
    .is("matched_at", null)
    .select("utm")
    .maybeSingle();

  if (error) {
    logger.error("[meta.captura-de-clique] update de match falhou", {
      organizationId,
      codigo: error.code,
      detalhe: error.message,
    });
    return null;
  }
  if (!data) return null;

  const utm = (data as { utm: Record<string, string> | null }).utm;
  // A coluna é `not null` com `check (utm <> '{}')`, então isto é defesa de
  // borda, não caso esperado: linha sem UTM não teria o que estampar.
  if (!utm || Object.keys(utm).length === 0) return null;
  if (deduzidoPara) await desfazerOrigemDeduzida(admin, organizationId, deduzidoPara);
  return { utm };
}
