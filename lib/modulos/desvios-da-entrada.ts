/** OS MÓDULOS OPCIONAIS QUE PODEM ASSUMIR UMA MENSAGEM DE ENTRADA. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { moduloLigadoComMemo, type ModuloOpcional } from "@/lib/instalacao/modulos";
import { atenderOuvidoriaNoWhatsApp, portasDaOuvidoria } from "@/lib/ouvidoria/whatsapp";

export interface MensagemDeEntrada {
  organizationId: string;
  conversationId: string;
  contactId: string;
  messageId: string | null;
  texto: string | null;
}

export interface DesvioDaEntrada {
  modulo: ModuloOpcional;
  atender(admin: SupabaseClient, mensagem: MensagemDeEntrada): Promise<{ tratado: boolean; motivo: string }>;
}

export const DESVIOS_DA_ENTRADA: readonly DesvioDaEntrada[] = [
  // #3611 (fatia 2): o relato da Ouvidoria pelo WhatsApp não vira card no funil.
  {
    modulo: "ouvidoria",
    atender: (admin, mensagem) =>
      atenderOuvidoriaNoWhatsApp(admin, mensagem, portasDaOuvidoria(admin, mensagem)),
  },
];

/** O módulo que assumiu a mensagem, ou `null` (o caminho de sempre segue). */
export async function moduloQueAssumeAEntrada(
  admin: SupabaseClient,
  mensagem: MensagemDeEntrada,
  desvios: readonly DesvioDaEntrada[] = DESVIOS_DA_ENTRADA,
): Promise<{ modulo: ModuloOpcional; motivo: string } | null> {
  for (const desvio of desvios) {
    if (!(await moduloLigadoComMemo(admin, desvio.modulo))) continue;
    const { tratado, motivo } = await desvio.atender(admin, mensagem);
    if (tratado) return { modulo: desvio.modulo, motivo };
  }
  return null;
}
