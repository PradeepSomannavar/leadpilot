import type { EventRow, HandlerResult } from '@/lib/event-log/dispatcher';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AvisoDb, PacingDoAviso, TransporteDoAviso } from './aviso-ao-suporte';
import { avisoDeTransferenciaLigado } from '@/lib/schemas/settings';


export const EVENTO_AVISO_HANDOFF = 'ai.handoff_aviso_solicitado';
export const HANDLER_AVISO_HANDOFF = 'escalacao-aviso-handoff.v1';
export const MARCA_EPISODIO_HANDOFF = 'aviso_handoff_episodio';
export const MARCA_SOLICITACAO_HANDOFF = 'aviso_handoff_solicitado';
export const MARCA_ENVIO_HANDOFF = 'aviso_handoff_envio';
export const VALIDADE_AVISO_HANDOFF_MS = 24 * 60 * 60 * 1000;
export const RESERVA_AVISO_HANDOFF_MS = 2 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ResultadoAvisoHandoff = 'enviado' | 'incerto' | 'cancelado';
export interface EstadoEnvioHandoff {
  estado: 'reservado' | ResultadoAvisoHandoff;
  em: string;
  motivo?: string;
}
export interface ContextoAvisoHandoff {
  episodio: string | null;
  emHandoff: boolean;
  contactId: string;
}
export interface AvisoHandoffDeps {
  db: Pick<AvisoDb, 'carregaConfig' | 'carregaCanal' | 'contatoAnonimizado' |
    'destinoEhDaPropriaOrganizacao' | 'registraJidDoAviso'>;
  transporte: TransporteDoAviso;
  pacing: PacingDoAviso;
  clock(): Date;
  urlPublica: string;
  origemDoDreno(): 'worker' | 'request';
  contexto(org: string, conversation: string): Promise<ContextoAvisoHandoff | null>;
  estado(row: EventRow): Promise<EstadoEnvioHandoff | null>;

  transferenciasLigadas(org: string): Promise<boolean>;

  reservar(row: EventRow, inValue: string): Promise<boolean>;
  concluir(row: EventRow, state: EstadoEnvioHandoff): Promise<void>;
}


export function textoDoAvisoHandoff(urlPublic: string, conversationLocal: string): string | null {
  if (!UUID.test(conversationLocal)) return null;
  let originLocal: URL;
  try { originLocal = new URL(urlPublic); } catch { return null; }
  if (originLocal.protocol !== 'https:' || originLocal.username || originLocal.password) return null;
  const link = new URL('/app/inbox', originLocal.origin);
  link.searchParams.set('id', conversationLocal);
  return `A conversation needs a person from the team.

Open conversation: ${link.href}

Reply through the CRM; replying to this notification doesn't reach the customer.`;
}


export function corpoComResultadoHandoff(bodyLocal: string, eventId: string, stateLocal: EstadoEnvioHandoff): string {
  const prefix = `Team notification (${eventId}): `;
  const legacyPrefix = `Aviso à equipe (${eventId}): `;
  const message = stateLocal.estado === 'enviado'
    ? 'accepted by the WhatsApp channel.'
    : stateLocal.estado === 'incerto' || stateLocal.estado === 'reservado'
      ? 'delivery not confirmed; check WhatsApp. There will be no automatic resend.'
      : 'not sent; follow this conversation through the CRM.';
  const rows = bodyLocal.split('\n').filter(
    (rowLocal) => !rowLocal.startsWith(prefix) && !rowLocal.startsWith(legacyPrefix),
  );
  return [...rows, `${prefix}${message}`].join('\n');
}

function reply(status: HandlerResult['status'], detail: string, retryAt?: Date): HandlerResult {
  return { consumer_key: HANDLER_AVISO_HANDOFF, status, detail,
    ...(retryAt ? { retry_at: retryAt.toISOString() } : {}) };
}


export async function aplicaAvisoHandoff(deps: AvisoHandoffDeps, row: EventRow): Promise<HandlerResult> {
  if (row.event_type !== EVENTO_AVISO_HANDOFF) return reply('skipped', 'evento_ignorado');
  const conversationLocal2 = row.entity_id;
  if (row.entity_kind !== 'conversation' || !conversationLocal2 || !UUID.test(conversationLocal2) ||
      !UUID.test(row.id) || typeof row.payload.central_id !== 'string' || !UUID.test(row.payload.central_id)) {
    return reply('skipped', 'evento_invalido');
  }
  const nowLocal = deps.clock();
  const previous = await deps.estado(row);
  if (previous) {
    if (previous.estado === 'reservado' && nowLocal.getTime() - Date.parse(previous.em) < RESERVA_AVISO_HANDOFF_MS) {
      return reply('retry', 'envio_em_andamento', new Date(nowLocal.getTime() + 15_000));
    }
    const final = previous.estado === 'reservado'
      ? { ...previous, estado: 'incerto' as const, motivo: 'tentativa_interrompida' } : previous;
    await deps.concluir(row, final);
    return reply('skipped', `ja_reivindicado:${final.estado}`);
  }
  const cancel = async (reason: string): Promise<HandlerResult> => {
    await deps.concluir(row, { estado: 'cancelado', em: nowLocal.toISOString(), motivo: reason });
    return reply('skipped', reason);
  };
  const created = Date.parse(row.created_at ?? '');
  if (!Number.isFinite(created) || nowLocal.getTime() - created > VALIDADE_AVISO_HANDOFF_MS) return cancel('aviso_expirado');
  if (deps.origemDoDreno() === 'request') return reply('retry', 'aguardando_worker', new Date(nowLocal.getTime() + 15_000));
  const context = await deps.contexto(row.organization_id, conversationLocal2);
  if (!context?.emHandoff || context.episodio !== row.id) return cancel('episodio_encerrado');
  if (await deps.db.contatoAnonimizado(row.organization_id, context.contactId)) return cancel('contato_anonimizado');
  const text = textoDoAvisoHandoff(deps.urlPublica, conversationLocal2);
  if (!text) return cancel('endereco_publico_invalido');
  const config = await deps.db.carregaConfig(row.organization_id);
  if (!config?.ligado || !config.channel_session_id || !config.telefone_destino) return cancel('aviso_desligado');
  const channel = await deps.db.carregaCanal(row.organization_id, config.channel_session_id);
  if (!channel || channel.archived_at || channel.desativado || !channel.aceitaMensagemLivre) return cancel('canal_indisponivel');
  if (channel.status !== 'WORKING') return reply('retry', 'canal_desconectado', new Date(nowLocal.getTime() + 300_000));
  if (await deps.db.destinoEhDaPropriaOrganizacao(row.organization_id, config.telefone_destino)) return cancel('destino_circular');
  if (!(await deps.transporte.configurado(row.organization_id, channel))) return cancel('canal_sem_chave');
  const destination = await deps.transporte.resolveDestino(row.organization_id, channel, config.telefone_destino);
  if (!destination) return cancel('destino_invalido');
  const pacing = await deps.pacing.decide(row.organization_id, channel.id, nowLocal);
  if (!pacing.liberado) return reply('retry', pacing.motivo, pacing.liberaEm);

  const [configCurrent, contextCurrent, transfers] = await Promise.all([
    deps.db.carregaConfig(row.organization_id), deps.contexto(row.organization_id, conversationLocal2),
    deps.transferenciasLigadas(row.organization_id),
  ]);
  if (!transfers) return cancel('desligado_em_transferencias');
  if (!configCurrent?.ligado || configCurrent.channel_session_id !== config.channel_session_id ||
      configCurrent.telefone_destino !== config.telefone_destino) return cancel('configuracao_alterada');
  if (!contextCurrent?.emHandoff || contextCurrent.episodio !== row.id) return cancel('episodio_encerrado');
  if (!(await deps.reservar(row, nowLocal.toISOString()))) return reply('retry', 'reserva_concorrente', new Date(nowLocal.getTime() + 15_000));

  let result: EstadoEnvioHandoff;
  try {
    const send = await deps.transporte.envia(row.organization_id, channel, destination, text);
    result = { estado: send.externalId ? 'enviado' : 'incerto', em: nowLocal.toISOString(),
      motivo: send.externalId ? 'aceito_pelo_canal' : 'sem_recibo_do_canal' };
  } catch {
    result = { estado: 'incerto', em: nowLocal.toISOString(), motivo: 'resultado_do_transporte_incerto' };
  }

  await deps.pacing.registraEnvio(row.organization_id, channel.id, nowLocal);
  await deps.concluir(row, result);
  if (result.estado === 'enviado') await deps.db.registraJidDoAviso(row.organization_id, destination);
  return reply(result.estado === 'enviado' ? 'ok' : 'skipped', result.motivo ?? result.estado);
}
type Admin = SupabaseClient;
type Metadata = Record<string, unknown>;

function readState(metadata: Metadata): EstadoEnvioHandoff | null {
  const value = metadata[MARCA_ENVIO_HANDOFF];
  if (value === undefined || value === null) return null;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const stateLocal2 = value as Record<string, unknown>;
    if (['reservado', 'enviado', 'incerto', 'cancelado'].includes(String(stateLocal2.estado)) &&
        typeof stateLocal2.em === 'string' && Number.isFinite(Date.parse(stateLocal2.em))) {
      return stateLocal2 as unknown as EstadoEnvioHandoff;
    }
  }

  return { estado: 'incerto', em: new Date(0).toISOString(), motivo: 'marca_ilegivel' };
}


export function criarPersistenciaAvisoHandoff(admin: Admin): Pick<AvisoHandoffDeps,
  'contexto' | 'estado' | 'reservar' | 'concluir' | 'transferenciasLigadas'> {
  async function metadataOfEvent(row: EventRow): Promise<Metadata> {
    const { data, error } = await admin.from('event_log').select('metadata')
      .eq('organization_id', row.organization_id).eq('id', row.id)
      .eq('event_type', EVENTO_AVISO_HANDOFF).maybeSingle();
    if (error || !data) throw new Error('aviso_handoff_evento_indisponivel');
    return (data.metadata ?? {}) as Metadata;
  }
  async function recordIfEqual(row: EventRow, previousLocal: Metadata, stateLocal3: EstadoEnvioHandoff): Promise<boolean> {
    const { data, error } = await admin.from('event_log')
      .update({ metadata: { ...previousLocal, [MARCA_ENVIO_HANDOFF]: stateLocal3 } })
      .eq('organization_id', row.organization_id).eq('id', row.id)
      .eq('event_type', EVENTO_AVISO_HANDOFF).eq('metadata', JSON.stringify(previousLocal)).select('id');
    if (error) throw new Error('aviso_handoff_reserva_nao_gravada');
    return (data?.length ?? 0) === 1;
  }
  async function receiptInCentral(row: EventRow): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await admin.from('agent_inbox_items').select('id, body')
        .eq('organization_id', row.organization_id).eq('id', row.payload.central_id)
        .eq('ref_kind', 'conversation').eq('ref_id', row.entity_id).maybeSingle();
      if (error || !data) throw new Error('aviso_handoff_central_indisponivel');


      const current = readState(await metadataOfEvent(row));
      if (!current || current.estado === 'reservado') return;
      const bodyLocal2 = corpoComResultadoHandoff(data.body ?? '', row.id, current);
      if (data.body === bodyLocal2) return;
      let update = admin.from('agent_inbox_items').update({ body: bodyLocal2 })
        .eq('organization_id', row.organization_id).eq('id', data.id)
        .eq('ref_kind', 'conversation').eq('ref_id', row.entity_id);
      update = data.body === null ? update.is('body', null) : update.eq('body', data.body);
      const recording = await update.select('id');
      if (recording.error) throw new Error('aviso_handoff_recibo_nao_gravado');
      if (recording.data?.length === 1) return;
    }
    throw new Error('aviso_handoff_central_concorrente');
  }
  return {
    async contexto(org, conversationLocal3) {
      const { data, error } = await admin.from('conversations')
        .select('contact_id, status, bot_silenced_until, metadata')
        .eq('organization_id', org).eq('id', conversationLocal3).maybeSingle();
      if (error) throw new Error('aviso_handoff_contexto_indisponivel');
      if (!data) return null;
      const silence = data.bot_silenced_until;
      const episode = data.metadata?.[MARCA_EPISODIO_HANDOFF];
      return { contactId: data.contact_id,
        episodio: typeof episode === 'string' ? episode : null,
        emHandoff: !['closed', 'resolved', 'archived'].includes(data.status) &&
          (silence === 'infinity' || (typeof silence === 'string' && Date.parse(silence) > Date.now())),
      };
    },
    async estado(row) { return readState(await metadataOfEvent(row)); },
    async transferenciasLigadas(org) {


      const { data, error } = await admin.from('organizations').select('settings')
        .eq('id', org).maybeSingle();
      if (error || !data) throw new Error('aviso_handoff_opcao_indisponivel');
      return avisoDeTransferenciaLigado((data as { settings?: unknown }).settings);
    },
    async reservar(row, inValueLocal) {
      const previousLocal2 = await metadataOfEvent(row);
      if (readState(previousLocal2)) return false;
      return recordIfEqual(row, previousLocal2, { estado: 'reservado', em: inValueLocal });
    },
    async concluir(row, request) {


      for (let attemptLocal = 0; attemptLocal < 3; attemptLocal++) {
        const metadata = await metadataOfEvent(row);
        const currentLocal = readState(metadata);
        const allowed = currentLocal === null ? request.estado === 'cancelado'
          : currentLocal.estado === 'reservado' ? request.estado !== 'cancelado'
          : currentLocal.estado === 'incerto' ? request.estado === 'enviado' && currentLocal.em === request.em
          : false;
        let final = currentLocal;
        if (allowed) {
          if (!(await recordIfEqual(row, metadata, request))) continue;
          final = request;
        }
        if (final === null) throw new Error('aviso_handoff_sem_reserva');

        if (final.estado !== 'reservado') await receiptInCentral(row);
        return;
      }
      throw new Error('aviso_handoff_resultado_concorrente');
    },
  };
}
