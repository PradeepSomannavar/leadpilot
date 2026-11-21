/** Ingestão de mensagem RECEBIDA pelo canal oficial — a metade que faltava. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import {
  pausarIaPorAtendimentoManual,
  type FalhaDaPausa,
  type MotivoDaPausaNaoGravada,
} from "@/lib/escalacao/atendimento-manual";
import { estamparAtribuicaoDoContato, metadataDoAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { ancoraCtwaDaMensagem } from "@/lib/leads/prova-meta-lead-submitted";
import {
  ehNumeroInternoDeAviso,
  registrarMensagemIgnorada,
} from "@/lib/escalacao/numero-interno-de-aviso";
import { consumirRespostaDoSuporteNoWhatsApp } from "@/lib/escalacao/resposta-whatsapp-ao-caso";
import { logger } from "@/lib/logger";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { extrairAtribuicaoMeta } from "../atribuicao-de-anuncio-oficial";
import { aplicarEfeitosPosEntrada } from "../pos-entrada";
import { encontrarContatoPorTelefone, encontrarContatoPorTelefoneComAnonimizacao } from "../contato-por-telefone";
import { marcarConversaComMensagem } from "../marcar-conversa";
import { gravarReacaoDeMensagem } from "../reacao";
import { canonicalPhoneBR, phoneLookupVariants } from "../phone-variants";
import type { ChannelTenantScope } from "../types";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import type {
  AppContactSyncEvent,
  InboundMessageEvent,
  OutboundEchoEvent,
  ReactionEvent,
} from "./webhook";
import { MOTIVO_CONTATO_ANONIMIZADO, MOTIVO_TITULAR_APAGADO, type ApagadosNoLote } from "./titular-apagado";

type Admin = SupabaseClient;

export type IngestOutcome =
  | {
      status: "ingested";
      messageId: string;
      conversationId: string;
      /**
       * A mensagem ENTROU, mas a pausa da IA não foi garantida (#534): o motivo
       * é nomeado e a falha foi para o audit.
       */
      pausaDaIANaoGravada?: MotivoDaPausaNaoGravada;
    }
  | { status: "duplicate" }
  | { status: "no_session" }
  /**
   * Recusa DELIBERADA, e por isso um status próprio.
   *
   * `duplicate` diria "já ingerimos esta" e `failed` diria "tentamos e não deu"
   * — as duas são mentiras sobre o que aconteceu, e as duas mandam quem lê o log
   * procurar no lugar errado. Hoje o único motivo é `numero_interno_de_aviso`:
   * a mensagem veio do número que a própria equipe usa para receber os avisos de
   * atendimento, e por desenho nada que venha dele vira contato, conversa ou
   * despacho do agente. O `reason` existe para o próximo motivo não precisar de
   * um status novo.
   *
   * O chamador (a rota do webhook) só ramifica em `failed`/`no_session`, então
   * este valor entra sem mexer em decisão nenhuma lá.
   */
  | { status: "ignored"; reason: string }
  /**
   * Contato do ENDEREÇO do app gravado no CRM (coexistência, `smb_app_state_sync`).
   *
   * Status próprio porque não há mensagem nem conversa para reportar: o que
   * aconteceu foi uma escrita em `contacts`, e dizer `ingested` aqui seria dizer
   * que entrou coisa na caixa de entrada. `contactId` é o da linha gravada.
   */
  | { status: "synced"; contactId: string }
  | { status: "failed"; reason: string };

/** Sessão dona do número que RECEBEU, **dentro da organização do token**. */
async function sessionByPhoneNumberId(
  admin: Admin,
  organizationId: string,
  phoneNumberId: string,
) {
  const base = () =>
    admin
      .from("channel_sessions")
      .select("id, organization_id")
      .eq("organization_id", organizationId)
      .eq("meta_phone_number_id", phoneNumberId);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) {
    throw new Error(
      `sessao_do_numero: ${error.code ?? "sem_codigo"} ${error.message ?? ""}`.trim(),
    );
  }
  return data;
}

/**
 * Contato já existente sob QUALQUER variante do número. Só depois de não achar é que
 * deixamos o upsert criar — assim o cadastro nasce uma vez só.
 */
/** Delega para `encontrarContatoPorTelefone`, que decide QUAL grafia vence. */
async function findContactByVariants(
  admin: Admin,
  orgId: string,
  waId: string,
): Promise<{ id: string; phone_number: string } | null> {
  return encontrarContatoPorTelefone(admin as never, orgId, waId);
}

/**
 * O corpo que a MESMA mensagem grava — é o que o INSERT destas duas funções
 * escreve em `messages.body`.
 */
function corpoDaPrevia(e: InboundMessageEvent | OutboundEchoEvent): string | null {
  return e.type === "contact" ? (e.sharedContact?.name ?? e.text) : e.text;
}

/**
 * Prévia curta para a lista de conversas, pela MESMA régua dos outros canais —
 * `previaDaMensagem` (`lib/messaging/previa-da-mensagem.ts`):
 */
function previewOf(e: InboundMessageEvent): string {
  return previaDaMensagem(corpoDaPrevia(e), e.type);
}

export async function ingestMetaInbound(
  admin: Admin,
  e: InboundMessageEvent,
  dono: ChannelTenantScope & {
    /**
     * A sessão JÁ resolvida pelo token do webhook, por quem chama. É o caminho
     * do canal parceiro que espelha a Cloud API (Datafy):
     */
    channelSessionId?: string;
  },
): Promise<IngestOutcome> {
  let sessao: { id: string; organization_id: string } | null;
  if (dono.channelSessionId) {
    sessao = { id: dono.channelSessionId, organization_id: dono.organizationId };
  } else {
    try {
      sessao = await sessionByPhoneNumberId(admin, dono.organizationId, e.phoneNumberId);
    } catch (err) {
      // Falhar FECHADO na ação (nada é gravado) e ABERTO na informação: o motivo
      // sobe como `failed` e o chamador o escreve no log e no corpo.
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  // Sem sessão: a mensagem é de um número que não administramos. Devolver 200 (o
  // chamador faz isso) evita a Meta re-entregar em loop algo que nunca vamos aceitar.
  if (!sessao) return { status: "no_session" };

  const orgId = sessao.organization_id;

  // Antes do upsert do contato, que é o que importa: é o nascimento da conversa
  // que dispara o pedido de rodízio pelo banco.
  if (
    await consumirRespostaDoSuporteNoWhatsApp(admin, {
      organizationId: orgId,
      channelSessionId: sessao.id,
      identidade: {
        kind: "phone",
        phone: `+${e.from.replace(/\D/g, "")}`,
        lid: null,
      },
      direction: "inbound",
      texto: e.text,
      externalId: e.externalId,
    })
  ) {
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const existente = await findContactByVariants(admin, orgId, e.from);
  // Celular BR grava COM o nono. A busca acima já reencontra a grafia sem o 9;
  // a RPC promove o cadastro antigo quando ainda está nos 12 dígitos.
  const phone = existente?.phone_number
    ? canonicalPhoneBR(existente.phone_number)
    : canonicalPhoneBR(`+${e.from.replace(/\D/g, "")}`);

  const { data: contactId, error: erroContato } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: phone,
      p_lid: null,
      p_chat_id: e.from,
      p_notify: e.profileName,
    } as never,
  );
  if (erroContato || !contactId) {
    return { status: "failed", reason: `contato: ${erroContato?.message ?? "no id"}` };
  }

  // Clique em anúncio: o `referral` vem na própria mensagem e só nela. Estampar
  // AQUI, antes de `aplicarEfeitosPosEntrada`, porque é lá que o lead nasce.
  const atribuicao = extrairAtribuicaoMeta(e.referral);
  if (atribuicao) await estamparAtribuicaoDoContato(admin, orgId, contactId as string, atribuicao);

  const { data: conversationId, error: erroConversa } = await admin.rpc(
    "fn_upsert_wa_conversation" as never,
    { p_org: orgId, p_contact: contactId as string, p_session: sessao.id } as never,
  );
  if (erroConversa || !conversationId) {
    return { status: "failed", reason: `conversa: ${erroConversa?.message ?? "no id"}` };
  }

  const nomeDoArquivo = nomeDeArquivoLimpo(e.media?.filename);
  const { data: inserida, error: erroInsert } = await admin
    .from("messages")
    .insert({
      organization_id: orgId,
      conversation_id: conversationId as string,
      // NOT NULL na tabela. Esquecê-lo fez o insert falhar e — porque a rota
      // descartava o resultado — a falha virou "recebido: 1" com nada gravado.
      channel_session_id: sessao.id,
      contact_id: contactId as string,
      direction: "inbound",
      status: "delivered",
      // A Meta manda `contacts` (plural); o CHECK do banco espera `contact`.
      type: e.type === "text" ? "text" : e.type,
      body: e.type === "contact" ? (e.sharedContact?.name ?? e.text) : e.text,
      external_id: e.externalId,
      // O webhook oficial entrega o media_id, não um arquivo que o browser
      // consiga abrir.
      media_url: e.media ? `meta-media:${e.media.id}` : null,
      media_mime: e.media?.mime ?? null,
      sent_at: e.sentAt.toISOString(),
      metadata: {
        ...ancoraCtwaDaMensagem(atribuicao),
        ...(e.media ? { meta_media_id: e.media.id, voice: e.media.voice } : {}),
        // Nome original do anexo (#2613) — o cartão do Inbox lê esta chave.
        ...(nomeDoArquivo ? { media_filename: nomeDoArquivo } : {}),
        ...(e.sharedContact ? { shared_contact: e.sharedContact } : {}),
        // O anúncio DESTA mensagem, não só o primeiro do contato: é o que mostra
        // na conversa que a pessoa voltou por outro anúncio. Ver `metadataDoAnuncio`.
        ...metadataDoAnuncio(atribuicao),
      },
    })
    .select("id")
    .maybeSingle();

  // 23505 = a mesma `external_id` já entrou. Não é erro: é a Meta re-entregando.
  if (erroInsert) {
    if (erroInsert.code === "23505") return { status: "duplicate" };
    return { status: "failed", reason: `mensagem: ${erroInsert.message}` };
  }

  // Carimba a conversa — é ISTO que move `last_message_at`, `last_inbound_at` e
  // abre a janela de 24h.
  await marcarConversaComMensagem(admin, {
    organizationId: orgId,
    conversationId: conversationId as string,
    direction: "inbound",
    preview: previewOf(e),
    at: e.sentAt.toISOString(),
    canal: "meta",
  });

  const messageId = (inserida as { id: string } | null)?.id ?? "";
  if (e.media && messageId) {
    const { error: erroPersistencia } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: messageId,
      p_payload: { message_id: messageId, conversation_id: conversationId as string },
      p_metadata: { source: "meta_webhook" },
      p_organization_id: orgId,
    } as never);
    if (erroPersistencia) {
      console.error(
        "[meta.ingest] emit media.persist_requested failed",
        erroPersistencia.message,
      );
    }
  }
  await aplicarEfeitosPosEntrada(admin, {
    organizationId: orgId,
    contactId: contactId as string,
    conversationId: conversationId as string,
    messageId: messageId || null,
    channelSessionId: sessao.id,
    texto: e.text ?? null,
    nomeDoContato: e.profileName ?? null,
    origem: "meta_webhook",
  });

  return {
    status: "ingested",
    messageId,
    conversationId: conversationId as string,
  };
}

/** Prévia do eco: a MESMA régua da recebida (`previaDaMensagem`), com a legenda no lugar do texto. */
function previewOfEcho(e: OutboundEchoEvent): string {
  return previaDaMensagem(corpoDaPrevia(e), e.type);
}

/** Mensagem que a EMPRESA mandou pelo app WhatsApp Business (coexistência). */
export async function ingestMetaEcho(
  admin: Admin,
  e: OutboundEchoEvent,
  dono: ChannelTenantScope & {
    /** Ver `ingestMetaInbound`: sessão já resolvida pelo token (canal parceiro). */
    channelSessionId?: string;
  },
): Promise<IngestOutcome> {
  let sessao: { id: string; organization_id: string } | null;
  if (dono.channelSessionId) {
    sessao = { id: dono.channelSessionId, organization_id: dono.organizationId };
  } else {
    try {
      sessao = await sessionByPhoneNumberId(admin, dono.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  if (!sessao) return { status: "no_session" };

  const orgId = sessao.organization_id;
  const telefone = `+${e.to.replace(/\D/g, "")}`;

  // O número interno de avisos não vira conversa — mesma guarda da recebida.
  if (await ehNumeroInternoDeAviso(admin, orgId, { kind: "phone", phone: telefone, lid: null })) {
    await registrarMensagemIgnorada(admin, orgId, { direction: "outbound", sessionId: sessao.id });
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const existente = await findContactByVariants(admin, orgId, e.to);
  const phone = existente?.phone_number
    ? canonicalPhoneBR(existente.phone_number)
    : canonicalPhoneBR(telefone);

  const { data: contactId, error: erroContato } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: phone,
      p_lid: null,
      p_chat_id: e.to,
      p_notify: null,
    } as never,
  );
  if (erroContato || !contactId) {
    return { status: "failed", reason: `contato: ${erroContato?.message ?? "no id"}` };
  }

  const { data: conversationId, error: erroConversa } = await admin.rpc(
    "fn_upsert_wa_conversation" as never,
    { p_org: orgId, p_contact: contactId as string, p_session: sessao.id } as never,
  );
  if (erroConversa || !conversationId) {
    return { status: "failed", reason: `conversa: ${erroConversa?.message ?? "no id"}` };
  }

  const nomeDoArquivo = nomeDeArquivoLimpo(e.media?.filename);
  const { data: inserida, error: erroInsert } = await admin
    .from("messages")
    .insert({
      organization_id: orgId,
      conversation_id: conversationId as string,
      channel_session_id: sessao.id,
      contact_id: contactId as string,
      direction: "outbound",
      status: "sent",
      sent_via: "external_device",
      type: e.type === "text" ? "text" : e.type,
      body: e.type === "contact" ? (e.sharedContact?.name ?? e.text) : e.text,
      external_id: e.externalId,
      media_url: e.media ? `meta-media:${e.media.id}` : null,
      media_mime: e.media?.mime ?? null,
      sent_at: e.sentAt.toISOString(),
      metadata: {
        from_business_app: true,
        ...(e.media ? { meta_media_id: e.media.id, voice: e.media.voice } : {}),
        // Mesma regra da recebida (#2613): nome só quando há nome.
        ...(nomeDoArquivo ? { media_filename: nomeDoArquivo } : {}),
        ...(e.sharedContact ? { shared_contact: e.sharedContact } : {}),
      },
    })
    .select("id")
    .maybeSingle();

  if (erroInsert) {
    if (erroInsert.code === "23505") return { status: "duplicate" };
    return { status: "failed", reason: `mensagem: ${erroInsert.message}` };
  }

  await marcarConversaComMensagem(admin, {
    organizationId: orgId,
    conversationId: conversationId as string,
    direction: "outbound",
    preview: previewOfEcho(e),
    at: e.sentAt.toISOString(),
    canal: "meta",
  });

  const messageId = (inserida as { id: string } | null)?.id ?? "";
  if (e.media && messageId) {
    const { error: erroPersistencia } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: messageId,
      p_payload: { message_id: messageId, conversation_id: conversationId as string },
      p_metadata: { source: "meta_webhook_echo" },
      p_organization_id: orgId,
    } as never);
    if (erroPersistencia) {
      logger.warn("[meta.ingest] eco: emit media.persist_requested falhou", {
        organization_id: orgId,
        erro: erroPersistencia.message,
      });
    }
  }

  let pausaDaIANaoGravada: MotivoDaPausaNaoGravada | undefined;
  // #534: sem `avisar`, a falha da pausa viraria um `false` que ninguém lê.
  await pausarIaPorAtendimentoManual(admin, {
    organizationId: orgId,
    conversationId: conversationId as string,
    canal: "meta",
    avisar: (falha) => {
      pausaDaIANaoGravada = falha.motivo;
      return avisarPausaNaoGravada(falha);
    },
  });

  await audit({
    action: "message.sent",
    organizationId: orgId,
    resourceType: "message",
    // Mesma forma do `message.sent` do canal por QR: o id vai no metadata.
    metadata: {
      message_id: messageId || null,
      conversation_id: conversationId as string,
      type: e.type,
      external_id: e.externalId,
      from_business_app: true,
    },
  });

  return {
    status: "ingested",
    messageId,
    conversationId: conversationId as string,
    ...(pausaDaIANaoGravada ? { pausaDaIANaoGravada } : {}),
  };
}

/** Aviso durável de que a pausa da IA não foi garantida (#534). */
function avisarPausaNaoGravada(falha: FalhaDaPausa): Promise<void> {
  return audit({
    action: "ai.pausa_nao_gravada",
    organizationId: falha.organizationId,
    resourceType: "conversation",
    resourceId: falha.conversationId,
    metadata: {
      canal: falha.canal ?? "meta",
      motivo: falha.motivo,
      detalhe: falha.detalhe ?? null,
    },
  });
}

/**
 * Contato que a empresa criou ou renomeou no ENDEREÇO do app WhatsApp Business
 * (coexistência), entregue pela Meta no campo `smb_app_state_sync`.
 */
export async function ingestMetaAppContactSync(
  admin: Admin,
  e: AppContactSyncEvent,
  dono: ChannelTenantScope & {
    /** Ver `ingestMetaInbound`: sessão já resolvida pelo token (canal parceiro). */
    channelSessionId?: string;
  },
  /**
   * Quais telefones DESTE lote já foram respondidos como apagados a pedido, com
   * UMA consulta pelo lote (`perguntarTitularesApagadosNoLote`, migration 9321). …
   */
  apagadosNoLote?: ApagadosNoLote,
): Promise<IngestOutcome> {
  // Sem nome não há o que gravar — `remove` vem sem nome de propósito.
  const nome = e.name?.trim() ?? "";
  if (!nome) return { status: "ignored", reason: "sem_nome" };

  let sessao: { id: string; organization_id: string } | null;
  if (dono.channelSessionId) {
    sessao = { id: dono.channelSessionId, organization_id: dono.organizationId };
  } else {
    try {
      sessao = await sessionByPhoneNumberId(admin, dono.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  // Sessão não é dona do número: o endereço é de OUTRO número, e nada do que ele
  // tem pode cair nesta organização.
  if (!sessao) return { status: "no_session" };

  const orgId = sessao.organization_id;
  const telefone = `+${e.phone.replace(/\D/g, "")}`;

  // Mesma guarda da recebida e do eco: do número interno de avisos não nasce
  // contato (a própria `ehNumeroInternoDeAviso` documenta esse desenho).
  if (await ehNumeroInternoDeAviso(admin, orgId, { kind: "phone", phone: telefone, lid: null })) {
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  // Titular apagado a pedido (LGPD) não volta pela agenda do app.
  const telefoneCanonico = canonicalPhoneBR(telefone);
  if (apagadosNoLote) {
    if (apagadosNoLote.has(telefoneCanonico)) {
      return { status: "ignored", reason: MOTIVO_TITULAR_APAGADO };
    }
  } else {
    const { data: apagado, error: erroApagado } = await admin.rpc(
      "fn_titular_apagado_a_pedido" as never,
      { p_org: orgId, p_telefone: telefoneCanonico, p_lid: null } as never,
    );
    if (erroApagado || typeof apagado !== "boolean") {
      return {
        status: "failed",
        reason: `titular_apagado: ${erroApagado?.message ?? "response without a boolean"}`,
      };
    }
    if (apagado) return { status: "ignored", reason: MOTIVO_TITULAR_APAGADO };
  }

  // A ficha que JÁ está anonimizada também não recebe nada de volta — inclusive
  // quando a marca da 0750 não existe, porque a anonimização é anterior a ela e …
  const existente = await encontrarContatoPorTelefoneComAnonimizacao(admin, orgId, e.phone);
  if (existente?.is_anonymized) return { status: "ignored", reason: MOTIVO_CONTATO_ANONIMIZADO };
  const phone = existente?.phone_number
    ? canonicalPhoneBR(existente.phone_number)
    : canonicalPhoneBR(telefone);

  const { data: contactId, error: erroContato } = await admin.rpc(
    "fn_upsert_wa_contact" as never,
    {
      p_org: orgId,
      p_kind: "phone",
      p_phone: phone,
      p_lid: null,
      // Mesma grafia do `from`/`to` das mensagens: a identidade wa, não o `+`.
      p_chat_id: e.phone,
      // NUNCA o nome da agenda: `p_notify` vira `display_name`, que o `{{nome}}` das campanhas lê.
      p_notify: null,
    } as never,
  );
  if (erroContato || !contactId) {
    return { status: "failed", reason: `contato: ${erroContato?.message ?? "no id"}` };
  }

  const { error: erroNome } = await admin
    .from("contacts")
    .update({ address_book_name: nome.slice(0, 200) })
    .eq("id", contactId as string)
    .eq("organization_id", orgId)
    .eq("is_anonymized", false);
  if (erroNome) {
    return { status: "failed", reason: `nome_da_agenda: ${erroNome.message}` };
  }

  return { status: "synced", contactId: contactId as string };
}

/** A REAÇÃO recebida pelo canal oficial (#2797, fatias 1 e 2). */
export async function ingestMetaReaction(
  admin: Admin,
  e: ReactionEvent,
  dono: ChannelTenantScope & {
    /** Ver `ingestMetaInbound`: sessão já resolvida pelo token (canal parceiro). */
    channelSessionId?: string;
  },
): Promise<IngestOutcome> {
  let sessao: { id: string; organization_id: string } | null;
  if (dono.channelSessionId) {
    sessao = { id: dono.channelSessionId, organization_id: dono.organizationId };
  } else {
    try {
      sessao = await sessionByPhoneNumberId(admin, dono.organizationId, e.phoneNumberId);
    } catch (err) {
      return { status: "failed", reason: err instanceof Error ? err.message : "sessao_do_numero" };
    }
  }
  // Número que não administramos: 200 e nada gravado, como nas outras duas.
  if (!sessao) return { status: "no_session" };
  const orgId = sessao.organization_id;

  // Mesma guarda da recebida e do eco: do número interno de avisos não nasce
  // linha nenhuma, nem a de um gesto.
  if (
    await ehNumeroInternoDeAviso(admin, orgId, {
      kind: "phone",
      phone: `+${e.from.replace(/\D/g, "")}`,
      lid: null,
    })
  ) {
    await registrarMensagemIgnorada(admin, orgId, { direction: "inbound", sessionId: sessao.id });
    return { status: "ignored", reason: "numero_interno_de_aviso" };
  }

  const desfecho = await gravarReacaoDeMensagem(admin, {
    organizationId: orgId,
    channelSessionId: sessao.id,
    externalId: e.externalId,
    alvoExternalId: e.targetExternalId,
    // O `wamid` é canônico dos dois lados (o envio e o recebimento gravam o
    // MESMO id inteiro), então não há segunda forma a tentar nem sufixo.
    candidatosDoAlvo: [e.targetExternalId],
    sufixoDoAlvo: null,
    emoji: e.emoji,
    // A grafia do autor neste canal é o `wa_id`. Ela só precisa ser estável
    // DENTRO do canal:
    author: e.from,
    // A Cloud API não entrega reação NOSSA: o gesto que chega é do contato.
    direction: "inbound",
    sentAt: e.sentAt.toISOString(),
    // Sem `sent_via`: o canal oficial não tem esse carimbo (idem a recebida).
    sentVia: null,
    canal: "meta",
  });

  if (desfecho.status === "falha") return { status: "failed", reason: desfecho.motivo };
  // O descarte com log já saiu de `gravarReacaoDeMensagem`; aqui fica o
  // desfecho contável que a rota escreve no corpo da resposta.
  if (desfecho.status === "sem_alvo") return { status: "ignored", reason: "reacao_sem_alvo" };
  if (desfecho.status === "duplicada") return { status: "duplicate" };
  // `gravada` e `removida` são a mesma entrega vista pelos dois lados.
  return {
    status: "ingested",
    messageId: desfecho.status === "gravada" ? (desfecho.messageId ?? "") : "",
    conversationId: desfecho.conversationId,
  };
}
