import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { PAPEL_MINIMO_DA_CENTRAL } from "@/lib/ai/inbox-destino";
import { marcaDaSaida } from "@/lib/branding/saida";
import { canalDoEventoDesativado } from "@/lib/channels/desativado";
import { createAdminClient } from "@/lib/supabase/admin";
import { NOTIFY_KINDS } from "./kinds";
import { corpoDoAvisoDeMensagem, montarPayloadDeInbound, truncar } from "./push_payload";
import {
  enviarPushAoUsuario,
  enviarPushAQuemVeAConversa,
  enviarPushDaEtapaAQuemVeONegocio,
  enviarPushDaOrg,
} from "./web_push";
import { carregarDestinatariosDaMensagem, type DestinatariosDaMensagem } from "./destinatarios-da-mensagem";
import { logger } from "@/lib/logger";
import { vapidPronto } from "./vapid";
import { organizacaoDoPush, pushDoAvisoDaCentral } from "./push-dos-avisos";
import {
  escopoDeQuemRecebe,
  ganhosDeHoje,
  inicioDoDia,
  linhaDoDia,
  tituloComValor,
  valorDoNegocio,
} from "./push-de-venda";
import { traduzir } from "@/lib/i18n/dicionario";
import type { PushPayload } from "./push_payload";
import { rotuloDoContato, SEM_NOME } from "@/lib/contacts/rotulo-do-contato";

export const WEB_PUSH_INBOUND_KEY = "web-push-inbound.v1";

/** Corpo do aviso de mensagem a partir do evento (`body_preview` + `type`). */
function bodyOfEvent(row: EventRow): { body: string; corpoSemPrevia: string } {
  const previewLocal = typeof row.payload.body_preview === "string" ? row.payload.body_preview : null;
  const type = typeof row.payload.type === "string" ? row.payload.type : "text";
  return corpoDoAvisoDeMensagem(type, previewLocal);
}

async function handleInbound(row: EventRow): Promise<HandlerResult> {
  // Canal DESATIVADO (#2329): a lei do #2318 vale nos dois sentidos — o canal
  // desligado não acorda a IA e também não enche o bolso de quem está de …
  if (await canalDoEventoDesativado(createAdminClient(), row.organization_id, row.payload)) {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "canal_desativado" };
  }
  const conversationId =
    (typeof row.payload.conversation_id === "string" ? row.payload.conversation_id : null) ?? null;
  // Sem conversa não há como saber quem pode vê-la: ninguém recebe.
  if (!conversationId) {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_conversa" };
  }
  const contactId = typeof row.payload.contact_id === "string" ? row.payload.contact_id : null;
  // Decidido antes de montar o payload: conversa que a IA conduz não avisa a
  // ninguém, e então nem nome nem foto do contato precisam ser lidos.
  const destination = await recipientsOfInbound(row.organization_id, conversationId, contactId);
  if (destination.tipo === "ninguem") {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "ia_conduz" };
  }
  const { body, corpoSemPrevia: bodyWithoutPreview } = bodyOfEvent(row);

  const brand = await marcaDaSaida(row.organization_id, { semMemo: true });
  let contactName: string | null = null;
  let icon: string | null = null;
  if (contactId) {
    const admin = createAdminClient();
    const { data } = await admin
      .from("contacts")
      .select("display_name, name, phone_number, avatar_storage_path, is_anonymized, is_personal")
      .eq("id", contactId)
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    const c = data as {
      display_name?: string | null;
      name?: string | null;
      phone_number?: string | null;
      avatar_storage_path?: string | null;
      is_anonymized?: boolean | null;
      is_personal?: boolean | null;
    } | null;
    // Pessoal não empurra nada no bolso (spec 21, etapa 10, caminho 3): sem push.
    if (c?.is_personal === true) {
      return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "contato_pessoal" };
    }
    // A cadeia CANÔNICA, e não a de dois campos remontada aqui: aquela deixava
    // passar o identificador técnico do WhatsApp — a notificação chegaria à tela …
    const label = rotuloDoContato(c);
    contactName = label === SEM_NOME ? null : label;
    if (c?.avatar_storage_path && !c.is_anonymized) {
      const { data: signed } = await admin.storage
        .from("whatsapp-media")
        .createSignedUrl(c.avatar_storage_path, 300);
      icon = signed?.signedUrl ?? null;
    }
  }
  const payload = montarPayloadDeInbound({
    brand: brand.nome,
    conversationId,
    preview: body,
    contactName,
    icon,
    corpoSemPrevia: bodyWithoutPreview,
  });
  // Quem DEVE ser avisado (`destino`) nunca alarga quem PODE ver: nome e prévia
  // só saem para quem a RLS de `conversations` deixaria abrir a conversa.
  const onlyUsers = destination.tipo === "restrito" ? destination.userIds : undefined;
  const { sent } = await enviarPushAQuemVeAConversa(row.organization_id, conversationId, payload, onlyUsers);
  const detail = onlyUsers ? `sent:${sent};restrito:${onlyUsers.length}` : `sent:${sent}`;
  return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail };
}

/**
 * Para quem vai o push da mensagem recebida — regra em
 * `./destinatarios-da-mensagem.ts` (responsável + admins, ninguém quando a IA …
 */
async function recipientsOfInbound(
  organizationId: string,
  conversationId: string,
  contactId: string | null,
): Promise<DestinatariosDaMensagem> {
  try {
    const destination = await carregarDestinatariosDaMensagem(
      createAdminClient(),
      organizationId,
      conversationId,
      contactId,
    );
    return destination ?? { tipo: "todos" };
  } catch (err) {
    logger.warn("push_inbound_destinatarios_falhou", {
      organization_id: organizationId,
      conversation_id: conversationId,
      detail: err instanceof Error ? err.message : String(err),
    });
    return { tipo: "todos" };
  }
}

/**
 * `message.group_received` — MESMO payload de `message.received` (a
 * conversa é a do GRUPO ligado, o "contato" é o placeholder de …
 */
async function handleGroupInbound(row: EventRow): Promise<HandlerResult> {
  // Canal DESATIVADO (#2329): a mesma régua de `handleInbound` — a inbox
  // esconde o grupo do canal pausado também, e o payload é o mesmo.
  if (await canalDoEventoDesativado(createAdminClient(), row.organization_id, row.payload)) {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "canal_desativado" };
  }
  const conversationId = typeof row.payload.conversation_id === "string" ? row.payload.conversation_id : null;
  if (!conversationId) {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_conversa" };
  }
  const { body, corpoSemPrevia: bodyWithoutPreview } = bodyOfEvent(row);
  const { idioma: language } = await organizacaoDoPush(createAdminClient(), row.organization_id);

  const payload: PushPayload = {
    title: traduzir("New message in the group", language),
    body,
    corpoSemPrevia: bodyWithoutPreview,
    tag: `${NOTIFY_KINDS.message_inbound.tagPrefix}:${conversationId}`,
    href: `/app/inbox?id=${conversationId}`,
    tipo: "message",
  };
  const { sent } = await enviarPushAQuemVeAConversa(row.organization_id, conversationId, payload);
  return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${sent}` };
}

/** Os avisos da Central que pedem gente — ver `./push-dos-avisos.ts`. */
async function handleNoticeThatRequestsPeople(row: EventRow): Promise<HandlerResult> {
  const id = typeof row.payload.item_id === "string" ? row.payload.item_id : row.entity_id;
  if (!id) return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_alvo" };
  const notice = await pushDoAvisoDaCentral(createAdminClient(), row.organization_id, id);
  if (notice === null) {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "aviso_fora_do_celular" };
  }
  // A etapa que avisa não tem um texto só: o valor e a soma do dia vão a quem
  // VÊ o negócio, e a frase fixa a quem não vê (`./web_push.ts`, #3981).
  if (notice.etapa) {
    const { sent } = await enviarPushDaEtapaAQuemVeONegocio(
      row.organization_id,
      notice.etapa.leadId,
      { ampla: notice.payload, daCarteira: notice.etapa.daCarteira, semValor: notice.etapa.semValor },
      notice.para.papelMinimo ?? PAPEL_MINIMO_DA_CENTRAL,
    );
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${sent}` };
  }
  const { sent } = await enviarPushDaOrg(row.organization_id, notice.payload, notice.para);
  // O responsável da passagem sem celular inscrito: o aviso volta ao time, porque
  // uma passagem que não chega a ninguém deixa o cliente esperando sem ninguém saber.
  if (sent === 0 && notice.seNinguemRecebeu) {
    const ofTime = await enviarPushDaOrg(row.organization_id, notice.payload, notice.seNinguemRecebeu);
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${ofTime.sent}` };
  }
  return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${sent}` };
}

async function leadBits(organizationId: string, leadId: string): Promise<{
  title: string;
  ownerUserId: string | null;
  pipelineId: string | null;
  valor: ReturnType<typeof valorDoNegocio>;
}> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("crm_leads")
    .select("title, owner_user_id, pipeline_id, value_cents, currency")
    .eq("id", leadId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const row = data as {
    title?: string | null;
    owner_user_id?: string | null;
    pipeline_id?: string | null;
    value_cents?: number | null;
    currency?: string | null;
  } | null;
  return {
    title: row?.title?.trim() || "Lead",
    ownerUserId: row?.owner_user_id ?? null,
    pipelineId: row?.pipeline_id ?? null,
    valor: valorDoNegocio(row),
  };
}

function hrefOfLead(pipelineId: string | null): string {
  return pipelineId ? `/app/pipelines/${pipelineId}` : "/app/kanban";
}

async function sendToUser(
  organizationId: string,
  userId: string | null,
  payload: PushPayload,
): Promise<HandlerResult> {
  if (!userId) {
    return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_destinatario" };
  }
  const { sent } = await enviarPushAoUsuario(organizationId, userId, payload);
  return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${sent}` };
}

export const webPushInboundHandler: EventHandler = {
  key: WEB_PUSH_INBOUND_KEY,
  naOrgParada: "pula",
  events: [
    "message.received",
    "message.group_received",
    "lead.assigned",
    "lead.won",
    "lead.lost",
    "user.mentioned",
    // Os avisos que pedem gente (migration 0442) — ver `./push-dos-avisos.ts`.
    "central.aviso_criado",
  ],
  async handle(row): Promise<HandlerResult> {
    if (!vapidPronto()) {
      return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "vapid_ausente" };
    }
    if (row.event_type === "message.received") return handleInbound(row);
    if (row.event_type === "message.group_received") return handleGroupInbound(row);
    if (row.event_type === "central.aviso_criado") return handleNoticeThatRequestsPeople(row);

    // Os títulos saem no idioma da ORGANIZAÇÃO: ninguém está logado quando o
    // push sai. O fuso diz onde começa o "hoje" da soma dos ganhos.
    const { idioma: language, fuso: timezone, visibilidade: visibility } = await organizacaoDoPush(createAdminClient(), row.organization_id);

    if (row.event_type === "user.mentioned") {
      const toUserId = typeof row.payload.to_user_id === "string" ? row.payload.to_user_id : null;
      const conversationId =
        typeof row.payload.conversation_id === "string" ? row.payload.conversation_id : null;
      if (!toUserId) {
        return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_destinatario" };
      }
      // Sem conversa não há como saber se o mencionado pode vê-la: ninguém recebe.
      if (!conversationId) {
        return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_conversa" };
      }
      const title = traduzir("You were mentioned", language);
      const preview = typeof row.payload.body_preview === "string" ? row.payload.body_preview : title;
      // Mencionado que não pode ver a conversa não recebe aviso nenhum — nem sem
      // prévia: tag e link já apontam a conversa.
      const { sent } = await enviarPushAQuemVeAConversa(
        row.organization_id,
        conversationId,
        // Sem corpo sem prévia: o texto da nota é conteúdo.
        {
          title: title,
          body: truncar(preview),
          tag: `${NOTIFY_KINDS.mention.tagPrefix}:${conversationId}`,
          href: `/app/inbox/${conversationId}`,
          tipo: "mention",
        },
        [toUserId],
      );
      return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${sent}` };
    }

    const leadId =
      (typeof row.payload.lead_id === "string" ? row.payload.lead_id : null) ??
      (typeof row.entity_id === "string" ? row.entity_id : null);
    if (!leadId) {
      return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "skipped", detail: "sem_lead" };
    }
    const lead = await leadBits(row.organization_id, leadId);
    const href = hrefOfLead(lead.pipelineId);

    if (row.event_type === "lead.assigned") {
      const toUserId = typeof row.payload.to_user_id === "string" ? row.payload.to_user_id : lead.ownerUserId;
      return sendToUser(row.organization_id, toUserId, {
        title: traduzir("Lead assigned to you", language),
        body: truncar(lead.title),
        corpoSemPrevia: truncar(lead.title),
        tag: `${NOTIFY_KINDS.lead_assigned.tagPrefix}:${leadId}`,
        href,
        tipo: "lead_assigned",
      });
    }
    if (row.event_type === "lead.won") {
      // O valor do negócio no título e, no corpo, ao lado de quem ganhou,
      // quantos ganhos o dia já tem e a soma deles na mesma moeda …
      const currency = lead.valor?.moeda ?? null;
      const admin = createAdminClient();
      const since = inicioDoDia(new Date(), timezone);
      const title = truncar(tituloComValor(traduzir("Lead won", language), lead.valor));
      const bodyLocal = (day: string | null) => truncar(day ? `${lead.title} · ${day}` : lead.title);
      const bodyWithoutPreview = truncar(lead.title);
      const tag = `${NOTIFY_KINDS.lead_won.tagPrefix}:${leadId}`;

      const dayOfManagement = linhaDoDia(
        traduzir("Won today: {quantidade}", language),
        await ganhosDeHoje(admin, row.organization_id, currency, since, null),
        currency,
      );
      const ofManagement = await enviarPushDaOrg(
        row.organization_id,
        { title: title, body: bodyLocal(dayOfManagement), corpoSemPrevia: bodyWithoutPreview, tag, href, tipo: "lead_won" },
        { papelMinimo: "manager", excetoUsuario: lead.ownerUserId ?? undefined },
      );

      // Negócio sem dono: não há a quem mandar o texto do dono — a gestão já
      // recebeu, e é ela quem enxerga (e atende) o negócio sem responsável.
      if (!lead.ownerUserId) {
        return { consumer_key: WEB_PUSH_INBOUND_KEY, status: "ok", detail: `sent:${ofManagement.sent}` };
      }
      const dayOfOwner = linhaDoDia(
        traduzir("Won today: {quantidade}", language),
        await ganhosDeHoje(
          admin,
          row.organization_id,
          currency,
          since,
          await escopoDeQuemRecebe(admin, row.organization_id, lead.ownerUserId, visibility),
        ),
        currency,
      );
      const ofOwner = await enviarPushAoUsuario(row.organization_id, lead.ownerUserId, {
        title: title,
        body: bodyLocal(dayOfOwner),
        corpoSemPrevia: bodyWithoutPreview,
        tag,
        href,
        tipo: "lead_won",
      });
      return {
        consumer_key: WEB_PUSH_INBOUND_KEY,
        status: "ok",
        detail: `sent:${ofManagement.sent + ofOwner.sent};gestao:${ofManagement.sent}`,
      };
    }
    return sendToUser(row.organization_id, lead.ownerUserId, {
      title: traduzir("Lead lost", language),
      body: truncar(lead.title),
      corpoSemPrevia: truncar(lead.title),
      tag: `${NOTIFY_KINDS.lead_lost.tagPrefix}:${leadId}`,
      href,
      tipo: "lead_lost",
    });
  },
};
