/**
 * lib/waha/ingest.ts — pipeline de ingestão WAHA compartilhado pelos dois route
 * handlers de webhook (`/waha` global e `/waha/[token]` per-tenant).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { lancarFalhaDeIngestao } from "@/lib/waha/falha-transitoria";

import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { descartarSessaoQueNuncaPareou } from "@/lib/channels/descartar-sem-parear";
import { sincronizarSaudeDaConexao } from "@/lib/channels/health";
import { marcarConversaComMensagem } from "@/lib/channels/marcar-conversa";
import { gravarReacaoDeMensagem } from "@/lib/channels/reacao";
import { aplicarEfeitosPosEntrada } from "@/lib/channels/pos-entrada";
import { ORIGEM_DO_WHATSAPP_OPERADOR } from "@/lib/channels/origem-do-negocio";
import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";
import {
  MOTIVO_COMANDO_OFF,
  pausarIaDuravelmente,
  pausarIaPorAtendimentoManual,
  type FalhaDaPausa,
} from "@/lib/escalacao/atendimento-manual";
import { agenteAceitaComandoDeCelular, lerComandoDeControle } from "@/lib/escalacao/comando-de-canal";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";
import { getWahaClient } from "@/lib/waha/client";
import { acelerarPipelineDeEventos } from "@/lib/dev/kick-local-pipeline";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { estamparAtribuicaoDoContato, metadataDoAnuncio } from "@/lib/leads/atribuicao-de-anuncio";
import { ancoraCtwaDaMensagem } from "@/lib/leads/prova-meta-lead-submitted";
import { extrairAtribuicaoWaha } from "@/lib/waha/atribuicao-de-anuncio";
import { criarIngestDeGrupoDb, gravarMensagemDeGrupo } from "@/lib/grupos/ingest";
import type { RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { PREVIA_DA_APAGADA_PELO_CONTATO } from "@/lib/messaging/texto-retido";
import { corpoDaLocalizacao, lerLocalizacao, type Localizacao } from "@/lib/messaging/localizacao";
import { semAssinatura } from "@/lib/messaging/assinatura";
import type { createAdminClient } from "@/lib/supabase/admin";
import { ackToStatus } from "@/lib/types/messaging";
import { fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";
import { emitirFalhaDeEntrega, telefoneDoEmbed, type EmbedDoContato } from "@/lib/messaging/falha-de-entrega";
import type { WahaEnvelope, WahaPayload } from "@/lib/waha/envelope";
import { bareWaMessageId, chatIdFromWaMessageId, wahaEchoExternalIds } from "@/lib/waha/message-id";
import { logger } from "@/lib/logger";
import { numeroJaAquecido } from "@/lib/ai/pacing-knobs";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import {
  ehNumeroInternoDeAviso,
  registrarMensagemIgnorada,
  type ChatIdentidade,
} from "@/lib/escalacao/numero-interno-de-aviso";
import { consumirRespostaDoSuporteNoWhatsApp } from "@/lib/escalacao/resposta-whatsapp-ao-caso";

export type Admin = ReturnType<typeof createAdminClient>;

/**
 * Aviso durável de que a pausa da IA NÃO foi garantida (#534) — o `#off` e a
 * resposta manual pelo celular passam por `pausarIaPorAtendimentoManual` com …
 */
function avisarPausaNaoGravada(falha: FalhaDaPausa): Promise<void> {
  return audit({
    action: "ai.pausa_nao_gravada",
    organizationId: falha.organizationId,
    resourceType: "conversation",
    resourceId: falha.conversationId,
    metadata: {
      canal: falha.canal ?? "waha",
      motivo: falha.motivo,
      detalhe: falha.detalhe ?? null,
    },
  });
}

/**
 * A pausa da IA quando uma pessoa responde pelo celular vive em
 * `lib/escalacao/atendimento-manual.ts` (`pausarIaPorAtendimentoManual`), e não …
 */

/**
 * Quanto tempo um envio nosso pode ficar "em voo" antes de o eco deixar de ser
 * explicável por ele.
 */
const JANELA_DO_ECO_MS = 60_000;

/**
 * Os estados em que uma linha NOSSA já SAIU para o canal — e portanto o eco
 * dela pode estar voltando.
 */
const STATUS_DE_ENVIO_NOSSO = ["queued", "sending", "sent", "delivered", "read"];

/**
 * A mensagem `fromMe` que chegou é o eco de um envio que ESTE CRM acabou de
 * fazer — e não alguém digitando no celular?
 */
async function ehEcoDeEnvioNosso(
  admin: Admin,
  organizationId: string,
  conversationId: string,
  p: WahaPayload,
): Promise<boolean> {
  const desde = new Date(Date.now() - JANELA_DO_ECO_MS).toISOString();
  const { data, error } = await admin
    .from("messages")
    .select("id, body, type, external_id, status")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    // `sent_via` separa o que NASCEU aqui do que veio do celular: a linha do
    // celular é gravada como `external_device` e nunca pode servir de álibi.
    //
    // `automation` entrou junto do carimbo novo (#652). A mensagem que a REGRA
    // manda nasceu aqui tanto quanto a da IA e a do composer; sem ela nesta
    // lista, o eco do próprio envio da regra era lido como resposta pelo celular
    // e a IA ficava pausada na conversa por causa de uma mensagem que o CRM
    // mandou sozinho. Lista e carimbo andam juntos: quem escreve estes valores é
    // `origemDaMensagem`, em `app/api/v1/messages/_handler.ts`.
    //
    // `system` ENTRA pela mesma razão, e o sintoma seria idêntico: é o valor que
    // o envio por TOKEN DE SERVIDOR grava (#866). Fora desta lista, a linha da
    // integração deixa de ser reconhecida como envio NOSSO, o eco do próprio
    // envio vira "resposta pelo celular" e cala a IA por três horas.
    .in("sent_via", ["ai", "user", "automation", "system"])
    // ⚠️ O `external_id` NÃO é filtro aqui, de propósito (#3165): as duas marcas
    // da prova — id nulo (em voo) e id igual ao que o canal entregou (carimbado
    // durante a ingestão) — são decididas sobre a MESMA linha desta leitura, no
    // corpo do laço. Filtrar por id no SQL exigiria OU duas consultas (a janela
    // que este conserto fecha: o carimbo cai entre elas) OU um `.or()` de DSL que
    // a consulta não precisa para ser correta.
    //
    // O `status` estreita o conjunto: `sent` entra porque é o status que o envio
    // grava JUNTO do id (`marcarEnviada`); `queued`/`sending` são o "em voo" de
    // sempre. Qual status vale para qual das duas marcas é o laço abaixo — aqui é
    // só o recorte de linhas que a decisão pode usar.
    .in("status", STATUS_DE_ENVIO_NOSSO)
    // `updated_at`, e não `created_at`: o reenvio (`POST /messages/{id}/retry`)
    // põe na fila uma linha criada há muito tempo, e o eco dele tem de casar do
    // mesmo jeito. Para o envio novo dá no mesmo (`updated_at` nasce igual a
    // `created_at` e só cresce), então a janela só fica mais larga, nunca mais estreita.
    .gte("updated_at", desde)
    .limit(20);

  if (error) {
    // Falha de leitura não pode virar "é eco": na dúvida, silencia — o
    // desfecho seguro é o do atendente humano.
    console.error("[waha.ingest] checagem de eco falhou", error.message);
    return false;
  }

  const corpo = (p.body ?? "").trim();
  // As formas que o id desta mensagem pode ter no banco: o composto que o webhook
  // entregou e a cauda que o envio grava (`marcarEnviada` → `canonicalExternalId`). …
  const idDoEco = p.id ?? null;
  const caudaDoEco = idDoEco === null ? null : bareWaMessageId(idDoEco);
  const idsDaMensagem = idDoEco === null ? [] : caudaDoEco === idDoEco ? [idDoEco] : [idDoEco, caudaDoEco];

  for (const linha of data ?? []) {
    const l = linha as {
      body: string | null;
      type?: string | null;
      external_id?: string | null;
      status?: string | null;
    };

    // canal que acabou de chegar. É a MESMA mensagem — e é prova mais forte que a
    // de baixo, porque o id do canal não se repete entre mensagens:
    if (l.external_id != null && idsDaMensagem.includes(l.external_id)) return true;

    // filtro do SQL acima; `sent` sem id é o #3138). Linha com id que NÃO é desta mensagem (outro envio
    // nosso, na mesma janela) não entra:
    if (l.external_id != null) continue;

    if (p.type && p.type !== "chat") {
      // Mídia: sem corpo para comparar, a existência do envio em voo é a prova
      // possível. Mais fraco, e escrito para ninguém supor o contrário.
      if ((l.type ?? "chat") !== "chat") return true;
      continue;
    }
    // Com a assinatura do emissor ligada (#2066), o eco traz `*Nome*\ntexto` e a
    // linha guarda `texto`:
    const gravado = (l.body ?? "").trim();
    if (corpo.length > 0 && (gravado === corpo || gravado === semAssinatura(corpo).trim())) return true;
  }
  return false;
}

interface Session {
  id: string;
  organization_id: string;
  /**
   * Nome da sessão no WAHA. Só é usado para chamar o transporte de volta (ex.:
   * revogar o comando `#on`/`#off`).
   */
  waha_session_name?: string | null;
}

/**
 * O formato do fio mora em `lib/waha/envelope.ts`, onde é um schema Zod — e o
 * tipo NASCE dele (`z.infer`).
 */
export type { WahaEnvelope, WahaPayload } from "@/lib/waha/envelope";

export type ChatIdentity =
  | { kind: "phone"; phone: string; lid: null }
  | { kind: "lid"; phone: null; lid: string } // lid = somente dígitos
  | { kind: "group"; phone: null; lid: null }
  | { kind: "unknown"; phone: null; lid: null };

/**
 * Corta o chatId no `@` do sufixo — o que `replace(/@.*$/, "")` fazia aqui, sem
 * o custo quadrático que fez o CodeQL apontar as duas linhas (js/polynomial-redos …
 */
function semSufixoDeChat(chatId: string): string {
  const aposQuebra =
    Math.max(
      chatId.lastIndexOf("\n"),
      chatId.lastIndexOf("\r"),
      chatId.lastIndexOf("\u2028"),
      chatId.lastIndexOf("\u2029"),
    ) + 1;
  const arroba = chatId.indexOf("@", aposQuebra);
  return arroba === -1 ? chatId : chatId.slice(0, arroba);
}

/** Resolve um chatId WAHA em identidade canônica: */

export function parseChatId(chatId: string): ChatIdentity {
  if (chatId.endsWith("@g.us")) return { kind: "group", phone: null, lid: null };
  if (chatId.endsWith("@lid")) {
    return { kind: "lid", phone: null, lid: semSufixoDeChat(chatId) };
  }
  if (chatId.endsWith("@c.us") || chatId.endsWith("@s.whatsapp.net")) {
    // `replace(/^\+/, "")` fica: é ancorado em `^`, casa 1 caractere, O(1) — não é
    // o que o CodeQL apontou.
    const digits = semSufixoDeChat(chatId).replace(/^\+/, "");
    // Mesma faixa de `telefoneDoJid` e do CHECK contacts_phone_e164_format.
    // Avisos do WhatsApp (0@s.whatsapp.net) não são contatos discáveis:
    if (!/^\d{8,15}$/.test(digits)) return { kind: "unknown", phone: null, lid: null };
    return { kind: "phone", phone: "+" + digits, lid: null };
  }
  return { kind: "unknown", phone: null, lid: null };
}

/** Só estes dois viram contato no CRM — ver a guarda de `upsertContact`. */
function ehEnderecavel(parsed: ChatIdentity): boolean {
  return parsed.kind === "phone" || parsed.kind === "lid";
}

/** O SUFIXO responde "que formato é este?"; o resto identifica uma pessoa. */
function sufixoDeChatId(chatId: string): string {
  const at = chatId.lastIndexOf("@");
  if (at !== -1) return chatId.slice(at);
  return chatId === "" ? "(vazio)" : "(sem @)";
}

/** Um chatId que não sabemos endereçar é ANOMALIA — tem que ser contável. */
async function avisarChatNaoReconhecido(
  admin: Admin,
  organizationId: string,
  sessionId: string,
  chatId: string,
  direction: "inbound" | "outbound",
): Promise<void> {
  const { error } = await admin.rpc("emit_event" as never, {
    p_event_type: "whatsapp.chat_id_not_recognized",
    p_entity_kind: "channel_session",
    p_entity_id: sessionId,
    p_payload: { sufixo: sufixoDeChatId(chatId), direction },
    p_metadata: { severity: "warn" },
    p_organization_id: organizationId,
  } as never);
  if (error) {
    console.error("[waha.ingest] o aviso de chat não reconhecido também falhou", error.message);
  }
}


export function verifyHmacSha512(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (!signatureHeader) return false;
  const expected = createHmac("sha512", secret).update(rawBody, "utf8").digest("hex");
  const got = signatureHeader.replace(/^sha512=/i, "").trim();
  if (got.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

/**
 * Prévia da conversa (`conversations.last_message_preview`), gravada pelos dois
 * ramos da ingestão.
 */
export function previewFromMessage(p: WahaPayload): string {
  return previaDaMensagem(bodyOf(p), resolveMessageType(p));
}

/** URL da mídia: WAHA novo (payload.media.url) com fallback legado (payload.mediaUrl). */
export function mediaUrlOf(p: WahaPayload): string | null {
  return p.mediaUrl ?? p.media?.url ?? null;
}

/** MIME da mídia: idem (payload.media.mimetype é o campo do NOWEB atual). */
export function mediaMimeOf(p: WahaPayload): string | null {
  return p.mimetype ?? p.media?.mimetype ?? null;
}

/**
 * Nome ORIGINAL do arquivo (`payload.media.filename`, o campo que o WAHA
 * documenta em "Receive messages":
 */
export function mediaFilenameOf(p: WahaPayload): string | null {
  return nomeDeArquivoLimpo(p.media?.filename);
}

/**
 * `payload.timestamp` em ISO-8601, robusto à UNIDADE. O WAHA manda segundos
 * (epoch s), mas um proxy/integrador pode mandar milissegundos ou …
 */
export function dataDoTimestamp(timestamp: number | null | undefined, agora: string): string {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) {
    return agora;
  }
  // `Date` aceita até 8.64e15 ms. Segundos (~1.7e9) ×1000; ms (~1.7e12) direto;
  // ns (~1.7e18) ÷1e6. Faixas separadas por ordem de grandeza.
  const ms =
    timestamp >= 1e16
      ? timestamp / 1e6 // nanossegundos
      : timestamp >= 1e11
        ? timestamp // milissegundos
        : timestamp * 1000; // segundos
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? agora : d.toISOString();
}

/**
 * Mapeia o `type` cru do WAHA NOWEB para o vocabulário de messages.type do CRM
 * (check constraint messages_type_check).
 */
const WA_TYPE_MAP: Record<string, string> = {
  chat: "text",
  text: "text",
  ptt: "audio",
  audio: "audio",
  image: "image",
  video: "video",
  document: "document",
  sticker: "sticker",
  location: "location",
  vcard: "contact",
  contact: "contact",
  multi_vcard: "contact",
  reaction: "reaction",
};

function mapWahaMessageType(raw: string | undefined): string {
  if (!raw) return "text";
  // Fallback "text": só chegamos ao insert com body/mídia presente (guarda acima),
  // então tratar tipo desconhecido como texto não perde a mensagem.
  return WA_TYPE_MAP[raw.toLowerCase()] ?? "text";
}

/**
 * NOWEB (WAHA 2026.x) não envia `type` no payload — o tipo real está nas
 * chaves de `_data.message` (imageMessage, stickerMessage, …).
 */
const NOWEB_MESSAGE_KEY_TYPE: Record<string, string> = {
  stickerMessage: "sticker",
  imageMessage: "image",
  videoMessage: "video",
  ptvMessage: "video", // video note (bolinha)
  audioMessage: "audio",
  documentMessage: "document",
  documentWithCaptionMessage: "document",
  contactMessage: "contact",
};

export function resolveMessageType(p: WahaPayload): string {
  if (p.type) return mapWahaMessageType(p.type);
  // NOWEB não manda `type`: o pino se reconhece pelas coordenadas legíveis.
  if (localizacaoDoPayload(p)) return "location";
  const msg = p._data?.message;
  if (msg && typeof msg === "object") {
    for (const [key, mapped] of Object.entries(NOWEB_MESSAGE_KEY_TYPE)) {
      if (key in msg) return mapped;
    }
  }
  const mime = mediaMimeOf(p);
  if (mime) {
    if (mime === "image/webp") return "sticker";
    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    return "document";
  }
  return "text";
}

export function notifyNameOf(p: WahaPayload): string | null {
  return p._data?.notifyName ?? p._data?.pushName ?? null;
}

/** A LOCALIZAÇÃO (pino) da mensagem, ou null. */
export function localizacaoDoPayload(p: WahaPayload): Localizacao | null {
  const direta = lerLocalizacao(p.location);
  if (direta) return direta;
  const msg = p._data?.message;
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { locationMessage?: unknown; liveLocationMessage?: unknown };
  const pino = m.locationMessage ?? m.liveLocationMessage;
  if (!pino || typeof pino !== "object") return null;
  const o = pino as Record<string, unknown>;
  return lerLocalizacao({
    latitude: o.degreesLatitude,
    longitude: o.degreesLongitude,
    name: o.name,
    address: o.address,
  });
}

/** Corpo textual: WAHA nem sempre preenche `body` em cartões de contato NOWEB. */
export function bodyOf(p: WahaPayload): string | null {
  // O pino vira o corpo legível de todo canal (nome/endereço + link do mapa) —
  // é o que o agente lê e a prévia da lista mostra. Antes de `p.body`:
  const pino = localizacaoDoPayload(p);
  if (pino) return corpoDaLocalizacao(pino);
  if (p.body) return p.body;
  const msg = p._data?.message;
  if (!msg || typeof msg !== "object") return null;
  // `_data.message` é `unknown` no schema Zod (`lib/waha/envelope.ts`), de
  // propósito:
  const cm = (msg as { contactMessage?: unknown }).contactMessage;
  if (cm && typeof cm === "object") {
    const o = cm as { vcard?: string; displayName?: string };
    if (o.vcard) return o.vcard;
    if (o.displayName) return o.displayName;
  }
  return null;
}

/** O telefone REAL de quem escreveu, quando o chat chega como `@lid`. */
export function telefoneAlternativoDe(p: WahaPayload): string | null {
  return telefoneDoJid(p._data?.key?.remoteJidAlt ?? p._data?.key?.participantAlt ?? null);
}

/**
 * Quem escreveu, para o corte do número de avisos: o `@lid` leva junto o
 * telefone de `telefoneAlternativoDe`.
 */
export function identidadeDoRemetente(p: WahaPayload, parsed: ChatIdentity): ChatIdentidade {
  return parsed.kind === "lid" ? { ...parsed, phone: telefoneAlternativoDe(p) } : parsed;
}

/**
 * O miolo de `telefoneAlternativoDe`, separado para o remetente de GRUPO usar a
 * MESMA régua sobre `participantAlt` — sem o `remoteJidAlt` na frente, que em …
 */
function telefoneDoJid(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  // ⚠️ `endsWith`/`indexOf` e NÃO regex — este valor vem de FORA (é campo de
  // webhook) e a versão com `/@(s\.whatsapp\.net|c\.us)$/` foi apontada pelo …
  if (bruto.length > 128) return null;
  if (!bruto.endsWith("@s.whatsapp.net") && !bruto.endsWith("@c.us")) return null;
  const semSufixo = bruto.slice(0, bruto.indexOf("@"));
  let digitos = "";
  for (const ch of semSufixo) {
    if (ch >= "0" && ch <= "9") digitos += ch;
  }
  // Faixa E.164: 8 a 15 dígitos. Fora disso não é número discável, e o CHECK
  // `contacts_phone_e164_format` recusaria — falhar aqui é melhor que abortar a …
  if (digitos.length < 8 || digitos.length > 15) return null;
  return `+${digitos}`;
}

/** O primeiro valor que É texto não vazio — o resto (null, número, objeto) é ignorado. */
function primeiroTexto(...valores: unknown[]): string | null {
  for (const v of valores) if (typeof v === "string" && v.length > 0) return v;
  return null;
}

const LID_DE_REMETENTE = /^\d{5,40}$/;
const TELEFONE_DE_REMETENTE = /^\+\d{8,15}$/;

/**
 * QUEM escreveu uma mensagem de grupo — tirado do AUTOR, nunca do `from` (que,
 * em grupo, é o próprio grupo). Doutrina: "Sender é `p.author`, não `p.from`".
 */
export function remetenteDoGrupo(p: WahaPayload): RemetenteDeGrupo | null {
  const autorBruto = primeiroTexto(p.participant, p.author, p._data?.key?.participant);
  const { lid, phone } = identidadeDoParticipante(autorBruto, primeiroTexto(p._data?.key?.participantAlt));
  const nome = notifyNameOf(p)?.trim().slice(0, 200) || null;

  if (!nome && !phone && !lid) return null;
  return { name: nome, phone, lid };
}

/** Um JID de PARTICIPANTE → `{ lid, phone }`, pela régua do remetente. */
function identidadeDoParticipante(
  jidBruto: string | null,
  altBruto: string | null,
): { lid: string | null; phone: string | null } {
  // Sufixo de DISPOSITIVO (`:4`, `:12`...) que o WhatsApp multi-device às vezes
  // ancora antes do `@` — `123456:4@lid` e `5511999990000:12@s.whatsapp.net` …
  const autor = jidBruto ? jidBruto.replace(/:\d+@/, "@") : null;
  // Teto antes de qualquer varredura: é campo de fora, como o `from`.
  const id = autor && autor.length <= 128 ? parseChatId(autor) : null;

  const doAutor = id?.kind === "phone" ? canonicalPhoneBR(id.phone) : null;
  const doAlt = telefoneDoJid(altBruto);
  const telefone = [doAutor, doAlt ? canonicalPhoneBR(doAlt) : null].find(
    (t): t is string => !!t && TELEFONE_DE_REMETENTE.test(t),
  );
  const lid = id?.kind === "lid" && LID_DE_REMETENTE.test(id.lid) ? id.lid : null;
  return { lid: lid ?? null, phone: telefone ?? null };
}

/**
 * QUEM FOI MENCIONADO numa mensagem de grupo (#3566) — a lista que faltava
 * guardar.
 */
export function mencoesDoGrupo(p: WahaPayload): RemetenteDeGrupo[] {
  const contexto = contextoDoBaileys(p);
  const lista = contexto?.mentionedJid;
  if (!Array.isArray(lista)) return [];
  const mencoes: RemetenteDeGrupo[] = [];
  const vistos = new Set<string>();
  for (const item of lista) {
    if (typeof item !== "string") continue;
    const { lid, phone } = identidadeDoParticipante(item, null);
    // Sem lid e sem telefone não há como resolver nada depois — guardar
    // `{ name: null, phone: null, lid: null }` só encheria o metadata.
    if (lid === null && phone === null) continue;
    const chave = lid !== null ? `lid:${lid}` : `phone:${phone}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    mencoes.push({ name: null, phone, lid });
    if (mencoes.length >= 50) break;
  }
  return mencoes;
}


/** O chat de GRUPO de uma mensagem `fromMe`, ou null. */
function grupoDoEnvio(p: WahaPayload, chatId: string): string | null {
  for (const c of [chatId, p.to, p.from]) {
    if (typeof c === "string" && c.endsWith("@g.us")) return c;
  }
  return null;
}

/**
 * Entrega a mensagem de grupo a `lib/grupos/ingest.ts`, que decide se o grupo
 * está LIGADO. Desligado: nada é escrito, como antes da feature.
 */
async function ingerirMensagemDeGrupo(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  groupChatId: string,
  direction: "inbound" | "outbound",
): Promise<void> {
  if (!p.id) return;
  const now = new Date().toISOString();
  try {
    await gravarMensagemDeGrupo(criarIngestDeGrupoDb(admin as unknown as SupabaseClient), {
      organizationId: session.organization_id,
      channelSessionId: session.id,
      groupChatId,
      direction,
      externalId: p.id,
      type: resolveMessageType(p),
      body: bodyOf(p),
      mediaUrl: mediaUrlOf(p),
      mediaMime: mediaMimeOf(p),
      temMidia: p.hasMedia === true,
      sentAt: dataDoTimestamp(p.timestamp, now),
      // `fromMe`: quem escreveu é o dono do número — o `pushName` é o da loja.
      remetente: direction === "inbound" ? remetenteDoGrupo(p) : null,
      // #3566 — quem foi mencionado vai junto, nas duas direções:
      mencoes: mencoesDoGrupo(p),
      rawType: p.type ?? null,
    });
  } catch (err) {
    logger.error("waha.ingest: mensagem de grupo não gravada", {
      organization_id: session.organization_id,
      direcao: direction,
      detail: err instanceof Error ? err.message : String((err as { message?: unknown })?.message ?? err),
    });
  }
}

/**
 * Upsert atômico de contato pela identidade canônica. Retorna null se a
 * identidade for de grupo ou a RPC falhar.
 */
async function upsertContact(
  admin: Admin,
  orgId: string,
  parsed: ChatIdentity,
  chatId: string,
  notifyName: string | null,
  telefoneAlt: string | null = null,
): Promise<string | null> {
  // ALLOWLIST, não denylist — e a diferença aqui não é estilo.
  if (!ehEnderecavel(parsed)) return null;
  const { data, error } = await admin.rpc("fn_upsert_wa_contact" as never, {
    p_org: orgId,
    p_kind: parsed.kind,
    // O telefone vem de dois lugares e é UM parâmetro: do próprio chatId quando
    // ele já é um número, ou de `_data.key.remoteJidAlt` quando o chat é `@lid`. …
    p_phone: parsed.kind === "phone"
      ? canonicalPhoneBR(parsed.phone)
      : telefoneAlt
        ? canonicalPhoneBR(telefoneAlt)
        : null,
    p_lid: parsed.kind === "lid" ? parsed.lid : null,
    p_chat_id: chatId,
    p_notify: notifyName,
  } as never);
  if (error) {
    lancarFalhaDeIngestao("fn_upsert_wa_contact", error);
  }
  return (data as string) ?? null;
}

async function upsertConversation(
  admin: Admin,
  orgId: string,
  contactId: string,
  sessionId: string,
): Promise<string | null> {
  const { data, error } = await admin.rpc("fn_upsert_wa_conversation" as never, {
    p_org: orgId,
    p_contact: contactId,
    p_session: sessionId,
  } as never);
  if (error) {
    lancarFalhaDeIngestao("fn_upsert_wa_conversation", error);
  }
  return (data as string) ?? null;
}

/** Carimba a conversa com a mensagem que acabou de entrar. */
async function markConversation(
  admin: Admin,
  organizationId: string,
  convId: string,
  direction: "inbound" | "outbound",
  preview: string,
  at: string,
): Promise<void> {
  await marcarConversaComMensagem(admin as unknown as SupabaseClient, {
    organizationId,
    conversationId: convId,
    direction,
    preview,
    at,
    canal: "waha",
  });
}

/** Mensagem recebida (fromMe=false). Contato = remetente (`from`). */
async function mensagemIngeridaPorExternalId(
  admin: Admin,
  orgId: string,
  externalId: string,
): Promise<{ id: string; contact_id: string; body: string | null } | null> {
  const { data, error } = await admin
    .from("messages")
    .select("id, contact_id, body")
    .eq("organization_id", orgId)
    .eq("external_id", externalId)
    .eq("direction", "inbound")
    .maybeSingle();
  if (error) {
    logger.warn("waha.ingest: dedup sem ler mensagem existente", { detail: error.message });
    return null;
  }
  return data ?? null;
}

/** Objeto simples (nem array, nem null) — a guarda para dado que vem do fio. */
function objetoSimples(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** String não-vazia — a régua do `texto` do envelope (`envelope.ts`), em runtime. */
function textoNaoVazio(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

/** O payload é de REAÇÃO, mesmo quando chega por `message.any`? */
export function ehReacao(p: WahaPayload): boolean {
  return p.type === "reaction" || objetoSimples(p.reaction) !== null;
}

/** O `contextInfo` do Baileys — o id cru da citada e a mensagem citada inteira. */
function contextoDoBaileys(p: WahaPayload): Record<string, unknown> | null {
  const msg = objetoSimples(p._data?.message);
  if (!msg) return null;
  const direto = objetoSimples(msg.contextInfo);
  if (direto) return direto;
  for (const valor of Object.values(msg)) {
    const ctx = objetoSimples(objetoSimples(valor)?.contextInfo);
    if (ctx) return ctx;
  }
  return null;
}

/**
 * A CITAÇÃO DO "RESPONDER EM CIMA" (issue #2474): o id da mensagem respondida
 * e, quando vem, o texto citado.
 */
function citacaoDoPayload(p: WahaPayload): { id: string; texto: string | null } | null {
  const direto = objetoSimples(p.replyTo);
  const contexto = contextoDoBaileys(p);
  const id = textoNaoVazio(direto?.id) ?? textoNaoVazio(contexto?.stanzaId);
  if (!id) return null;
  const citada = objetoSimples(contexto?.quotedMessage);
  const texto =
    textoNaoVazio(direto?.body) ??
    textoNaoVazio(citada?.conversation) ??
    textoNaoVazio(objetoSimples(citada?.extendedTextMessage)?.text) ??
    null;
  return { id, texto };
}

/** Acha a linha da mensagem CITADA, presa à MESMA conversa. */
async function resolverMensagemCitada(
  admin: Admin,
  organizationId: string,
  conversationId: string,
  citacaoId: string,
  chatId: string,
): Promise<string | null> {
  const formas = wahaEchoExternalIds(citacaoId, chatId);
  const { data, error } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .in("external_id", formas)
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.warn("waha.ingest: não consegui ler a mensagem citada", { detail: error.message });
  }
  if (data) return (data as { id: string }).id;

  const bare = bareWaMessageId(citacaoId);
  // Teto de 16: um id real do WhatsApp tem 20+ caracteres aleatórios; abaixo
  // disso o LIKE casaria outra mensagem por coincidência em vez de achar esta.
  if (bare.length < 16) return null;
  const { data: porSufixo, error: erroSufixo } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .like("external_id", `%\\_${bare}`)
    .limit(1)
    .maybeSingle();
  if (erroSufixo) {
    logger.warn("waha.ingest: não consegui ler a mensagem citada por sufixo", { detail: erroSufixo.message });
  }
  return (porSufixo as { id: string } | null)?.id ?? null;
}

/**
 * A forma em que a ENTRADA grava `messages.external_id`: o id completo do webhook
 * (`false_<chat>_<id>`).
 */
export function externalIdDeEntrada(p: WahaPayload): string | null {
  return p.id ?? null;
}

/**
 * A forma em que a SAÍDA (eco do celular) grava `messages.external_id`: o bare id
 * (#196, #1855). Fonte única, ver `externalIdDeEntrada`.
 */
export function externalIdDeSaida(p: WahaPayload): string | null {
  return p.id ? bareWaMessageId(p.id) : null;
}

async function handleInbound(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  requestId: string,
): Promise<void> {
  // Reação não é mensagem: o ramo `message.reaction` do roteador grava a linha
  // LIGADA ao alvo (#2797).
  if (ehReacao(p)) return;
  const chatId = p.from ?? "";
  const parsed = parseChatId(chatId);
  if (parsed.kind === "group") {
    // Grupo só entra se estiver LIGADO em Conexões › Grupos; o resto é descartado,
    // como antes.
    await ingerirMensagemDeGrupo(admin, session, p, chatId, "inbound");
    return;
  }
  if (!p.id) return;
  // WAHA emite eventos vazios p/ status/read-receipt/presence — não viram mensagem.
  const texto = bodyOf(p);
  if (!texto && !mediaUrlOf(p) && !p.hasMedia) return;
  // Daqui para baixo era para ser uma mensagem de verdade: se o chat não é
  // endereçável, PERDEMOS uma — e isso precisa ser contável.
  if (!ehEnderecavel(parsed)) {
    await avisarChatNaoReconhecido(admin, session.organization_id, session.id, chatId, "inbound");
    return;
  }

  // Aqui, e não em `pos-entrada`: é o INSERT da conversa (logo abaixo) que
  // dispara o pedido de rodízio pelo banco.
  if (await consumirRespostaDoSuporteNoWhatsApp(admin, {
    organizationId: session.organization_id,
    channelSessionId: session.id,
    identidade: identidadeDoRemetente(p, parsed),
    direction: "inbound",
    texto,
    externalId: p.id,
  })) {
    return;
  }

  const contactId = await upsertContact(
    admin,
    session.organization_id,
    parsed,
    chatId,
    notifyNameOf(p),
    telefoneAlternativoDe(p),
  );
  if (!contactId) return;

  // Best-effort: o dado do anúncio (se houver) vai embutido na PRÓPRIA
  // mensagem que o app do cliente manda ao clicar num anúncio "Clique para o …
  const atribuicao = extrairAtribuicaoWaha(p._data?.message);
  if (atribuicao) await estamparAtribuicaoDoContato(admin, session.organization_id, contactId, atribuicao);

  const conversationId = await upsertConversation(admin, session.organization_id, contactId, session.id);
  if (!conversationId) return;

  // A citação da mensagem respondida (issue #2474), resolvida ANTES do insert
  // porque o ponteiro é coluna da linha que está nascendo.
  const citacao = citacaoDoPayload(p);
  const citadaId = citacao
    ? await resolverMensagemCitada(admin, session.organization_id, conversationId, citacao.id, chatId)
    : null;

  const now = new Date().toISOString();
  const nomeDoArquivo = mediaFilenameOf(p);
  const { data: insertedMessage, error: insertErr } = await admin
    .from("messages")
    .insert({
      organization_id: session.organization_id,
      conversation_id: conversationId,
      channel_session_id: session.id,
      contact_id: contactId,
      external_id: externalIdDeEntrada(p),
      type: resolveMessageType(p),
      direction: "inbound",
      status: "delivered",
      ack: p.ack ?? null,
      body: texto,
      media_url: mediaUrlOf(p),
      media_mime: mediaMimeOf(p),
      sent_via: "external_device",
      sent_at: dataDoTimestamp(p.timestamp, now),
      delivered_at: now,
      reply_to_message_id: citadaId,
      metadata: {
        raw_type: p.type,
        ack_name: p.ackName,
        // O pino em `metadata.location` é o que a tela desenha (`LocationCard`) e o
        // que `localizacaoDaMensagem` lê — a mesma chave do canal oficial.
        ...(localizacaoDoPayload(p) ? { location: localizacaoDoPayload(p) } : {}),
        // O texto citado só entra quando NÃO há ponteiro: com a linha
        // resolvida, a citada no banco é a fonte da verdade — uma edição …
        ...(citacao?.texto && !citadaId ? { reply_to_body: citacao.texto } : {}),
        // O anúncio DESTA mensagem vai junto — o contato guarda só o primeiro, e
        // quem volta por outro anúncio precisa deixar rastro. Ver `metadataDoAnuncio`.
        ...metadataDoAnuncio(atribuicao),
        ...ancoraCtwaDaMensagem(atribuicao),
        // Nome original do anexo (#2613). Só quando há nome: a chave nunca é
        // gravada vazia, e gravação é de linha NOVA (o INSERT é o único caminho …
        ...(nomeDoArquivo ? { media_filename: nomeDoArquivo } : {}),
      },
    })
    .select("id")
    .maybeSingle();

  // Idempotência: 23505 = unique (organization_id, external_id) já ingerido.
  if (insertErr && insertErr.code !== "23505") {
    // Era `console.error` + `return`, e a rota devolvia 200: a mensagem do
    // cliente sumia.
    lancarFalhaDeIngestao("messages.insert inbound", insertErr);
  }
  if (insertErr?.code === "23505") {
    // O `return` está certo — reingerir duplicaria a mensagem do cliente. Mas
    // sair MUDO era o defeito:
    logger.info("waha.ingest: inbound ja ingerido, dedup por external_id", {
      organization_id: session.organization_id,
      conversation_id: conversationId,
      external_id: p.id,
      direcao: "inbound",
    });
    // A 1ª entrega pode ter gravado a mensagem e estourado o tempo ANTES de
    // `aplicarEfeitosPosEntrada` — a reentrega cai aqui.
    const existente = await mensagemIngeridaPorExternalId(admin, session.organization_id, p.id);
    if (existente) {
      try {
        await acelerarPipelineDeEventos(admin, {
          organizationId: session.organization_id,
          contactId: existente.contact_id,
          messageId: existente.id,
          texto: existente.body,
        });
      } catch (err) {
        logger.warn("waha.ingest: dedup nao reacelerou pipeline", {
          organization_id: session.organization_id,
          external_id: p.id,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return;
  }

  await markConversation(admin, session.organization_id, conversationId, "inbound", previewFromMessage(p), dataDoTimestamp(p.timestamp, now));

  await audit({
    action: "message.received",
    organizationId: session.organization_id,
    resourceType: "message",
    requestId,
    metadata: { conversation_id: conversationId, type: p.type, external_id: p.id },
  });

  // Opt-out, nascimento do lead e despacho do agente moravam AQUI DENTRO, em
  // linha. Enquanto este era o único canal isso não incomodava;
  await aplicarEfeitosPosEntrada(admin, {
    organizationId: session.organization_id,
    contactId,
    conversationId,
    messageId: insertedMessage?.id ?? null,
    channelSessionId: session.id,
    texto,
    nomeDoContato: notifyNameOf(p),
    requestId,
    origem: "waha_webhook",
  });

  // Porque o BANCO já emite. O gatilho `trg_messages_emit_event` roda AFTER
  // INSERT em `messages`, sem filtrar canal, e chama `fn_emit_message_event`. …
  if (insertedMessage?.id) {
    const inboundMessageId = insertedMessage.id;
    if (mediaUrlOf(p)) {
      admin
        .rpc("emit_event" as never, {
          p_event_type: "media.persist_requested",
          p_entity_kind: "message",
          p_entity_id: inboundMessageId,
          p_payload: { message_id: inboundMessageId, conversation_id: conversationId },
          p_metadata: { source: "waha_webhook", request_id: requestId },
          p_organization_id: session.organization_id,
        } as never)
        .then(({ error }) => {
          if (error) console.error("[waha.ingest] emit media.persist_requested failed", error.message);
        });
    }
  }
}

/** Esconde do cliente os comandos de controle (`#on`/`#off`). */
async function revogarComando(
  session: Session,
  chatId: string,
  messageId: string | undefined,
): Promise<void> {
  if (!messageId) return;
  const sessionName = session.waha_session_name;
  if (!sessionName) return;
  const client = getWahaClient();
  if (!client) return;
  try {
    await client.deleteMessage(sessionName, chatId, messageId);
  } catch (err) {
    logger.warn("[waha.ingest] não consegui revogar o comando do celular", {
      organization_id: session.organization_id,
      message_id: messageId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
    });
  }
}

/** A conversa que COMEÇA pelo celular também vira lead (issue #2448). */
async function nascerLeadDaConversaPeloCelular(
  admin: Admin,
  session: Session,
  contactId: string,
  conversationId: string,
): Promise<void> {
  try {
    const { data: qualquerLead, error: erroDoHistorico } = await admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", session.organization_id)
      .eq("contact_id", contactId)
      .limit(1)
      .maybeSingle();
    if (erroDoHistorico) throw new Error(erroDoHistorico.message);
    if (qualquerLead) {
      logger.info("waha.ingest: lead nao criado a partir do celular", {
        organization_id: session.organization_id,
        conversation_id: conversationId,
        contact_id: contactId,
        motivo: "contato_ja_tem_lead",
      });
      return;
    }

    const nascimento = await garantirLeadDaConversa(admin, {
      organizationId: session.organization_id,
      contactId,
      conversationId,
      // NÃO o `pushName` do payload: em `fromMe` ele é o do OPERADOR, e o
      // título do card sairia com o nome da loja no lugar do cliente.
      nomeDoContato: null,
      origem: ORIGEM_DO_WHATSAPP_OPERADOR,
    });
    logger.info(
      nascimento.criado
        ? "waha.ingest: lead criado a partir do celular"
        : "waha.ingest: lead nao criado a partir do celular",
      {
        organization_id: session.organization_id,
        conversation_id: conversationId,
        contact_id: contactId,
        ...(nascimento.criado
          ? {
              lead_id: nascimento.leadId,
              pipeline_id: nascimento.pipelineId,
              stage_id: nascimento.stageId,
            }
          : { motivo: nascimento.motivo }),
      },
    );
  } catch (err) {
    logger.error("waha.ingest: nascimento do lead pelo celular falhou (a mensagem entra assim mesmo)", {
      organization_id: session.organization_id,
      conversation_id: conversationId,
      contact_id: contactId,
      error: err instanceof Error ? err.message.slice(0, 120) : "unknown",
    });
  }
}

/**
 * fromMe=true: operador respondeu direto do WhatsApp dele (não pelo composer).
 * Contato = destinatário (`to`).
 */
async function handleOutboundFromUserPhone(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  requestId: string,
): Promise<void> {
  // Idem `handleInbound`: o eco de uma reação que o OPERADOR tirou pelo celular
  // também chega por `message.any` com `fromMe`, e a linha certa é a do ramo …
  if (ehReacao(p)) return;
  // De onde sai o chat, em ordem de confiança: 1. `to` — o WEBJS
  // manda;
  const chatId = p.to ?? chatIdFromWaMessageId(p.id ?? "") ?? p.from ?? "";
  const parsed = parseChatId(chatId);
  // Grupo NÃO sai aqui: ele segue até o dedup do eco, logo abaixo, e só então
  // desvia.
  const grupo = grupoDoEnvio(p, chatId);
  if (!p.id) return;
  // O pino não tem `body` nem mídia: sem a terceira condição ele era descartado aqui.
  if (!p.body && !localizacaoDoPayload(p) && !mediaUrlOf(p) && !p.hasMedia) return;
  // Idem inbound. Aqui o caso que mais dói é o chatId vazio: é literalmente o
  // defeito do #108 — mensagem que o dono digitou no celular sem `to`, sem id …
  if (!grupo && !ehEnderecavel(parsed)) {
    await avisarChatNaoReconhecido(admin, session.organization_id, session.id, chatId, "outbound");
    return;
  }

  // ANTES do dedup por `external_id` e do `upsertContact`. O aviso sai por
  // TRANSPORTE DIRETO e não grava linha em `messages`, então o reconhecimento …
  if (!grupo && (await ehNumeroInternoDeAviso(admin, session.organization_id, identidadeDoRemetente(p, parsed)))) {
    await registrarMensagemIgnorada(admin, session.organization_id, {
      direction: "outbound",
      sessionId: session.id,
    });
    return;
  }

  // ECO DO PRÓPRIO ENVIO — não duplicar.
  const bare = externalIdDeSaida(p);
  const idCandidates = bare === p.id ? [p.id] : [p.id, bare];
  const { data: jaRegistrada } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", session.organization_id)
    .in("external_id", idCandidates)
    .limit(1)
    .maybeSingle();
  if (jaRegistrada) return; // nasceu no envio; quem atualiza o status é o ack

  // O desvio de GRUPO mora aqui, DEPOIS do dedup do eco e ANTES de qualquer
  // efeito da conversa individual (contato, pausa da IA, audit).
  if (grupo) {
    await ingerirMensagemDeGrupo(admin, session, p, grupo, "outbound");
    return;
  }

  // fromMe: o pushName do payload é o do OPERADOR, não do destinatário —
  // repassá-lo batizaria o contato do cliente com o nome da loja (e o …
  const contactId = await upsertContact(
    admin,
    session.organization_id,
    parsed,
    chatId,
    null,
    telefoneAlternativoDe(p),
  );
  if (!contactId) return;
  const conversationId = await upsertConversation(admin, session.organization_id, contactId, session.id);
  if (!conversationId) return;

  // O operador também usa o "responder em cima" pelo celular (issue #2474):
  // mesma extração e mesma resolução do inbound, presas a esta conversa.
  const citacao = citacaoDoPayload(p);
  const citadaId = citacao
    ? await resolverMensagemCitada(admin, session.organization_id, conversationId, citacao.id, chatId)
    : null;

  // Comando de controle vindo do celular (`#on`/`#off`). Só a mensagem INTEIRA
  // conta (ver `lib/escalacao/comando-de-canal.ts`).
  const comando = lerComandoDeControle(bodyOf(p));

  const now = new Date().toISOString();
  const nomeDoArquivo = mediaFilenameOf(p);
  const { data: insertedOutbound, error: insertErr } = await admin
    .from("messages")
    .insert({
      organization_id: session.organization_id,
      conversation_id: conversationId,
      channel_session_id: session.id,
      contact_id: contactId,
      external_id: bare,
      type: resolveMessageType(p),
      direction: "outbound",
      status: "sent",
      ack: p.ack ?? null,
      body: bodyOf(p),
      media_url: mediaUrlOf(p),
      media_mime: mediaMimeOf(p),
      sent_via: "external_device",
      sent_at: dataDoTimestamp(p.timestamp, now),
      reply_to_message_id: citadaId,
      metadata: {
        raw_type: p.type,
        fromMe: true,
        // O pino que o dono mandou do celular: mesma chave do inbound.
        ...(localizacaoDoPayload(p) ? { location: localizacaoDoPayload(p) } : {}),
        // Mesmo critério do inbound: cópia do texto só quando não há ponteiro.
        ...(citacao?.texto && !citadaId ? { reply_to_body: citacao.texto } : {}),
        // Mesma regra do inbound (#2613): nome só quando há nome.
        ...(nomeDoArquivo ? { media_filename: nomeDoArquivo } : {}),
      },
    })
    .select("id")
    .maybeSingle();
  if (insertErr && insertErr.code !== "23505") {
    lancarFalhaDeIngestao("messages.insert outbound", insertErr);
  }
  if (insertErr?.code === "23505") {
    // Mesma razão do inbound: dedup é esperado, invisível não.
    logger.info("waha.ingest: outbound ja ingerido, dedup por external_id", {
      organization_id: session.organization_id,
      // A forma GRAVADA — é ela que a linha existente carimpa e que o grep por
      // `external_id` tem de achar; `p.id` é só o que o webhook entregou.
      external_id: bare,
      direcao: "outbound",
    });
    return;
  }

  // `jaRegistrada` lê ANTES do insert, e o envio pode gravar o id do canal no
  // meio: entre aquela leitura e o insert desta linha.
  if (insertedOutbound?.id) {
    const { data: nossa } = await admin
      .from("messages")
      .select("id")
      .eq("organization_id", session.organization_id)
      .in("external_id", idCandidates)
      .neq("sent_via", "external_device")
      .neq("id", insertedOutbound.id)
      .limit(1)
      .maybeSingle();
    if (nossa) {
      await admin
        .from("messages")
        .delete()
        .eq("organization_id", session.organization_id)
        .eq("id", insertedOutbound.id);
      logger.info("waha.ingest: eco reconhecido depois do insert (corrida com o envio)", {
        organization_id: session.organization_id,
        external_id: p.id,
      });
      return;
    }
  }

  await markConversation(admin, session.organization_id, conversationId, "outbound", previewFromMessage(p), now);

  // Três desfechos para uma mensagem `fromMe` que NÃO é eco:
  const ehEco = await ehEcoDeEnvioNosso(admin, session.organization_id, conversationId, p);
  let comandoAplicado: typeof comando = null;
  if (!ehEco) {
    let revogar = true;
    // C-076: o interruptor é do agente que atende ESTA conversa
    // (`ai_agents.config.aceita_comandos_celular`, ligado na
    const aceita = await agenteAceitaComandoDeCelular(admin, session.organization_id, conversationId);
    comandoAplicado = aceita ? comando : null;
    if (comandoAplicado === "off") {
      await pausarIaDuravelmente(admin, {
        organizationId: session.organization_id,
        conversationId,
        canal: "waha",
        motivo: MOTIVO_COMANDO_OFF,
        avisar: avisarPausaNaoGravada,
      });
    } else if (comandoAplicado === "on") {
      const devolucao = await devolverAtendimentoAoAgente(
        {
          supabase: admin,
          organizationId: session.organization_id,
          actor: { type: "webhook_source", id: session.id },
          requestId,
        },
        { conversationId },
      );
      if (!devolucao.ok) {
        // O `#on` fica VISÍVEL no chat: é o único sinal de que o atendente
        // precisa repetir (ou devolver pela tela).
        revogar = false;
        logger.warn("waha.ingest: #on do celular nao devolveu o atendimento ao agente", {
          organization_id: session.organization_id,
          conversation_id: conversationId,
          erro: devolucao.erro,
          detalhe: devolucao.detalhe,
        });
      }
    } else {
      // #534: o aviso é o que impede a falha da pausa de virar um `false` mudo.
      await pausarIaPorAtendimentoManual(admin, {
        organizationId: session.organization_id,
        conversationId,
        canal: "waha",
        duravel: aceita,
        avisar: avisarPausaNaoGravada,
      });
    }
    // O comando não é fala de atendimento: esconde do cliente depois de aplicar.
    if (comandoAplicado && revogar) await revogarComando(session, chatId, p.id);
  }

  // Depois da guarda de eco, e SÓ para o que não é eco: o eco é o envio do
  // PRÓPRIO CRM (composer, IA, regra), cuja conversa não nasceu nesta fala do …
  if (!ehEco) {
    await nascerLeadDaConversaPeloCelular(admin, session, contactId, conversationId);
  }

  await audit({
    action: "message.sent",
    organizationId: session.organization_id,
    resourceType: "message",
    requestId,
    metadata: {
      conversation_id: conversationId,
      type: p.type,
      external_id: p.id,
      from_user_phone: true,
      ...(comandoAplicado ? { control_command: comandoAplicado } : {}),
    },
  });

  if (insertedOutbound?.id && mediaUrlOf(p)) {
    admin
      .rpc("emit_event" as never, {
        p_event_type: "media.persist_requested",
        p_entity_kind: "message",
        p_entity_id: insertedOutbound.id,
        p_payload: { message_id: insertedOutbound.id, conversation_id: conversationId },
        p_metadata: { source: "waha_webhook", request_id: requestId },
        p_organization_id: session.organization_id,
      } as never)
      .then(({ error }) => {
        if (error) console.error("[waha.ingest] emit media.persist_requested failed", error.message);
      });
  }
}

/**
 * O aviso de entrega do WhatsApp só faz o status ANDAR PARA A FRENTE
 * (`sending < sent < delivered < read`), com a mesma régua do canal Zernio …
 */
async function handleAck(admin: Admin, session: Session, p: WahaPayload): Promise<void> {
  if (!p.id) return;
  const ack = p.ack ?? 0;
  const now = new Date().toISOString();

  // O ack do WAHA 2026.x vem como `{fromMe}_{chatId}_{bareId}`. O NOWEB grava
  // `external_id` = bareId (id interno), o WEBJS grava o `_serialized` completo. …
  const bare = bareWaMessageId(p.id);
  const candidates = bare === p.id ? [p.id] : [p.id, bare];

  if (ack < 0) {
    await marcarAckDeErro(admin, session, candidates, now);
    return;
  }

  // ack 0 (pendente) e ausente não mudam o status: `ackToStatus` devolve null.
  const status = ackToStatus(ack);
  if (status === null) return;

  // Estados que ainda estão ANTES do novo na ordem. `failed` também pode
  // avançar para entregue/lida:
  const antes =
    status === "read" ? ["sending", "sent", "delivered", "failed"]
    : status === "delivered" ? ["sending", "sent", "failed"]
    : ["sending"];
  const { error } = await admin
    .from("messages")
    .update({ ack, status })
    .eq("organization_id", session.organization_id)
    .in("external_id", candidates)
    .in("status", antes);
  if (error) {
    logger.warn("waha.ingest: aviso de entrega não gravado", { detail: error.message });
  }

  // Ordem das horas: entregue antes de lido. "Lido sem entregue antes" carimba
  // as duas com o mesmo `now`, como o Zernio. Cada coluna só recebe a primeira.
  if (ack >= 2) await carimbarUmaVez(admin, session, candidates, "delivered_at", now);
  if (ack >= 3) await carimbarUmaVez(admin, session, candidates, "read_at", now);
}

async function carimbarUmaVez(
  admin: Admin,
  session: Session,
  candidates: string[],
  coluna: "delivered_at" | "read_at",
  quando: string,
): Promise<void> {
  // Só carimbar depois de a linha avançar: se o UPDATE de status falhou, uma
  // linha ainda `failed` não ganha hora de entrega sem mudar seu estado.
  const { error } = await admin
    .from("messages")
    .update({ [coluna]: quando })
    .eq("organization_id", session.organization_id)
    .in("external_id", candidates)
    .neq("status", "failed")
    .is(coluna, null);
  if (error) {
    logger.warn("waha.ingest: hora do aviso não gravada", { detail: error.message, coluna });
  }
}

/**
 * ack = -1: o WhatsApp recusou a mensagem DEPOIS de o transporte tê-la aceitado.
 * Só vale para o que nunca foi confirmado como entregue (`sending`/`sent`);
 */
async function marcarAckDeErro(
  admin: Admin,
  session: Session,
  candidates: string[],
  now: string,
): Promise<void> {
  const frase = fraseDaFalhaDeCanal("ack_error");
  const { data, error } = await admin
    .from("messages")
    .update({
      ack: -1,
      status: "failed",
      error_code: "ack_error",
      error_message: frase,
      updated_at: now,
    })
    .eq("organization_id", session.organization_id)
    .in("external_id", candidates)
    .in("status", ["sending", "sent"])
    .select("id, conversation_id, contact_id, sent_via, contacts:contact_id(phone_number)");
  if (error) {
    logger.warn("waha.ingest: aviso de erro não gravado", { detail: error.message });
    return;
  }
  // Só as linhas que ESTE aviso marcou: emitir por linha que não casou seria
  // evento de uma falha que não aconteceu aqui.
  const linhas = (data ?? []) as unknown as Array<{
    id: string;
    conversation_id: string | null;
    contact_id: string | null;
    sent_via: string | null;
    contacts: EmbedDoContato;
  }>;
  for (const linha of linhas) {
    await emitirFalhaDeEntrega(admin, {
      organizationId: session.organization_id,
      source: "waha-ack-webhook",
      falha: {
        message_id: linha.id,
        conversation_id: linha.conversation_id,
        contact_id: linha.contact_id,
        contact: telefoneDoEmbed(linha.contacts),
        sent_via: linha.sent_via,
        erro: { codigo: "ack_error", titulo: frase },
      },
    });
  }
}

/**
 * O controle de ritmo já não põe teto de aquecimento neste número? Lê os knobs
 * da conexão e aplica `numeroJaAquecido`.
 */
async function aquecimentoTerminou(admin: Admin, session: Session): Promise<boolean> {
  const { data, error } = await admin
    .from("channel_knobs")
    .select("number_activated_at, warmup_daily_caps")
    .eq("organization_id", session.organization_id)
    .eq("channel_session_id", session.id)
    .maybeSingle();
  if (error) {
    logger.warn("waha.ingest: não li os knobs para concluir o aquecimento", {
      detail: error.message,
    });
    return false;
  }
  return numeroJaAquecido(data);
}

interface SessionStatusRow extends Session {
  is_warmup_complete: boolean | null;
  warmup_started_at: string | null;
}

async function handleSessionStatus(
  admin: Admin,
  session: SessionStatusRow,
  p: WahaPayload,
): Promise<void> {
  const status = (p.status ?? "").toUpperCase() || null;
  if (!status) return;
  const allowed = new Set(["STARTING", "SCAN_QR_CODE", "WORKING", "STOPPED", "FAILED"]);
  if (!allowed.has(status)) return;
  const now = new Date().toISOString();

  // A leitura já existia, mas vinha depois do UPDATE e servia só para o apelido.
  // Ela é que decide os dois ramos novos:
  const { data: linha, error: erroDaLeitura } = await admin
    .from("channel_sessions")
    .select("display_name, phone_number")
    .eq("organization_id", session.organization_id)
    .eq("id", session.id)
    .maybeSingle();
  const numero =
    erroDaLeitura || !linha || !("phone_number" in linha)
      ? undefined
      : (linha.phone_number as string | null);
  const apelido =
    (linha?.display_name as string | null | undefined) ??
    (linha?.phone_number as string | null | undefined) ??
    "no name";

  if (numero === null && status === "FAILED") {
    // O QR expirou sem parear. Arquivar em vez de gravar: a linha sai do
    // contador do plano, sai da faixa, não vira `FAILED` na tela — e o descarte …
    const desfecho = await descartarSessaoQueNuncaPareou(admin, {
      id: session.id,
      organization_id: session.organization_id,
      status,
      phone_number: numero,
    });
    if (desfecho === "arquivada") {
      logger.info("waha.ingest: sessão que nunca pareou foi arquivada ao expirar", {
        channel_session_id: session.id,
        organization_id: session.organization_id,
        status,
      });
      return;
    }
    // `em_execucao` (reserva viva) ou `preservada`: o evento segue o caminho de
    // sempre, que ainda assim não abre aviso — sessão sem número não avisa.
  }

  const update: Record<string, unknown> = { status, last_status_change_at: now };
  if (status === "WORKING" && !session.is_warmup_complete) {
    if (!session.warmup_started_at) {
      // O escritor que a spec 03 descreveu e nunca foi implementado (#2432):
      update.warmup_started_at = now;
    }
    // O FIM não é "a próxima WORKING": essa chega na primeira reconexão ou no
    // primeiro restart do WAHA, às vezes no mesmo minuto, e marcaria aquecido um …
    if (await aquecimentoTerminou(admin, session)) update.warmup_completed_at = now;
  }
  const atualizar = admin.from("channel_sessions").update(update)
    .eq("organization_id", session.organization_id).eq("id", session.id);
  if (numero === null && status === "FAILED") {
    // O descarte pode ter perdido a corrida para o pareamento. O fallback
    // também não pode sobrescrever WORKING/número novo com o FAILED antigo.
    const { data: atualizadas, error } = await atualizar
      .is("phone_number", null).is("archived_at", null).neq("status", "WORKING").select("id");
    if (error || !atualizadas || atualizadas.length !== 1) return;
  } else {
    await atualizar;
  }

  // Até aqui esta função gravava o estado numa coluna e não contava a ninguém.
  // Foi assim que uma desconexão real passou horas despercebida:
  await sincronizarSaudeDaConexao(
    admin,
    { id: session.id, organization_id: session.organization_id, status, phone_number: numero },
    // Veio do próprio transporte: se ele conseguiu nos contar, está alcançável.
    { reachable: true, status, detail: null },
    apelido,
  );
}

/**
 * As formas em que a linha da mensagem ORIGINAL (a editada ou apagada) pode ter
 * sido gravada em `messages.external_id`.
 */
function formasDaMensagemOriginal(
  idDoEvento: string,
  chat: string,
  fromMe: boolean | null | undefined,
): string[] {
  const bare = bareWaMessageId(idDoEvento);
  const prefixo = fromMe ? "true" : "false";
  // `idDoEvento` entra como veio (para o engine que já manda o composto), `bare`
  // cobre o envio nosso, e a composta cobre a mensagem recebida.
  const composta = chat ? `${prefixo}_${chat}_${bare}` : null;
  return [
    ...new Set([idDoEvento, bare, ...(composta ? [composta] : [])].filter((f) => f.length > 0)),
  ];
}

/** O autor editou a mensagem no aplicativo. */
async function handleMessageEdited(
  admin: Admin,
  session: Session,
  p: WahaPayload,
): Promise<void> {
  if (!p.editedMessageId) return;
  const corpo = typeof p.body === "string" ? p.body : null;
  if (corpo === null) return;

  await admin
    .from("messages")
    .update({ body: corpo, edited_at: new Date().toISOString() })
    .eq("organization_id", session.organization_id)
    .in("external_id", formasDaMensagemOriginal(p.editedMessageId, p.from ?? "", p.fromMe));
}

/** O autor apagou a mensagem ("apagar para todos"). */
async function handleMessageRevoked(
  admin: Admin,
  session: Session,
  p: WahaPayload,
  requestId: string,
): Promise<void> {
  if (!p.revokedMessageId) return;

  // Forma de WAMessageRevokedBody / session.noweb.core.ts do WAHA; nenhum payload real de revoked medido nesta instalação.
  // O chat vem em `after` (a protocolMessage de quem apagou), não no topo; o topo fica primeiro para não regredir num engine que mande flat.
  const depois =
    (p as { after?: { from?: unknown; fromMe?: unknown; id?: unknown } | null }).after ?? null;
  const chat =
    (typeof p.from === "string" && p.from) ||
    (typeof depois?.from === "string" ? depois.from : "") ||
    (typeof depois?.id === "string" ? (chatIdFromWaMessageId(depois.id) ?? "") : "");
  const fromMe =
    typeof p.fromMe === "boolean"
      ? p.fromMe
      : typeof depois?.fromMe === "boolean"
        ? depois.fromMe
        : undefined;

  const { data: apagadas, error: erroDoCarimbo } = await admin
    .from("messages")
    .update({ revoked_at: new Date().toISOString() })
    .eq("organization_id", session.organization_id)
    .in("external_id", formasDaMensagemOriginal(p.revokedMessageId, chat, fromMe))
    // Só a linha que AINDA não estava apagada. O WAHA ecoa o que o próprio
    // número faz: apagar pela tela do CRM carimba a linha na rota (e audita
    // `message.revoked`, com o ator) e, depois, o eco `message.revoked` chega
    // aqui. Sem este filtro o eco recarimbava a hora e gravava uma segunda
    // trilha dizendo que alguém apagou pelo celular — numa tabela append-only.
    // Pelo mesmo filtro, a reentrega do mesmo evento não duplica a trilha.
    .is("revoked_at", null)
    .select("id, conversation_id, direction, external_id, sent_at");
  if (erroDoCarimbo) {
    // Sem este ramo o evento "some" em silêncio e a mensagem apagada segue
    // legível como se ninguém tivesse apagado — o modo de falha que este arquivo …
    logger.warn("[waha] message.revoked não carimbou a linha", {
      request_id: requestId,
      error: erroDoCarimbo.message,
    });
    return;
  }
  // Uma trilha por linha carimbada AGORA: `direction` diz quem apagou (recebida
  // é o contato;
  for (const linha of apagadas ?? []) {
    await audit({
      action: "message.revoked_in_channel",
      organizationId: session.organization_id,
      resourceType: "message",
      resourceId: linha.id,
      requestId,
      metadata: {
        conversation_id: linha.conversation_id,
        direction: linha.direction,
        external_id: linha.external_id,
        conteudo_preservado: true,
      },
    });

    // A PRÉVIA DA LISTA NÃO PODE DENUNCIAR O QUE O CONTATO APAGOU (#4500).
    if (linha.direction === "inbound") {
      const { error: erroDaPrevia } = await admin
        .from("conversations")
        .update({ last_message_preview: PREVIA_DA_APAGADA_PELO_CONTATO })
        .eq("id", linha.conversation_id)
        .eq("organization_id", session.organization_id)
        .lte("last_message_at", linha.sent_at);
      if (erroDaPrevia) {
        // Não derruba o webhook: a linha já está carimbada, e o provedor
        // reentregaria o evento inteiro sem consertar a prévia.
        logger.warn("[waha] a prévia da conversa não acompanhou o apagamento", {
          request_id: requestId,
          conversation_id: linha.conversation_id,
          error: erroDaPrevia.message,
        });
      }
    }
  }
}

/** Quem REAGIU — a chave que a remoção usa para apagar SÓ o gesto deste autor. */
function autorDaReacao(p: WahaPayload): string | null {
  // Em GRUPO o autor vem no `participant` (a mesma doutrina de
  // `remetenteDoGrupo`:
  if (p.fromMe === true) return "me";
  return primeiroTexto(p.participant, p.from);
}

/** `message.reaction` — a reação vira linha LIGADA ao alvo, e nada mais (#2797). */
async function handleReaction(admin: Admin, session: Session, p: WahaPayload): Promise<void> {
  const miolo = objetoSimples(p.reaction);
  const alvoId = textoNaoVazio(miolo?.messageId);
  const externalId = textoNaoVazio(p.id);
  const autor = autorDaReacao(p);
  if (!externalId || !alvoId || !autor) {
    // Sem alvo não há o que ligar — descarte visível, nunca linha cega.
    logger.warn("waha.ingest: reação sem id de alvo ou sem autor — descartada", {
      organization_id: session.organization_id,
      external_id: externalId,
      alvo: alvoId,
    });
    return;
  }

  // O chat do alvo, para montar as formas em que o `external_id` dele pode
  // estar gravado:
  const chat = p.to ?? chatIdFromWaMessageId(externalId) ?? p.from ?? "";
  const cauda = bareWaMessageId(alvoId);
  const desfecho = await gravarReacaoDeMensagem(admin as unknown as SupabaseClient, {
    organizationId: session.organization_id,
    channelSessionId: session.id,
    externalId,
    alvoExternalId: alvoId,
    candidatosDoAlvo: wahaEchoExternalIds(alvoId, chat),
    // Mesmo teto da resolução da citada: abaixo de 16 caracteres o LIKE
    // casaria outra mensagem por coincidência em vez de achar esta.
    sufixoDoAlvo: cauda.length >= 16 ? `_${cauda}` : null,
    // `text` vazio é a REMOÇÃO do gesto — o caso que apaga a linha anterior.
    emoji: typeof miolo?.text === "string" ? miolo.text.trim() : null,
    author: autor,
    direction: p.fromMe === true ? "outbound" : "inbound",
    sentAt: dataDoTimestamp(p.timestamp, new Date().toISOString()),
    sentVia: "external_device",
    canal: "waha",
  });

  if (desfecho.status === "falha") {
    lancarFalhaDeIngestao("messages.insert reaction", {
      // `?? undefined` porque `ErroDoBanco.code` é opcional e não-anulável —
      // `null` não compila no slot, e o `?? ""` de lá trataria igual.
      code: desfecho.codigo ?? undefined,
      message: desfecho.motivo,
    });
  }
}

/**
 * Roteador único de eventos WAHA. Os dois route handlers convergem aqui após
 * resolver a sessão e validar HMAC.
 */
export async function dispatchWahaEvent(
  admin: Admin,
  session: SessionStatusRow,
  envelope: WahaEnvelope,
  requestId: string,
): Promise<void> {
  const eventType = envelope.event ?? "unknown";
  const payload: WahaPayload = envelope.payload ?? {};

  if (eventType === "message" || eventType === "message.any") {
    if (payload.fromMe) {
      await handleOutboundFromUserPhone(admin, session, payload, requestId);
    } else {
      await handleInbound(admin, session, payload, requestId);
    }
  } else if (eventType === "message.ack") {
    await handleAck(admin, session, payload);
  } else if (eventType === "message.edited") {
    await handleMessageEdited(admin, session, payload);
  } else if (eventType === "message.revoked") {
    await handleMessageRevoked(admin, session, payload, requestId);
  } else if (eventType === "message.reaction") {
    await handleReaction(admin, session, payload);
  } else if (eventType === "session.status" || eventType === "state.change") {
    await handleSessionStatus(admin, session, payload);
  }
}
