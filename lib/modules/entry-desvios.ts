
import type { SupabaseClient } from "@supabase/supabase-js";

import { isModuleEnabledWithMemo, type OptionalModule } from "@/lib/installation/modules";
import { handleOmbudsmanOnWhatsApp, ombudsmanPorts } from "@/lib/ombudsman/whatsapp";

export interface IncomingMessage {
  organizationId: string;
  conversationId: string;
  contactId: string;
  messageId: string | null;
  texto: string | null;
}

export interface InboundDiversion {
  modulo: OptionalModule;
  atender(admin: SupabaseClient, message: IncomingMessage): Promise<{ tratado: boolean; motivo: string }>;
}

export const INBOUND_DIVERSIONS: readonly InboundDiversion[] = [

  {
    modulo: "ouvidoria",
    atender: (admin, message) =>
      handleOmbudsmanOnWhatsApp(admin, message, ombudsmanPorts(admin, message)),
  },
];


export async function moduleThatHandlesInbound(
  admin: SupabaseClient,
  message: IncomingMessage,
  deviations: readonly InboundDiversion[] = INBOUND_DIVERSIONS,
): Promise<{ modulo: OptionalModule; motivo: string } | null> {
  for (const deviation of deviations) {
    if (!(await isModuleEnabledWithMemo(admin, deviation.modulo))) continue;
    const { tratado: handled, motivo: reason } = await deviation.atender(admin, message);
    if (handled) return { modulo: deviation.modulo, motivo: reason };
  }
  return null;
}
