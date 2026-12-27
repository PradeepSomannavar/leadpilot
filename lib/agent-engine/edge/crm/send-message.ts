import { assertAgentOperationPg, type AgentOperationContext } from '@/lib/ai/agents/operation';
import { assertApprovedReplyPg, type ApprovedReplyContext } from '@/lib/ai/replies/delivery';
import { assertMeetingDeliveryPg, type MeetingDeliveryContext } from '@/lib/calendar/meet-delivery';
import type { JobClaim } from '../../queue/claim';
import { assertCalendarEffectPg } from '@/lib/calendar/effect';
import { CalendarSkipError } from '@/lib/calendar/choice-in-send';
import { flowChoicePg } from '@/lib/calendar/choice-in-send-read';
import { CalendarDeferredError } from '@/lib/calendar/protection-followup';
import { StaleServiceBoundaryError } from '@/lib/customer-service/fronteira';
import { requireCurrentAutonomousTurn, requireCurrentServiceBoundary } from '@/lib/customer-service/fronteira-server';
import { parseServiceBoundary } from '@/lib/customer-service/fronteira';
import { sendWithLedger, pgSendLedger, type SendOutcome } from './send-ledger';
import { recordVoiceCost, resolveVoicePath, VoiceLedgerTerminalError } from './send-voice';
import type { VoiceFormat } from '@/lib/ai/voice/format';
import { logger } from '@/lib/logger';
export type { SendOutcome, SendLedgerStatus } from './send-ledger';

import { ApiError } from '@/lib/api/types';
import { sendMessageHandler } from '@/app/api/v1/messages/_handler';
import type { Message } from '@/lib/types/messaging';

import type { Queryable } from '../../queue/queue';
import { cancelJob, rescheduleJob, type JobRow } from '../../queue/queue';
import { cancelPendingCronsForLead } from '../../cron/scheduler';
import { CrmTransportError, type CrmEdgeConfig } from './mcp-client';
import type { MediaTypeWithCaption } from '@/lib/messaging/media/media-with-legenda';


export class SendToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SendToolError';
  }
}

export interface SendMessageInput {
  agentOperation?: AgentOperationContext;
  jobClaim?: JobClaim;
  tenantId: string;
  leadId: string | null;
  jobId: string;

  seq: number;
  conversationId: string;
  body: string;

  template?: { name: string; language: string; values: Record<string, string> };
  voz?: {
    textoOriginal: string;
    apiKey: string;
    voiceId: string;
    modelId?: string;

    formato?: VoiceFormat;
    upload: (audio: Buffer, mimeType: string) => Promise<string>;
  };

  media?:
    | {
        storagePath: string;
        mime: string;

        kind?: 'audio' | 'image';

        type?: MediaTypeWithCaption;

        filename?: string;
      }
    | { url: string; mime: string; type: MediaTypeWithCaption };

  materialId?: string;
}


export function sendBody(
  input: SendMessageInput,
  idempotencyKey: string,

  voice?: { mediaStoragePath: string; mimeType: string },
): Parameters<typeof sendMessageHandler>[2] {
  return {
    conversation_id: input.conversationId,
    ...(voice
      ? { type: 'audio' as const, media_storage_path: voice.mediaStoragePath, media_mime: voice.mimeType }
      : input.template
      ? {
          type: 'template' as const,
          template_name: input.template.name,
          template_language: input.template.language,
          template_values: input.template.values,
        }
      : input.media
        ? 'url' in input.media
          ? {



              type: input.media.type,
              media_url: input.media.url,
              media_mime: input.media.mime,
            }
          : {





              type: input.media.type ?? input.media.kind ?? 'image',
              media_storage_path: input.media.storagePath,
              media_mime: input.media.mime,
              ...(input.media.filename ? { media_filename: input.media.filename } : {}),
            }
        : { type: 'text' as const }),

    ...(input.body !== '' || !input.media ? { body: input.body } : {}),
    metadata: {
      idempotency_key: idempotencyKey,
      ...(input.materialId ? { material_id: input.materialId } : {}),
    },
  };
}


export const AGENT_ACTOR_ID = 'agent-engine';


export async function sendTurnMessage(
  db: Queryable,
  cfg: CrmEdgeConfig,
  input: SendMessageInput,
): Promise<SendOutcome> {


  if (input.agentOperation) await assertAgentOperationPg(db, input.agentOperation);
  const { rows: sourceJobs } = await db.query<Pick<JobRow, 'kind' | 'payload'>>(
    'select payload,kind from job_queue where id=$1 and organization_id=$2 and contact_id=$3',
    [input.jobId, input.tenantId, input.leadId],
  );
  await requireCurrentServiceBoundary(
    db,
    parseServiceBoundary(sourceJobs[0]?.payload.service_boundary),
  );
  if (sourceJobs[0]) await requireCurrentAutonomousTurn(db, {
    id: input.jobId,
    organization_id: input.tenantId,
    contact_id: input.leadId,
    kind: sourceJobs[0].kind,
    locked_by: input.jobClaim?.worker_id ?? null,
    claim_acquired_at: input.jobClaim?.acquired_at,
  });
  // `nao_enviar` seguiria adiando em vez de registrar o pulo.
  const jobEnrollment =
    typeof sourceJobs[0]?.payload.followup_enrollment_id === 'string'
      ? sourceJobs[0].payload.followup_enrollment_id
      : undefined;
  const proactiveContext =
    sourceJobs[0]?.kind === 'followup_turn' && input.leadId
      ? {
          organizationId: input.tenantId,
          contactId: input.leadId,
          jobId: input.jobId,
          jobClaim: input.jobClaim,
          enrollmentId: jobEnrollment,
          nodeId:
            typeof sourceJobs[0].payload.node_id === 'string'
              ? sourceJobs[0].payload.node_id
              : undefined,
          ...(jobEnrollment
            ? { escolhaNoEnvio: await flowChoicePg(db, input.tenantId, jobEnrollment) }
            : {}),
        }
      : undefined;
  if (proactiveContext) await assertCalendarEffectPg(db, proactiveContext);
  let meetingDelivery: MeetingDeliveryContext | undefined;
  if (sourceJobs[0]?.kind === 'transactional_delivery') {
    if (!input.jobClaim) throw new StaleServiceBoundaryError();
    meetingDelivery = {
      organizationId: input.tenantId,
      jobId: input.jobId,
      jobClaim: input.jobClaim,
    };
    await assertMeetingDeliveryPg(db, meetingDelivery);
  }
  let approvedReply: ApprovedReplyContext | undefined;
  if (sourceJobs[0]?.kind === 'approved_reply') {
    if (!input.jobClaim) throw new StaleServiceBoundaryError();
    approvedReply = {
      organizationId: input.tenantId,
      jobId: input.jobId,
      jobClaim: input.jobClaim,
    };
    const policy = await assertApprovedReplyPg(db, approvedReply);
    if (policy.body !== input.body || policy.conversation_id !== input.conversationId)
      throw new StaleServiceBoundaryError();
  }







  let resolvedVoice: { mediaStoragePath: string; mimeType: string } | undefined;
  if (input.voz) {
    try {
      const r = await resolveVoicePath({
        store: pgSendLedger(db),
        identidade: { tenantId: input.tenantId, leadId: input.leadId, jobId: input.jobId, seq: input.seq },
        textoFalado: input.body,
        voz: {
          apiKey: input.voz.apiKey,
          voiceId: input.voz.voiceId,
          modelId: input.voz.modelId,
          ...(input.voz.formato ? { formato: input.voz.formato } : {}),
        },
        upload: input.voz.upload,
      });
      resolvedVoice = { mediaStoragePath: r.mediaStoragePath, mimeType: r.mimeType };




      if (r.sintetizouAgora) {
        recordVoiceCost({
          supabase: cfg.supabase,
          organizationId: input.tenantId,
          jobId: input.jobId,
          caracteres: r.caracteres,
          modelId: input.voz.modelId ?? 'eleven_multilingual_v2',
        });
      }
    } catch (err) {


      if (err instanceof VoiceLedgerTerminalError) {
        return err.kind === 'already_sent'
          ? { kind: 'already_sent', idempotencyKey: err.key, crmMessageId: err.crmMessageId }
          : { kind: 'blocked', idempotencyKey: err.key };
      }










      logger.warn('[send-message] síntese de voz falhou — respondendo em texto', {
        organization_id: input.tenantId,
        job_id: input.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return sendWithLedger(pgSendLedger(db), input, async (idempotencyKey, messageId) => {
    let message: Message;
    try {
      message = await sendMessageHandler(
        cfg.supabase,
        {
          organization_id: input.tenantId,
          actor: { type: 'ai_agent', id: cfg.agentActorId ?? AGENT_ACTOR_ID, role: 'manager' },
          requestId: idempotencyKey,
          serviceBoundary: parseServiceBoundary(sourceJobs[0]?.payload.service_boundary),
          proactiveContext,
          meetingDelivery,
          approvedReply,
          agentOperation: input.agentOperation,
          internalMessageId: messageId,
          ...(input.voz && resolvedVoice ? { aiVoiceDerivedText: input.voz.textoOriginal } : {}),
        },
        sendBody(input, idempotencyKey, resolvedVoice),
      );
    } catch (err) {




      if (
        err instanceof CalendarSkipError ||
        err instanceof CalendarDeferredError ||
        err instanceof StaleServiceBoundaryError
      )
        throw err;
      if (err instanceof ApiError && err.status === 403) {
        throw err;
      }
      if (err instanceof ApiError && err.status === 404) {
        await touchLedgerError(db, input.tenantId, idempotencyKey, 'conversation not found');
        throw new SendToolError('sending refused: conversation not found');
      }


      const msg = err instanceof Error ? err.message : String(err);
      await touchLedgerError(db, input.tenantId, idempotencyKey, msg);
      throw new CrmTransportError(`sending handler unavailable: ${msg.slice(0, 120)}`);
    }

    return message;
  });
}

async function touchLedgerError(
  db: Queryable,
  org: string,
  id: string,
  errorText: string,
): Promise<void> {
  await db.query(
    `update send_ledger set last_error = $2, updated_at = now() where id = $1 and organization_id = $3`,
    [id, errorText.slice(0, 300), org],
  );
}

export type SendDisposition =
  | { action: 'canceled'; job: JobRow | null }
  /** Job devolvido a 'pending' com run_after adiado, sem consumir attempts. */
  | { action: 'requeued'; job: JobRow | null }
  /** Nada a fazer com o job aqui: 'sent'/'already_sent' seguem para complete; 'failed' segue para failJob. */
  | { action: 'none' };

export async function applySendOutcome(
  db: Queryable,
  outcome: SendOutcome,
  job: {
    jobId: string;
    workerId: string;
    tenantId: string;
    leadId: string | null;
    jobClaim?: JobClaim;
  },
  knobs: { queuedRetryDelayMs: number },
): Promise<SendDisposition> {
  switch (outcome.kind) {
    case 'blocked': {
      const canceled = await cancelJob(
        db,
        job.jobId,
        job.workerId,
        'sending vetoed by the sink: contact blocked (is_blocked) — irrevocable opt-out',
        job.jobClaim?.acquired_at,
      );
      if (job.leadId) {
        await cancelPendingCronsForLead(db, job.tenantId, job.leadId);
      }
      return { action: 'canceled', job: canceled };
    }
    case 'queued': {
      const requeued = await rescheduleJob(db, job.jobId, job.workerId, {
        delayMs: knobs.queuedRetryDelayMs,
        acquiredAt: job.jobClaim?.acquired_at,
        reason: 'channel session down (response queued) — rescheduled without consuming attempts',
      });
      return { action: 'requeued', job: requeued };
    }
    default:
      return { action: 'none' };
  }
}
