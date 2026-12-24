
import type { Queryable } from '../queue/queue';
import { decidePacing } from '../pacing/engine';
import {
  closedPeriodStart,
  msUntilWindowOpens,
  type CustomerServiceWindow,
} from './customer-service-window';


export const MARCA_DO_AVISO = 'aviso_fora_do_horario';


export const MAX_TEXT_LENGTH = 1000;

export interface NoticeContact {
  isBlocked: boolean;
  forceHuman: boolean;
  isAnonymized: boolean;
  phoneNumber: string | null;
}

export type NoticeDecision =
  | { enviar: true; texto: string }
  | { enviar: false; motivo: string };


export const CHAVE_DO_TEXTO_DO_AVISO = 'notice';


export const CHAVE_DO_TEXTO_DO_FERIADO = 'holiday_notice';

const CHAVE_LEGACY_DO_TEXTO_DO_FERIADO = 'notice_feriado';


function readTextOfNotice(triggerConfig: unknown, key: string): string | null {
  if (typeof triggerConfig !== 'object' || triggerConfig === null) return null;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (typeof filters !== 'object' || filters === null) return null;
  const bh = (filters as { business_hours?: unknown }).business_hours;
  if (typeof bh !== 'object' || bh === null) return null;
  const notice = (bh as Record<string, unknown>)[key];
  if (typeof notice !== 'string') return null;
  const text = notice.trim();
  if (text === '') return null;
  return text.slice(0, MAX_TEXT_LENGTH);
}


export function readAfterHoursNoticeText(triggerConfig: unknown): string | null {
  return readTextOfNotice(triggerConfig, CHAVE_DO_TEXTO_DO_AVISO);
}


export function readHolidayAfterHoursNoticeText(triggerConfig: unknown): string | null {
  return (
    readTextOfNotice(triggerConfig, CHAVE_DO_TEXTO_DO_FERIADO) ??
    readTextOfNotice(triggerConfig, CHAVE_LEGACY_DO_TEXTO_DO_FERIADO)
  );
}


function hasText(textLocal: string | null | undefined): textLocal is string {
  return typeof textLocal === 'string' && textLocal.trim() !== '';
}


export function todayNoticeText(input: {
  texto: string | null;
  textoDeFeriado?: string | null;
  ehFeriadoNacional?: boolean;
}): string | null {
  if (input.ehFeriadoNacional === true && hasText(input.textoDeFeriado)) {
    return input.textoDeFeriado;
  }
  return input.texto;
}


export function noticeKey(contactId: string, periodStart: Date): string {
  return `aviso-fora-do-horario:${contactId}:${periodStart.toISOString()}`;
}

export interface NoticeQuestion {
  janela: CustomerServiceWindow | null;
  agora: Date;

  texto: string | null;

  textoDeFeriado?: string | null;

  ehFeriadoNacional?: boolean;
}


export function noticePrecheck(input: NoticeQuestion): NoticeDecision | null {


  if (input.janela === null) return { enviar: false, motivo: 'sem_janela' };


  if (msUntilWindowOpens(input.janela, input.agora) === null && input.ehFeriadoNacional !== true)
    return { enviar: false, motivo: 'dentro_da_janela' };


  if (!hasText(input.texto) && !hasText(input.textoDeFeriado))
    return { enviar: false, motivo: 'sem_configuracao' };
  return null;
}

export interface FullDecision extends NoticeQuestion {
  contato: NoticeContact | null;
  ehNumeroInterno: boolean;
  jaAvisado: boolean;
}


export function decideAfterHoursNotice(input: FullDecision): NoticeDecision {
  const price = noticePrecheck(input);
  if (price) return price;

  const { contato: contact } = input;
  if (contact === null) return { enviar: false, motivo: 'contato_inexistente' };
  // Opt-out/força-humano: irrevogável, primeira linha (regra dura nº 2).
  if (contact.isBlocked || contact.forceHuman)
    return { enviar: false, motivo: 'opt_out' };
  // LGPD: titular anonimizado não recebe mensagem nenhuma.
  if (contact.isAnonymized) return { enviar: false, motivo: 'titular_anonimizado' };

  // caso, `destinoEhDaPropriaOrganizacao`).
  if (input.ehNumeroInterno) return { enviar: false, motivo: 'numero_interno' };

  if (input.jaAvisado) return { enviar: false, motivo: 'ja_avisado_no_periodo' };



  const textLocal2 = todayNoticeText(input);
  if (textLocal2 === null) return { enviar: false, motivo: 'sem_configuracao' };
  return { enviar: true, texto: textLocal2 };
}

export interface NoticePorts {

  leContato(organizationId: string, contactId: string): Promise<NoticeContact | null>;

  ehNumeroInterno(organizationId: string, phoneNumber: string): Promise<boolean>;

  jaAvisado(organizationId: string, contactId: string, keyLocal: string): Promise<boolean>;

  ehFeriadoNacionalHoje?(organizationId: string, nowLocal: Date): Promise<boolean>;
  pacing: {
    decide(
      organizationId: string,
      channelSessionId: string,
      nowLocal2: Date,
    ): Promise<{ liberado: boolean; motivo?: string }>;

    registraEnvio(organizationId: string, channelSessionId: string, when: Date): Promise<void>;
  };
  envia(inputLocal: {
    organizationId: string;
    conversationId: string;
    chave: string;
    body: string;
  }): Promise<void>;
}

export interface NoticeInput {
  organizationId: string;
  conversationId: string;
  contactId: string;
  channelSessionId: string;
  texto: string | null;

  textoDeFeriado?: string | null;
  janela: CustomerServiceWindow | null;
  agora: Date;

  ehFeriadoNacional?: boolean;
}


async function questionIfTodayIsHoliday(
  deps: NoticePorts,
  inputLocal2: NoticeInput,
): Promise<boolean> {
  if (!deps.ehFeriadoNacionalHoje) return false;
  try {
    return (await deps.ehFeriadoNacionalHoje(inputLocal2.organizationId, inputLocal2.agora)) === true;
  } catch {
    return false;
  }
}


export async function sendAfterHoursNotice(
  deps: NoticePorts,
  inputLocal3: NoticeInput,
): Promise<NoticeDecision> {


  if (!hasText(inputLocal3.texto) && !hasText(inputLocal3.textoDeFeriado)) {
    const withoutText = noticePrecheck({ ...inputLocal3, ehFeriadoNacional: false });
    if (withoutText) return withoutText;
  }



  const isHolidayNational =
    inputLocal3.ehFeriadoNacional ?? (await questionIfTodayIsHoliday(deps, inputLocal3));


  const priceLocal = noticePrecheck({ ...inputLocal3, ehFeriadoNacional: isHolidayNational });
  if (priceLocal) return priceLocal;


  const window = inputLocal3.janela as CustomerServiceWindow;
  const periodStartLocal = closedPeriodStart(window, inputLocal3.agora);
  if (periodStartLocal === null) return { enviar: false, motivo: 'sem_periodo' };
  const keyLocal2 = noticeKey(inputLocal3.contactId, periodStartLocal);


  const contactLocal = await deps.leContato(inputLocal3.organizationId, inputLocal3.contactId);
  const isNumberInternal =
    contactLocal?.phoneNumber != null && contactLocal.phoneNumber !== ''
      ? await deps.ehNumeroInterno(inputLocal3.organizationId, contactLocal.phoneNumber)
      : false;
  const alreadyNotified = await deps.jaAvisado(inputLocal3.organizationId, inputLocal3.contactId, keyLocal2);


  const decisionLocal = decideAfterHoursNotice({
    janela: window,
    agora: inputLocal3.agora,
    texto: inputLocal3.texto,
    textoDeFeriado: inputLocal3.textoDeFeriado ?? null,
    ehFeriadoNacional: isHolidayNational,
    contato: contactLocal,
    ehNumeroInterno: isNumberInternal,
    jaAvisado: alreadyNotified,
  });
  if (!decisionLocal.enviar) return decisionLocal;


  const pacing = await deps.pacing.decide(
    inputLocal3.organizationId,
    inputLocal3.channelSessionId,
    inputLocal3.agora,
  );
  if (!pacing.liberado)
    return { enviar: false, motivo: `pacing:${pacing.motivo ?? 'vetado'}` };



  await deps.envia({
    organizationId: inputLocal3.organizationId,
    conversationId: inputLocal3.conversationId,
    chave: keyLocal2,
    body: decisionLocal.texto,
  });



  try {
    await deps.pacing.registraEnvio(
      inputLocal3.organizationId,
      inputLocal3.channelSessionId,
      inputLocal3.agora,
    );
  } catch {
    // O envio já aconteceu; a perda é a contabilidade, não a mensagem.
  }

  return decisionLocal;
}



type LogDoAviso = { warn(messageLocal: string, meta?: unknown): void };


export function productionPorts(
  db: Queryable,
  supabase: unknown,
  log?: LogDoAviso,
): NoticePorts {
  return {
    async leContato(organizationId, contactId) {
      const sql = (columns: string) =>
        `select ${columns} from contacts where organization_id = $1 and id = $2`;
      let rows: Array<Record<string, unknown>>;
      try {
        const res = await db.query<Record<string, unknown>>(
          sql('is_blocked, force_human, is_anonymized, phone_number'),
          [organizationId, contactId],
        );
        rows = res.rows;
      } catch {


        const res = await db.query<Record<string, unknown>>(
          sql('is_blocked, false as force_human, false as is_anonymized, phone_number'),
          [organizationId, contactId],
        );
        rows = res.rows;
      }
      const row = rows[0];
      if (!row) return null;
      return {
        isBlocked: Boolean(row.is_blocked),
        forceHuman: Boolean(row.force_human),
        isAnonymized: Boolean(row.is_anonymized),
        phoneNumber: typeof row.phone_number === 'string' ? row.phone_number : null,
      };
    },

    async ehNumeroInterno(organizationId, phoneNumber) {
      const { phoneLookupVariants } = await import('@/lib/channels/phone-variants');
      const variants = phoneLookupVariants(phoneNumber)
        .map((v) => v.replace(/\D/g, ''))
        .filter((v) => v !== '');
      if (variants.length === 0) return false;

      const { rows } = await db.query<{ phone_number: string | null }>(
        `select phone_number from channel_sessions
          where organization_id = $1 and archived_at is null and phone_number is not null`,
        [organizationId],
      );
      return rows.some(
        (rowLocal) =>
          rowLocal.phone_number !== null &&
          variants.includes(rowLocal.phone_number.replace(/\D/g, '')),
      );
    },


    async ehFeriadoNacionalHoje(organizationId, nowLocal3) {
      try {
        const [{ organizationTimeZone: timeZoneFromOrganization }, { readTurnHoliday: readHolidayOfTurn }] = await Promise.all([
          import('./org-time-zone'),
          import('./holiday-domestic'),
        ]);
        const timeZone = await timeZoneFromOrganization(db, organizationId);
        const holiday = await readHolidayOfTurn(db, organizationId, nowLocal3, timeZone);
        return holiday?.hoje === true;
      } catch (err) {
        log?.warn('[aviso-fora-do-horario] feriado nacional indisponível — aviso segue pela janela semanal', {
          organization_id: organizationId,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
        });
        return false;
      }
    },

    async jaAvisado(organizationId, contactId, keyLocal3) {
      const { rows } = await db.query<{ id: string }>(
        `select id from messages
          where organization_id = $1 and contact_id = $2
            and metadata->>'idempotency_key' = $3
          limit 1`,
        [organizationId, contactId, keyLocal3],
      );
      return rows.length > 0;
    },

    pacing: {
      async decide(organizationId, channelSessionId, nowLocal4) {
        try {
          const [{ loadChannelKnobs, loadPacingState }, { capabilitiesOf }] =
            await Promise.all([
              import('../pacing/store'),
              import('@/lib/channels/capabilities'),
            ]);
          const cfg = await loadChannelKnobs(db, organizationId, channelSessionId);
          const { rows: session } = await db.query<{ provider: string | null }>(
            'select provider from channel_sessions where organization_id = $1 and id = $2',
            [organizationId, channelSessionId],
          );


          const provider = session[0]?.provider ?? null;
          const banRisk = provider
            ? capabilitiesOf(provider as never).banRisk
            : true;
          const state = await loadPacingState(db, organizationId, channelSessionId, {
            now: nowLocal4,
            timezone: cfg.knobs.timezone,
            numberActivatedAt: cfg.numberActivatedAt,
          });
          const dailyLimit = await db.query<{ daily_message_limit: number | null }>(
            'select daily_message_limit from channel_sessions where organization_id = $1 and id = $2',
            [organizationId, channelSessionId],
          );
          const decision = decidePacing({
            now: nowLocal4,
            knobs: cfg.knobs,
            state,
            crmDailyLimit: dailyLimit.rows[0]?.daily_message_limit ?? null,
            banRisk,


            resposta: true,
          });
          return decision.allow
            ? { liberado: true }
            : { liberado: false, motivo: decision.code };
        } catch (err) {
          // Sem ritmo conhecido não há envio: o anti-ban vale mais que o aviso.
          log?.warn('[aviso-fora-do-horario] pacing indisponível — aviso não enviado', {
            organization_id: organizationId,
            error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
          });
          return { liberado: false, motivo: 'pacing_indisponivel' };
        }
      },

      async registraEnvio(organizationId, channelSessionId, whenLocal) {
        const { recordSend } = await import('../pacing/store');

        await recordSend(db, organizationId, channelSessionId, whenLocal, { resposta: true });
      },
    },

    async envia({ organizationId, conversationId, chave: keyLocal4, body }) {
      const { sendMessageHandler } = await import('@/app/api/v1/messages/_handler');
      await sendMessageHandler(
        supabase as never,
        {
          organization_id: organizationId,


          actor: { type: 'webhook_source', id: 'agent-engine' },
          requestId: keyLocal4,
        },
        {
          conversation_id: conversationId,
          type: 'text',
          body,
          metadata: {
            idempotency_key: keyLocal4,
            [MARCA_DO_AVISO]: true,
          },
        },
      );
    },
  };
}
