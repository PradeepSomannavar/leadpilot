
import type { SupabaseClient } from "@supabase/supabase-js";

import { isModuleEnabledWithMemo, type OptionalModule } from "@/lib/instalacao/modulos";
import { atenderOuvidoriaNoWhatsApp, portasDaOuvidoria } from "@/lib/ouvidoria/whatsapp";

export interface MensagemDeEntrada {
  organizationId: string;
  conversationId: string;
  contactId: string;
  messageId: string | null;
  texto: string | null;
}

export interface DesvioDaEntrada {
  modulo: OptionalModule;
  atender(admin: SupabaseClient, message: MensagemDeEntrada): Promise<{ tratado: boolean; motivo: string }>;
}

export const DESVIOS_DA_ENTRADA: readonly DesvioDaEntrada[] = [

  {
    modulo: "ouvidoria",
    atender: (admin, message) =>
      atenderOuvidoriaNoWhatsApp(admin, message, portasDaOuvidoria(admin, message)),
  },
];


export async function moduloQueAssumeAEntrada(
  admin: SupabaseClient,
  message: MensagemDeEntrada,
  deviations: readonly DesvioDaEntrada[] = DESVIOS_DA_ENTRADA,
): Promise<{ modulo: OptionalModule; motivo: string } | null> {
  for (const deviation of deviations) {
    if (!(await isModuleEnabledWithMemo(admin, deviation.modulo))) continue;
    const { tratado: handled, motivo: reason } = await deviation.atender(admin, message);
    if (handled) return { modulo: deviation.modulo, motivo: reason };
  }
  return null;
}
