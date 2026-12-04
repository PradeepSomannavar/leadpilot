
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import {
  destinoDoAvisoEhDeMembroDaEquipe,
  ehNumeroInternoDeAviso,
  lerNumeroInternoDeAviso,
  registrarMensagemIgnorada,
  type ChatIdentidade,
} from "./numero-interno-de-aviso";
import { logger } from "@/lib/logger";
import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { audit } from "@/lib/audit";

const REPLY = /^(RESPONDER|PERGUNTAR)\s+([0-9a-f-]{36})\s+([\s\S]+)$/i;
const CaseId = z.string().uuid();

export type ResultadoDeRespostaWhatsApp = "accepted" | "duplicate" | "unavailable" | "malformed" | null;

export type ComandoDeRespostaDoSuporte = {
  caseId: string;
  action: "resolved" | "need_lead_info";
  body: string;
  updateEventId?: string;
};


export function parseComandoDeRespostaDoSuporte(
  text: string | null | undefined,
): ComandoDeRespostaDoSuporte | null {
  if (!text) return null;
  const m = REPLY.exec(text.trim());
  if (!m) return null;
  const caseId = CaseId.safeParse(m[2]);
  const action = m[1]?.toUpperCase();
  const remaining = m[3]?.trim() ?? "";
  const cycle = /^ATUALIZACAO\s+([0-9a-f-]{36})\s+([\s\S]+)$/i.exec(remaining);
  if (/^ATUALIZACAO(?:\s|$)/i.test(remaining) && (!cycle || !CaseId.safeParse(cycle[1]).success)) return null;
  const body = cycle ? cycle[2]!.trim() : remaining;
  if (!caseId.success || !action || body.length === 0 || body.length > 4000) return null;
  return {
    caseId: caseId.data,
    action: action === "PERGUNTAR" ? "need_lead_info" : "resolved",
    body,
    ...(cycle ? { updateEventId: cycle[1] } : {}),
  };
}


export async function consumirRespostaDoSuporteNoWhatsApp(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    channelSessionId: string;
    identidade: ChatIdentidade;
    direction: "inbound" | "outbound";
    texto: string | null;
    externalId: string;
  },
): Promise<boolean> {
  const { consumed } = await consumirComResultado(admin, input);
  return consumed;
}

export async function consumirComResultado(
  admin: SupabaseClient,
  inputLocal: {
    organizationId: string;
    channelSessionId: string;
    identidade: ChatIdentidade;
    direction: "inbound" | "outbound";
    texto: string | null;
    externalId: string;
  },
): Promise<{ consumed: boolean; result: ResultadoDeRespostaWhatsApp }> {
  const internal = await ehNumeroInternoDeAviso(
    admin,
    inputLocal.organizationId,
    inputLocal.identidade,
  );
  if (!internal) return { consumed: false, result: null };


  const config = await lerNumeroInternoDeAviso(admin, inputLocal.organizationId);


  const phone = inputLocal.identidade.phone ??
    (inputLocal.identidade.kind === "lid" ? config.destino : null);

  const command = inputLocal.direction === "inbound"
    ? parseComandoDeRespostaDoSuporte(inputLocal.texto)
    : null;



  if (inputLocal.direction === "inbound" && !command && destinoDoAvisoEhDeMembroDaEquipe(config)) {
    return { consumed: false, result: null };
  }



  if (!config.respostaWhatsappHabilitada || config.sessaoId !== inputLocal.channelSessionId) {
    await registrarMensagemIgnorada(admin, inputLocal.organizationId, {
      direction: inputLocal.direction,
      sessionId: inputLocal.channelSessionId,
    });
    return { consumed: true, result: null };
  }

  if (!command || !phone || !inputLocal.externalId) {
    await registrarMensagemIgnorada(admin, inputLocal.organizationId, {
      direction: inputLocal.direction,
      sessionId: inputLocal.channelSessionId,
    });
    if (inputLocal.direction === "inbound" && phone && inputLocal.externalId &&
        /^(RESPONDER|PERGUNTAR)(?:\s|$)/i.test(inputLocal.texto?.trim() ?? "")) {
      await sendConfirmation(admin, inputLocal, config, "malformed");
    }
    return {
      consumed: true,
      result: inputLocal.direction === "inbound" && /^(RESPONDER|PERGUNTAR)(?:\s|$)/i.test(inputLocal.texto?.trim() ?? "")
        ? "malformed"
        : null,
    };
  }

  let data: unknown;
  let error: { message: string } | null;
  try {
    const reply = await admin.rpc("fn_responder_caso_por_whatsapp" as never, {
      p_org: inputLocal.organizationId,
      p_case: command.caseId,
      p_session: inputLocal.channelSessionId,
      p_phone_variants: phoneLookupVariants(phone),
      p_action: command.action,
      p_body: command.body,
      p_message_key: `${inputLocal.channelSessionId}:${inputLocal.externalId}`,
      p_update_event: command.updateEventId ?? null,
    } as never);
    data = reply.data;
    error = reply.error;
  } catch (err) {
    data = null;
    error = { message: err instanceof Error ? err.message : String(err) };
  }
  if (error) {
    logger.warn("[case-reply-whatsapp] RPC falhou; ingestão segue e a mensagem interna não vira conversa", {
      organizationId: inputLocal.organizationId,
      channelSessionId: inputLocal.channelSessionId,
      causa: error.message,
    });
    await registrarMensagemIgnorada(admin, inputLocal.organizationId, {
      direction: inputLocal.direction,
      sessionId: inputLocal.channelSessionId,
    });
    return { consumed: true, result: null };
  }

  const resultLocal = typeof data === "string" ? data : null;
  if (resultLocal === "accepted") {

    await audit({
      action: "ai.case_replied",
      actorUserId: null,
      organizationId: inputLocal.organizationId,
      resourceType: "agent_case",
      resourceId: command.caseId,
      metadata: {
        case_action: command.action,
        source: "whatsapp",
        channel_session_id: inputLocal.channelSessionId,
      },
    });
    await sendConfirmation(admin, inputLocal, config, "accepted");
    return { consumed: true, result: "accepted" };
  } else if (resultLocal === "case_unavailable") {
    await sendConfirmation(admin, inputLocal, config, "unavailable");
    return { consumed: true, result: "unavailable" };
  } else if (resultLocal !== "duplicate") {
    await registrarMensagemIgnorada(admin, inputLocal.organizationId, {
      direction: inputLocal.direction,
      sessionId: inputLocal.channelSessionId,
    });
  }
  return { consumed: true, result: resultLocal === "duplicate" ? "duplicate" : null };
}

async function sendConfirmation(
  admin: SupabaseClient,
  inputLocal2: {
    organizationId: string;
    channelSessionId: string;
    identidade: ChatIdentidade;
  },
  config: { destino: string | null },
  type: "accepted" | "unavailable" | "malformed",
): Promise<void> {
  try {
    const [{ criarTransporteDoAviso: createTransportOfNotice }, { createChannelPacing: createPacingOfChannel }] = await Promise.all([
      import("@/lib/escalacao/aviso-ao-suporte.handler"),
      import("@/lib/agent-engine/pacing/ledger-supabase"),
    ]);
    const phoneLocal = config.destino;
    if (!phoneLocal) return;
    const transport = await createTransportOfNotice(admin as never);
    const now = new Date();
    const channel = {
      id: inputLocal2.channelSessionId,
      status: "WORKING",
      archived_at: null,
      aceitaMensagemLivre: true,
    } as Parameters<Awaited<ReturnType<typeof createTransportOfNotice>>["configurado"]>[1];
    if (!(await transport.configurado(inputLocal2.organizationId, channel))) return;
    const destination = await transport.resolveDestino(
      inputLocal2.organizationId,
      channel,
      phoneLocal,
    );
    if (!destination) return;
    const pacing = await createPacingOfChannel(admin);
    const decision = await pacing.decide(inputLocal2.organizationId, inputLocal2.channelSessionId, now);
    if (!decision.liberado) return;
    const phrases = {
      accepted: "Received. The AI will continue with the customer.",
      unavailable: "Couldn't do it: this case was already answered or doesn't exist.",
      malformed: "Format: RESPONDER <id> <guidance> or PERGUNTAR <id> <question>.",
    };
    const { data: languageData } = await admin
      .from("organizations")
      .select("locale")
      .eq("id", inputLocal2.organizationId)
      .maybeSingle();
    const language = normalizarIdioma((languageData as { locale?: string | null } | null)?.locale ?? null);
    const body = traduzir(phrases[type], language);
    await transport.envia(inputLocal2.organizationId, channel, destination, body);
    await pacing.registraEnvio(inputLocal2.organizationId, inputLocal2.channelSessionId, now);
  } catch (err) {
    logger.warn("[case-reply-whatsapp] não foi possível enviar confirmação", {
      organizationId: inputLocal2.organizationId,
      channelSessionId: inputLocal2.channelSessionId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
}
