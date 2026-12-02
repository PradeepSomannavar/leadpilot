import type { SupabaseClient } from "@supabase/supabase-js";

import { conferirDefinicao } from "./conferir-definicao";
import { getAdapter } from "./index";
import { sendTemplateForSession } from "./meta/send-template-for-session";

export interface EnvioDeModeloDireto {
  organizationId: string;
  channelSessionId: string;
  provider: string;
  sessionRef: string;
  to: string;
  name: string;
  language: string;
  values: Record<string, string>;
}

export async function enviarModeloDireto(
  db: SupabaseClient,
  sending: EnvioDeModeloDireto,
): Promise<{ externalId: string | null }> {
  const contract = await conferirDefinicao(db, {
    organizationId: sending.organizationId,
    channelSessionId: sending.channelSessionId,
    name: sending.name,
    language: sending.language,
    values: sending.values,
  });

  const adapter = getAdapter(sending.provider as never);
  if (adapter.sendTemplate) {
    return adapter.sendTemplate({
      organizationId: sending.organizationId,
      sessionRef: sending.sessionRef,
      to: sending.to,
      name: sending.name,
      language: sending.language,
      values: sending.values,
      contrato: contract,
    });
  }
  const externalId = await sendTemplateForSession(db, {
    organizationId: sending.organizationId,
    channelSessionId: sending.channelSessionId,
    sessionRef: sending.sessionRef,
    to: sending.to,
    name: sending.name,
    language: sending.language,
    values: sending.values,
  });
  return { externalId };
}
