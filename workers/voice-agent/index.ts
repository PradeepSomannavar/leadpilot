/** workers/voice-agent/index.ts */

import net from "node:net";
import { randomUUID } from "node:crypto";
import {
  connectAriEvents,
  hangupChannel,
  setChannelVariable,
  continueDialplan,
  type AriEvent,
} from "@/lib/voip/ariClient";
import { AudioSocketCallBridge } from "./audioSocketBridge";
import { montarAgendaDaVoz } from "./agenda-da-voz";
import { idsDaLinhaDoCanal, uuidDoAudioSocketDeEntrada } from "./canal-de-entrada";
import { createAdminClient } from "@/lib/supabase/admin";
import { getActiveVoiceAgent } from "@/lib/ai/agents";
import { resolveOrCreateCallerContact, type ContatoDaChamada } from "@/lib/voip/resolve-caller";
import {
  deveRecusarChamada,
  deveRecusarChamadaPessoal,
  END_REASON_CONTACT_BLOCKED,
  END_REASON_CONTACT_PERSONAL,
} from "./recusa-bloqueado";
import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";
import { buscarConhecimento, resolverAcervoDoAgente } from "@/lib/ai/knowledge/busca";
import { ehOperante } from "@/lib/organizacao/operante";
import { registrarChamadaDeIa } from "@/lib/ai/usage/registrar-chamada";
import { logger } from "@/lib/logger";
import { publicarLigacaoPerdida } from "@/lib/voip/evento-de-ligacao-perdida";
import { linhaDaLigacao } from "./uso-da-sessao";

const supabaseAdmin = createAdminClient();

const AUDIOSOCKET_PORT = parseInt(process.env.AUDIOSOCKET_PORT ?? "9092", 10);







export async function handleStasisStart(event: AriEvent) {
  const channel = event.channel;
  if (!channel) return;


  const dialedNumber = channel.dialplan?.exten ?? "unknown";
  const routing = await resolveInboundNumber(dialedNumber);
  if (!routing) {
    console.error(`[voice-agent] número ${dialedNumber} não mapeado em phone_numbers`);
    await hangupChannel(channel.id, "normal");
    return;
  }

  const callerNumber = channel.caller?.number ?? "unknown";



  let contatoDeQuemLiga: ContatoDaChamada | null = null;
  try {
    contatoDeQuemLiga = await resolveOrCreateCallerContact(
      supabaseAdmin,
      routing.organization_id,
      callerNumber,
    );
  } catch (err) {
    console.error(`[voice-agent] falha ao resolver contato de ${callerNumber}:`, err);
  }
  const callerContactId = contatoDeQuemLiga?.id ?? null;



  if (deveRecusarChamada(contatoDeQuemLiga?.is_blocked)) {
    const now = new Date().toISOString();
    const { error: refuseError } = await supabaseAdmin.from("voice_calls").insert({
      organization_id: routing.organization_id,
      provider: "sip",
      direction: "inbound",
      status: "ended",
      end_reason: END_REASON_CONTACT_BLOCKED,
      peer_phone: callerNumber,
      contact_id: callerContactId,
      asterisk_channel_id: randomUUID(),
      started_at: now,
      answered_at: null,
      ended_at: now,
    });
    if (refuseError) {
      console.error(`[voice-agent] falha ao gravar recusa de bloqueado:`, refuseError.message);
    } else {
      console.info(`[voice-agent] chamada recusada de bloqueado`);
    }
    await hangupChannel(channel.id, "normal");
    return;
  }



  if (deveRecusarChamadaPessoal(contatoDeQuemLiga?.is_personal)) {
    const now = new Date().toISOString();
    const { error: refuseError } = await supabaseAdmin.from("voice_calls").insert({
      organization_id: routing.organization_id,
      provider: "sip",
      direction: "inbound",
      status: "ended",
      end_reason: END_REASON_CONTACT_PERSONAL,
      peer_phone: callerNumber,
      contact_id: callerContactId,
      asterisk_channel_id: randomUUID(),
      started_at: now,
      answered_at: null,
      ended_at: now,
    });
    if (refuseError) {
      console.error(`[voice-agent] falha ao gravar recusa de pessoal:`, refuseError.message);
    } else {
      console.info(`[voice-agent] chamada recusada de pessoal`);
    }
    await hangupChannel(channel.id, "normal");
    return;
  }



  const audioSocketUuid = uuidDoAudioSocketDeEntrada(channel.id);

  const { data: callRow, error } = await supabaseAdmin
    .from("voice_calls")
    .insert({
      organization_id: routing.organization_id,
      provider: "sip",
      direction: "inbound",
      status: "ringing",
      peer_phone: callerNumber,
      contact_id: callerContactId,
      asterisk_channel_id: audioSocketUuid,
      started_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error || !callRow) {
    console.error(`[voice-agent] falha ao criar voice_calls pra chamada de entrada:`, error?.message);
    await hangupChannel(channel.id, "normal");
    return;
  }


  if (callerContactId) {
    try {
      const leadBirth = await garantirLeadDaConversa(supabaseAdmin, {
        organizationId: routing.organization_id,
        contactId: callerContactId,
        conversationId: callRow.id,
        nomeDoContato: channel.caller?.name ?? null,
        origem: { rotulo: "telefone", source: "voip", motivo: "first call received" },
      });
      if (!leadBirth.criado) {
        console.info(`[voice-agent] lead não criado para ${callerNumber}: ${leadBirth.motivo}`);
      }
    } catch (err) {
      console.error(`[voice-agent] falha ao garantir lead da chamada de ${callerNumber}:`, err);
    }
  }



  await setChannelVariable(channel.id, "AUDIOSOCKET_UUID", audioSocketUuid);
  await continueDialplan(channel.id, "from-trunk-audiosocket", "s", 1);
}

type RoutingInbound = {
  organization_id: string;
  routing_mode: "ai" | "human" | "ai_then_human";
  default_ai_agent_id: string | null;
  fallback_user_id: string | null;
};

async function resolveInboundNumber(dialedNumber: string): Promise<RoutingInbound | null> {


  if (dialedNumber === "s") {
    const { data, error } = await supabaseAdmin
      .from("phone_numbers")
      .select("organization_id, routing_mode, default_ai_agent_id, fallback_user_id")
      .eq("is_active", true)
      .limit(2);
    if (error || !data || data.length !== 1) {
      console.error(
        `[voice-agent] extensão "s" (trunk de DID único) só resolve com exatamente 1 número ativo — achei ${data?.length ?? 0}`,
      );
      return null;
    }
    return data[0] as RoutingInbound;
  }

  const { data, error } = await supabaseAdmin
    .rpc("fn_resolve_inbound_number", { p_number: dialedNumber })
    .single();
  if (error || !data) return null;
  return data as RoutingInbound;
}



interface ActiveAudioSocketCall {
  bridge: AudioSocketCallBridge;
  callRowId: string;
  organizationId: string;
  agentId: string;
  contactId: string | null;
  answeredAt: string;
  transcript: { speaker: string; text: string; ts: string }[];
}
const activeAudioSocketCalls = new Map<string, ActiveAudioSocketCall>();

function bytesToUuid(buf: Buffer): string {
  const hex = buf.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function appendAudioSocketTranscriptTurn(uuid: string, turn: { speaker: string; text: string }) {
  const call = activeAudioSocketCalls.get(uuid);
  if (!call) return;
  call.transcript.push({ ...turn, ts: new Date().toISOString() });
}

async function finalizeAudioSocketCall(uuid: string) {
  const call = activeAudioSocketCalls.get(uuid);
  if (!call) return;
  activeAudioSocketCalls.delete(uuid);

  const endedAt = new Date();


  const durationMs = endedAt.getTime() - new Date(call.answeredAt).getTime();

  await supabaseAdmin
    .from("voice_calls")
    .update({
      status: "ended",
      end_reason: "user_ended",
      ended_at: endedAt.toISOString(),
      duration_ms: durationMs,
      transcript: call.transcript,
    })
    .eq("id", call.callRowId);



  const session = call.bridge.usoDaSessao();
  await registrarChamadaDeIa(
    supabaseAdmin,
    linhaDaLigacao({
      organizationId: call.organizationId,
      agentId: call.agentId,
      contactId: call.contactId,
      modelo: session.modelo,
      uso: session.uso,
      duracaoMs: durationMs,
      erro: session.erro,
    }),
  );
  logger.info("[voice-agent] uso da ligação registrado", {
    organization_id: call.organizationId,
    call_id: call.callRowId,
    model: session.modelo,
    respostas: session.uso.respostas,
    entrada_audio: session.uso.entradaAudio,
    entrada_texto: session.uso.entradaTexto,
    entrada_cache: session.uso.entradaCache,
    saida_audio: session.uso.saidaAudio,
    saida_texto: session.uso.saidaTexto,
    duracao_ms: durationMs,
  });
}

export async function handleAudioSocketConnection(socket: net.Socket, uuid: string, leftover: Buffer) {
  const { data: callRow, error } = await supabaseAdmin
    .from("voice_calls")
    .select("*")
    .eq("asterisk_channel_id", uuid)
    .single();

  if (error || !callRow) {
    console.error(`[audiosocket] uuid ${uuid} não corresponde a nenhuma voice_calls — encerrando`);
    socket.end();
    return;
  }



  if (callRow.status === "ended") {
    console.info(`[audiosocket] chamada ${callRow.id} já encerrada (${callRow.end_reason ?? "sem motivo"}) — desligando`);
    socket.end();
    return;
  }



  const { data: org, error: orgErr } = await supabaseAdmin
    .from("organizations")
    .select("status")
    .eq("id", callRow.organization_id)
    .maybeSingle();
  if (orgErr || !ehOperante(org?.status)) {
    console.warn(`[audiosocket] voz_org_suspensa org ${callRow.organization_id} — encerrando`);
    socket.end();
    return;
  }

  const agent = await getActiveVoiceAgent(callRow.organization_id);
  if (!agent) {
    console.error(`[audiosocket] nenhum agente de voz ativo pra org ${callRow.organization_id}`);
    socket.end();
    return;
  }



  const knowledgeSourceIdsPromise = resolverAcervoDoAgente(
    supabaseAdmin,
    callRow.organization_id,
    agent.id,
  ).catch((err) => {
    console.error(`[audiosocket] falha ao resolver acervo do agente de voz:`, err);
    return [] as string[];
  });



  const answeredAt = new Date().toISOString();
  const { data: served, error: claimErr } = await supabaseAdmin
    .from("voice_calls")
    .update({ status: "connected", answered_at: answeredAt, handled_by: "ai" })
    .eq("id", callRow.id)
    .in("status", ["starting", "ringing"])
    .select("id");
  if (!served || served.length === 0) {
    if (claimErr) console.error(`[audiosocket] falha ao marcar chamada ${callRow.id} como atendida:`, claimErr.message);
    else console.info(`[audiosocket] chamada ${callRow.id} deixou de tocar antes do atendimento — desligando`);
    socket.end();
    return;
  }



  const contactIdOfCall = (callRow.contact_id as string | null | undefined) ?? null;

  const bridge = new AudioSocketCallBridge(socket, {
    callId: callRow.id,
    organizationId: callRow.organization_id,
    agentInstructions: agent.systemPrompt,
    voice: agent.voice,
    voiceSpeed: agent.voiceSpeed,
    voiceModel: agent.voiceModel,
    apiKey: agent.apiKey,
    onTranscriptTurn: (turn) => appendAudioSocketTranscriptTurn(uuid, turn),
    onCallEnded: () => finalizeAudioSocketCall(uuid),

    falaPrimeiro: callRow.direction === "inbound",
    knowledgeSourceIdsPromise,
    searchKnowledge: async (question: string) => {
      const knowledgeSourceIds = await knowledgeSourceIdsPromise;
      if (knowledgeSourceIds.length === 0) return { trechos: [] };
      const result = await buscarConhecimento(supabaseAdmin, {
        organizationId: callRow.organization_id,
        knowledgeSourceIds,
        pergunta: question,
        topK: agent.ragTopK,
        limiar: agent.ragSimilarityThreshold,
      });
      return { trechos: result.trechos };
    },


    ...(agent.agendaNaLigacao && contactIdOfCall
      ? {
          agenda: montarAgendaDaVoz({
            supabase: supabaseAdmin,
            organizationId: callRow.organization_id,
            callId: callRow.id,
            agentId: agent.id,
            contactId: contactIdOfCall,
          }),
        }
      : {}),
  });

  activeAudioSocketCalls.set(uuid, {
    bridge,
    callRowId: callRow.id,
    organizationId: callRow.organization_id,
    agentId: agent.id,
    contactId: contactIdOfCall,
    answeredAt,
    transcript: [],
  });



  if (leftover.length > 0) socket.emit("data", leftover);
}

function startAudioSocketServer() {
  const server = net.createServer((socket) => {
    let recvBuffer = Buffer.alloc(0);

    const onFirstData = (chunk: Buffer) => {
      recvBuffer = Buffer.concat([recvBuffer, chunk]);
      if (recvBuffer.length < 3) return;

      const type = recvBuffer[0] ?? 0;
      const len = recvBuffer.readUInt16BE(1);
      if (recvBuffer.length < 3 + len) return;

      socket.off("data", onFirstData);

      if (type !== 0x01) {
        console.error(`[audiosocket] primeiro frame não é UUID (tipo 0x${type.toString(16)}) — fechando`);
        socket.end();
        return;
      }

      const uuid = bytesToUuid(recvBuffer.subarray(3, 3 + len));
      const leftover = recvBuffer.subarray(3 + len);
      void handleAudioSocketConnection(socket, uuid, leftover);
    };

    socket.on("data", onFirstData);
    socket.on("error", (err) => console.error("[audiosocket] erro antes do UUID:", err.message));
  });

  server.listen(AUDIOSOCKET_PORT, () => {
    console.info(`[audiosocket] servidor TCP escutando na porta ${AUDIOSOCKET_PORT}`);
  });
}



function assertEnv() {
  const required = ["ARI_URL", "ARI_WS_URL", "ARI_USERNAME", "ARI_PASSWORD", "OPENAI_API_KEY"];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(`[voice-agent] env faltando: ${missing.join(", ")}`);
  }
}





export async function handleChannelDestroyed(event: AriEvent) {
  const channelId = event.channel?.id;
  if (!channelId) return;



  const { data, error } = await supabaseAdmin
    .from("voice_calls")
    .update({ status: "ended", end_reason: "timeout", ended_at: new Date().toISOString() })
    .in("asterisk_channel_id", idsDaLinhaDoCanal(channelId))
    .eq("status", "ringing")
    .select("id, organization_id, direction, contact_id, peer_phone")
    .maybeSingle();

  if (error) {
    console.error(`[voice-agent] falha ao marcar timeout pro canal ${channelId}:`, error.message);
    return;
  }
  if (!data) return;

  console.info(
    `[voice-agent] chamada ${data.id} marcada sem resposta (${event.cause_txt ?? "unknown reason"})`,
  );



  if (data.direction !== "inbound") return;
  await publicarLigacaoPerdida(supabaseAdmin, {
    organizationId: data.organization_id as string,
    callId: data.id as string,
    contactId: (data.contact_id as string | null) ?? null,
    peerPhone: (data.peer_phone as string | null) ?? null,
    endReason: "timeout",
  });
}

function main() {
  assertEnv();
  console.info("[voice-agent] worker iniciado, conectando ao ARI...");
  connectAriEvents(async (event) => {
    try {
      if (event.type === "StasisStart") await handleStasisStart(event);
      if (event.type === "ChannelDestroyed") await handleChannelDestroyed(event);
    } catch (err) {
      console.error("[voice-agent] erro processando evento ARI:", err);
    }
  });
  startAudioSocketServer();
}



if (!process.env.VITEST && !process.env.VITEST_WORKER_ID && process.env.NODE_ENV !== "test") {
  main();
}
