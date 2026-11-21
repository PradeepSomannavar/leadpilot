/** UM MODELO APROVADO, FORA DE QUALQUER CONVERSA — o envio de quem avisa a equipe. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { conferirDefinicao } from "./conferir-definicao";
import { getAdapter } from "./index";
import { sendTemplateForSession } from "./meta/send-template-for-session";

export interface EnvioDeModeloDireto {
  organizationId: string;
  /** A conexão que envia — dona da definição e da credencial. */
  channelSessionId: string;
  provider: string;
  /** O identificador da conexão no provedor (`resolveSessionRef`). */
  sessionRef: string;
  /** O destinatário já resolvido pelo adapter (`resolveRecipient`). */
  to: string;
  name: string;
  language: string;
  values: Record<string, string>;
}

export async function enviarModeloDireto(
  db: SupabaseClient,
  envio: EnvioDeModeloDireto,
): Promise<{ externalId: string | null }> {
  const contrato = await conferirDefinicao(db, {
    organizationId: envio.organizationId,
    channelSessionId: envio.channelSessionId,
    name: envio.name,
    language: envio.language,
    values: envio.values,
  });

  const adapter = getAdapter(envio.provider as never);
  if (adapter.sendTemplate) {
    return adapter.sendTemplate({
      organizationId: envio.organizationId,
      sessionRef: envio.sessionRef,
      to: envio.to,
      name: envio.name,
      language: envio.language,
      values: envio.values,
      contrato,
    });
  }
  const externalId = await sendTemplateForSession(db, {
    organizationId: envio.organizationId,
    channelSessionId: envio.channelSessionId,
    sessionRef: envio.sessionRef,
    to: envio.to,
    name: envio.name,
    language: envio.language,
    values: envio.values,
  });
  return { externalId };
}
