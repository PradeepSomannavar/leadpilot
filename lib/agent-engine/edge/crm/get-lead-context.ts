
import type { Queryable } from '../../queue/queue';
import type { CrmEdgeConfig } from './mcp-client';
import { deriveLgpdFromContact, type LgpdInput } from '../../guardrails/lgpd/legal-basis';
import { isoLocalComOffset } from '@/lib/tempo/agora';
import { logger } from '@/lib/logger';
import { nomeDoContato } from '@/lib/contacts/rotulo-do-contato';
import { lerRemetenteDeGrupo } from '@/lib/messaging/remetente-de-grupo';


import { primeiroNomeDeQuemEnviou } from '@/lib/inbox/nome-no-balao';
import { frameMediaBody, INICIO_DA_MOLDURA_DE_MIDIA, MARCADOR_IMAGEM_NAO_VISTA } from './moldura-de-midia';


import { countPayloadTokens } from '@/lib/ai/estimativa-de-tokens';
export { CHARS_PER_TOKEN, countPayloadTokens } from '@/lib/ai/estimativa-de-tokens';


export interface LeadContextKnobs {

  historyLimit: number;

  maxTokens: number;

  verImagens?: boolean;
}


export interface LeadContextMessage {
  direction: 'inbound' | 'outbound';

  body: string;

  sender?: { name: string | null; phone: string | null };

  sent_at: string;

  type?: string;
  media_storage_path?: string | null;
  media_mime?: string | null;
}


export interface UltimaDecisaoHumana {
  action: string;
  decision: 'approved' | 'dismissed';
  at: string;
}


export interface UltimaProposta {
  status: string;
  total_cents: number;
  decision_reason: string | null;
  numero: number | null;
  ano: number | null;
}


export interface LeadContext {

  lead_id: string;

  contact_id?: string;
  contact: {
    name: string | null;
    phone: string | null;
    email: string | null;
    tags: string[];
    /** contacts.is_blocked lido NESTE turno (fonte da verdade do gate 1). */
    is_blocked: boolean;

    is_personal?: boolean;
  };
  conversation_id: string | null;
  previous_service?: { label: string; outcomes: string[] };

  last_human_decision: UltimaDecisaoHumana | null;

  last_proposal?: UltimaProposta | null;

  messages: LeadContextMessage[];
}

export type LeadContextErrorCode = 'lead_not_found' | 'crm_error' | 'crm_unavailable';

/**
 * Resultado da tool. `ok:false` é a mensagem de ensino pro modelo — pt-br,
 * instrutiva, sem stack e sem credencial.
 */
export type LeadContextResult =
  | { ok: true; context: LeadContext; tokenCount: number; lgpd: LgpdInput }
  | { ok: false; error: { code: LeadContextErrorCode; message: string } };

function teach(code: LeadContextErrorCode, message: string): LeadContextResult {
  return { ok: false, error: { code, message } };
}

interface ContactRow {
  name: string | null;
  display_name: string | null;
  email: string | null;
  phone_number: string | null;
  tags: string[] | null;
  is_blocked: boolean;

  is_personal: boolean;
  source: string | null;
  consent: Record<string, unknown> | null;
  is_anonymized: boolean;
}

interface DecisionRow {
  type: string;
  payload: Record<string, unknown> | null;
  reason: string | null;
  performed_at: string;
}


function forDecision(row: DecisionRow): UltimaDecisaoHumana | null {
  const action =
    typeof row.payload?.next_action === 'string' ? row.payload.next_action.trim() : '';
  if (action === '') return null;
  return {
    action: action,
    decision: row.type === 'next_action_approved' ? 'approved' : 'dismissed',
    at: row.performed_at,
  };
}

interface HistoryRow {
  id?: string;
  direction: 'inbound' | 'outbound';
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_derived_text: string | null;
  sent_at: Date;

  sent_via?: string | null;

  sent_by_user_id?: string | null;

  sent_on_behalf_of_user_id?: string | null;

  metadata: Record<string, unknown> | null;

  fixado?: boolean;
}


const PINNED_MODEL_DAYS = 30;


export function historicoComOModeloFixado(newestRows: HistoryRow[]): HistoryRow[] {
  const inWindow = new Set(newestRows.filter((l) => !l.fixado && l.id).map((l) => l.id));
  return newestRows.filter((l) => !(l.fixado && l.id && inWindow.has(l.id))).reverse();
}


const PERSON_SENT_VIA: ReadonlySet<string> = new Set(['user', 'crm']);


function usefulText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned.length > 0 ? cleaned : null;
}


export function remetenteDaSaida(
  m: Pick<HistoryRow, 'sent_via' | 'sent_by_user_id' | 'sent_on_behalf_of_user_id' | 'metadata'>,
  teamNames: ReadonlyMap<string, string | null> = new Map(),
): { name: string; phone: null } | null {
  const sentVia = m.sent_via ?? null;
  if (sentVia === null) return null;



  const onBehalfOf = m.sent_on_behalf_of_user_id ? m.metadata?.sent_on_behalf : undefined;
  if (onBehalfOf !== null && typeof onBehalfOf === 'object') {
    const name = primeiroNomeDeQuemEnviou((onBehalfOf as Record<string, unknown>).user_name);
    return { name: name !== null ? `Atendente · ${name}` : 'Agent', phone: null };
  }

  if (sentVia === 'ai') {
    const name = usefulText(m.metadata?.ai_actor_name);
    return { name: name !== null ? `IA · ${name}` : 'AI', phone: null };
  }

  if (PERSON_SENT_VIA.has(sentVia)) {
    const name = m.sent_by_user_id
      ? primeiroNomeDeQuemEnviou(teamNames.get(m.sent_by_user_id) ?? null)
      : null;
    return { name: name !== null ? `Atendente · ${name}` : 'Agent', phone: null };
  }


  if (sentVia === 'automation') return { name: 'Automation', phone: null };
  if (sentVia === 'system') return { name: 'System', phone: null };
  if (sentVia === 'external_device') return { name: 'Mobile', phone: null };
  return null;
}


async function historyTeamNames(
  db: Queryable,
  tenantId: string,
  history: HistoryRow[],
): Promise<Map<string, string | null>> {
  const ids = new Set<string>();
  for (const m of history) {
    if (m.direction !== 'outbound' || !m.sent_by_user_id) continue;
    if (!PERSON_SENT_VIA.has(m.sent_via ?? '')) continue;
    ids.add(m.sent_by_user_id);
  }
  if (ids.size === 0) return new Map();
  try {
    const { rows } = await db.query<{ user_id: string; full_name: string | null }>(
      `select n.user_id::text as user_id, n.full_name
         from fn_nomes_dos_membros($1, $2::uuid[]) n`,
      [tenantId, [...ids]],
    );
    return new Map(rows.map((r) => [r.user_id, r.full_name]));
  } catch (err) {
    logger.warn('lead-context: nome de quem enviou não lido — a fala sai sem nome', {
      organizationId: tenantId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return new Map();
  }
}

export async function getLeadContext(
  db: Queryable,
  _cfg: CrmEdgeConfig,
  input: { tenantId: string; leadId: string; conversationId?: string | null; fuso: string },
  knobs: LeadContextKnobs,
): Promise<LeadContextResult> {
  const { rows: contactRows } = await db.query<ContactRow>(
    `select name, display_name, email, phone_number, tags, is_blocked, is_personal, source, consent, is_anonymized
     from contacts where organization_id = $1 and id = $2`,
    [input.tenantId, input.leadId],
  );
  const contact = contactRows[0];
  if (!contact) {
    return teach(
      'lead_not_found',
      'I couldn\'t find that lead in this organization — check the lead before continuing; if the problem persists, ask for a human handoff.',
    );
  }



  const conversationHistoryAndOutcomes = async (): Promise<{
    conversationId: string | null;
    history: HistoryRow[];
    previousOutcomes: Array<{ desfecho: string }>;
  }> => {
    let conversationId = input.conversationId ?? null;
    if (conversationId === null) {
      const { rows } = await db.query<{ id: string }>(
        `select id from conversations
         where organization_id = $1 and contact_id = $2 and is_group = false
         order by last_message_at desc nulls last limit 1`,
        [input.tenantId, input.leadId],
      );
      conversationId = rows[0]?.id ?? null;
    }
    const [history, { rows: previousOutcomes }] = await Promise.all([
      conversationId
        ? db
            .query<HistoryRow>(
              `select * from (
                (select id, direction, type, body, media_url, media_storage_path, media_mime,
                        media_derived_text, sent_at, metadata, sent_via, sent_by_user_id, sent_on_behalf_of_user_id, false as fixado
                 from messages
                 where organization_id = $1 and conversation_id = $2
                   and direction in ('inbound', 'outbound')
                   and exists(select 1 from conversations c where c.organization_id=$1 and c.id=$2
                     and ((messages.direction='inbound' and messages.service_revision=c.service_revision
                       and messages.demanda_id is not distinct from c.current_demanda_id)
                       or (messages.direction='outbound' and messages.sent_at >= c.service_started_at)))
                 order by sent_at desc, id desc
                 limit $3)
                union all
                (select id, direction, type, body, media_url, media_storage_path, media_mime,
                        media_derived_text, sent_at, metadata, sent_via, sent_by_user_id, sent_on_behalf_of_user_id, true as fixado
                 from messages
                 where organization_id = $1 and conversation_id = $2
                   and direction = 'outbound' and type = 'template'
                   and sent_at >= now() - make_interval(days => $4::int)
                 order by sent_at desc, id desc
                 limit 1)
               ) h
               order by sent_at desc, id desc`,
              [input.tenantId, conversationId, knobs.historyLimit, PINNED_MODEL_DAYS],
            )
            .then((r) => historicoComOModeloFixado(r.rows))
        : Promise.resolve<HistoryRow[]>([]),
      db.query<{ desfecho: string }>(
        `select distinct d.desfecho from demandas d join demanda_conversas dc on dc.demanda_id=d.id and dc.organization_id=d.organization_id
         where d.organization_id=$1 and dc.conversation_id=$2 and d.fechada_em is not null limit 5`,
        [input.tenantId, conversationId]),
    ]);
    return { conversationId, history, previousOutcomes };
  };


  const lastDecision = async (): Promise<UltimaDecisaoHumana | null> => {
    const { rows: decisionRows } = await db.query<DecisionRow>(
      `select type, payload, reason, performed_at::text as performed_at
       from crm_lead_activities
       where organization_id = $1
         and contact_id = $2
         and type in ('next_action_approved', 'next_action_dismissed')
       order by performed_at desc, id desc
       limit 1`,
      [input.tenantId, input.leadId],
    );
    return decisionRows[0] ? forDecision(decisionRows[0]) : null;
  };



  const lastProposal = async (): Promise<UltimaProposta | null> => {
    try {
      const { rows: proposalRows } = await db.query<UltimaProposta>(
        `select status, total_cents, decision_reason, numero, ano
           from crm_proposals
          where organization_id = $1 and contact_id = $2
            and status in ('enviada', 'aceita', 'recusada', 'vencida')
          order by created_at desc
          limit 1`,
        [input.tenantId, input.leadId],
      );
      return proposalRows[0] ?? null;
    } catch (err) {
      logger.warn('lead-context: consulta de proposta falhou — contexto segue sem ela', {
        organizationId: input.tenantId,
        erro: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  };

  const [{ conversationId, history, previousOutcomes }, lastHumanDecision, last_proposal] =
    await Promise.all([conversationHistoryAndOutcomes(), lastDecision(), lastProposal()]);



  const teamNames = await historyTeamNames(db, input.tenantId, history);



  const lgpd = deriveLgpdFromContact(
    {
      source: contact.source,
      consent: contact.consent,
      is_anonymized: contact.is_anonymized,
    },
    false,
  );

  const context = fitToBudget(
    {
      previous_service: { label: 'History closed. Previous outcomes aren\'t pending tasks or appointments.', outcomes: previousOutcomes.map((d) => d.desfecho) },


      lead_id: input.leadId,
      contact_id: input.leadId,
      contact: {
        name: nomeDoContato(contact),
        phone: contact.phone_number,
        email: contact.email,
        tags: contact.tags ?? [],
        is_blocked: contact.is_blocked,
        is_personal: contact.is_personal,
      },
      conversation_id: conversationId,
      last_human_decision: lastHumanDecision,
      last_proposal,
    },
    history,
    knobs.maxTokens,
    input.fuso,
    knobs.verImagens ?? true,
    teamNames,
  );
  return { ok: true, context, tokenCount: countPayloadTokens(JSON.stringify(context)), lgpd };
}


export interface CorpoDaMensagemRow {
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_derived_text: string | null;

  direction?: string;
}


export function corpoDaMensagem(m: CorpoDaMensagemRow, verImagens = true): string {


  if (!verImagens && m.type === 'image' && m.direction !== 'outbound') {
    const caption = (m.body ?? '').trim();
    return caption === '' ? MARCADOR_IMAGEM_NAO_VISTA : `${MARCADOR_IMAGEM_NAO_VISTA}
Customer's caption: ${caption}`;
  }
  const hasMedia = Boolean(m.media_storage_path || m.media_url);
  const derived = m.media_derived_text;


  return derived
    ? frameMediaBody(m.type, m.body, derived)
    : (m.body ?? (hasMedia ? `[${m.type}]` : ''));
}


function fitToBudget(
  base: Omit<LeadContext, 'messages'>,
  history: HistoryRow[],
  maxTokens: number,
  timezone: string,
  verImagens = true,
  teamNames: ReadonlyMap<string, string | null> = new Map(),
): LeadContext {
  let messages: LeadContextMessage[] = history.map((m) => {
    const hasMedia = Boolean(m.media_storage_path || m.media_url);


    const body = corpoDaMensagem(m, verImagens);


    const sender =
      m.direction === 'inbound' ? lerRemetenteDeGrupo(m.metadata) : remetenteDaSaida(m, teamNames);
    return {
      direction: m.direction,
      body,


      sent_at: isoLocalComOffset(m.sent_at, timezone),
      ...(sender !== null &&
      (sender.name !== null || sender.phone !== null)
        ? { sender: { name: sender.name, phone: sender.phone } }
        : {}),
      ...(hasMedia ? { type: m.type, media_storage_path: m.media_storage_path, media_mime: m.media_mime } : {}),
    };
  });
  const build = (msgs: LeadContextMessage[]): LeadContext => ({ ...base, messages: msgs });
  const over = (msgs: LeadContextMessage[]): boolean =>
    countPayloadTokens(JSON.stringify(build(msgs))) > maxTokens;



  const pinned = history[0]?.fixado === true;
  while (messages.length > (pinned ? 2 : 1) && over(messages)) {
    messages = pinned ? [messages[0]!, ...messages.slice(2)] : messages.slice(1);
  }
  if (pinned && messages.length === 2 && over(messages)) messages = messages.slice(1);
  while (messages.length === 1 && messages[0]!.body.length > 0 && over(messages)) {
    messages = [{ ...messages[0]!, body: messages[0]!.body.slice(0, Math.floor(messages[0]!.body.length / 2)) }];
  }
  return build(messages);
}




export { frameMediaBody, MARCADOR_IMAGEM_NAO_VISTA };


export function textoDoClienteNaUltimaMensagem(messages: readonly LeadContextMessage[]): string {
  const last = messages.findLast((m) => m.direction === 'inbound');
  if (!last || last.type !== undefined || last.body.startsWith(INICIO_DA_MOLDURA_DE_MIDIA)) return '';
  return last.body;
}


export const __test_fitToBudget = fitToBudget;
