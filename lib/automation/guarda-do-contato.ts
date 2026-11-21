/**
 * As guardas COMPARTILHADAS por toda ação que manda mensagem para um contato:
 * existe, não está bloqueado, tem telefone, tem consentimento.
 */
import type { ActionCtx } from "@/lib/automation/types";
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";

export type MotivoDeBloqueio = "no_contact" | "contact_blocked" | "no_phone" | "consent_declined";

export interface ContatoLiberadoParaEnvio {
  id: string;
  phone_number: string;
}

interface ContatoDoContexto {
  id: string;
  is_blocked?: boolean;
  phone_number?: string | null;
  consent?: unknown;
}

export type ResultadoDaGuarda =
  | { ok: true; contact: ContatoLiberadoParaEnvio }
  | { ok: false; reason: MotivoDeBloqueio };

/**
 * Corre as 4 guardas, na ordem que mais barato falha primeiro (nenhum dado
 * lido antes de saber que há contato).
 */
export function checarGuardasDeContato(
  ctx: Pick<ActionCtx, "context"> & Partial<ActionCtx>,
): ResultadoDaGuarda {
  const contact = ctx.context.contact as ContatoDoContexto | undefined;
  if (!contact) return { ok: false, reason: "no_contact" };
  if (contact.is_blocked) return { ok: false, reason: "contact_blocked" };
  if (!contact.phone_number) return { ok: false, reason: "no_phone" };
  // Recusa registrada — não "grant ausente". Ver o cabeçalho. Nos DOIS formatos, `declined_at` da captação e
  // `granted: false` da ficha: `lib/lgpd/recusa-registrada.ts`.
  if (recusaRegistrada(contact.consent)) return { ok: false, reason: "consent_declined" };
  return { ok: true, contact: { id: contact.id, phone_number: contact.phone_number } };
}
