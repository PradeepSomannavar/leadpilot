import {sendWithLedger,supabaseSendLedger} from "@/lib/agent-engine/edge/crm/send-ledger";
import { randomUUID } from "node:crypto";
import { assertCalendarEffectSupabase } from "@/lib/calendar/efeito";
import { CalendarDeferredError } from "@/lib/calendar/protecao-followup";
import { CalendarSkipError, MOTIVO_DO_PULO } from "@/lib/calendar/escolha-no-envio";
import { flowChoice } from "@/lib/calendar/escolha-no-envio-leitura";
import { parseServiceBoundary, StaleServiceBoundaryError } from "@/lib/customer-service/fronteira";
import { assertServiceBoundarySupabase } from "@/lib/customer-service/origem";
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { decideConversationEligibilityViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";
import { commercialRequiresHumanViaSupabase, blocksDueToCommercialRestriction } from "@/lib/escalation/assunto-comercial";
import { authorizationTtlMs } from "@/lib/ai/elegibilidade/gate";
import { createSupabaseAdminClient, type FollowupJobRequest } from "@/lib/followup/engine";
import { conversationChannel, decideWindowDeferral } from "@/lib/followup/janela-de-disparo";
import { allowSendWithOwnerViaSupabase } from "@/lib/followup/envio-com-o-dono";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { pacingDeferral } from "@/lib/followup/ritmo-do-texto-fixo";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";
import { completeTurnForEnrollment, type TurnBridgeAdminClient } from "@/lib/followup/turn-bridge";
import { logger } from "@/lib/logger";
import { classifyMediaWithCaption, type MediaTypeWithCaption } from "@/lib/messaging/media/midia-com-legenda";
import { outOfWindowMediaRejection } from "@/lib/messaging/media/recusa-de-midia-fora-da-janela";
import { InactiveOrgError } from "@/lib/organization/operante";

function bridgeSupabase(admin: SupabaseClient): TurnBridgeAdminClient {
  const base = createSupabaseAdminClient(admin);
  return {
    ...base,
    async assertFollowupJob(orgId,jobId,enrollmentId,nodeId,claim){
      if(!claim)throw new StaleServiceBoundaryError();
      const held=await admin.rpc("fn_followup_claim_current",{p_org:orgId,p_job:jobId,p_worker:claim.worker_id,p_acquired_at:claim.acquired_at});
      if(held.error)throw held.error;if(!held.data)throw new StaleServiceBoundaryError();
      const {data,error}=await admin.rpc("fn_followup_job_current",{p_org:orgId,p_job:jobId,p_enrollment:enrollmentId,p_node:nodeId});
      if(error) throw error;
      if(!data) throw new StaleServiceBoundaryError();
    },
    async loadEnrollmentById(orgId, id) {
      const { data, error } = await admin
        .from("followup_enrollments")
        .select("*")
        .eq("id", id)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return data as EnrollmentRow;
    },
  };
}


function endOfMillisecondCurrent(): string {
  return new Date(Date.now() + 1).toISOString();
}


export async function sendPendingFixedText(
  admin: SupabaseClient,
  onlyContactIds?: string[],
): Promise<number> {
  const { data: jobs, error } = await admin
    .from("job_queue")
    .select("id, organization_id, contact_id, payload, attempts, max_attempts")
    .eq("kind", "followup_turn")
    .eq("status", "pending")
    .lt("run_after",endOfMillisecondCurrent())
    .order("created_at", { ascending: true })
    .limit(5);
  if (error) throw new Error(error.message);

  const workerId=`inline-followup:${randomUUID()}`;

  async function settle(org:string,id:string,acquiredAt:string,done:boolean,error?:string,deferral?:{retryAt:string|null;hold:boolean}){
    const {data:held,error:failure}=await admin.rpc("fn_followup_inline_settle",{p_org:org,p_id:id,p_worker:workerId,p_acquired_at:acquiredAt,p_done:done,p_error:error??null,p_retry_at:deferral?.retryAt??null,p_hold:deferral?.hold===true});
    if(failure) throw failure;
    if(!held) throw new StaleServiceBoundaryError();
  }
  let sent = 0;
  const bridge = bridgeSupabase(admin);


  const pacingOfChannel = await createChannelPacing(admin);
  for (const job of jobs ?? []) {
    const payload = (job.payload ?? {}) as FollowupJobRequest["payload"];
    const body = payload.fixed_body;
    const enrollmentId = payload.followup_enrollment_id;
    const nodeId = payload.node_id;
    const contactId = job.contact_id as string | null;
    if (typeof body !== "string" || !body || !enrollmentId || !nodeId || !contactId) continue;
    if (onlyContactIds && !onlyContactIds.includes(contactId)) continue;

    const { data: claimed, error: claimErr } = await admin
      .from("job_queue")
      .update({ status: "running",attempts:Number(job.attempts??0)+1,locked_by:workerId,locked_at:new Date().toISOString() })
      .eq("id", job.id)
      .eq("organization_id",job.organization_id)
      .eq("status", "pending")
      .lt("run_after",endOfMillisecondCurrent())
      .select("id,locked_by,locked_at")
      .maybeSingle();
    if (claimErr) throw new Error(claimErr.message);
    if (!claimed) continue;
    const jobClaim={worker_id:claimed.locked_by as string,acquired_at:claimed.locked_at as string};

    try {
      const { data: enr } = await admin
        .from("followup_enrollments")
        .select("current_node_id,status,revision")
        .eq("id", enrollmentId)
        .eq("organization_id", job.organization_id as string)
        .maybeSingle();
      if (!enr || enr.current_node_id !== nodeId || !["active","waiting_reply"].includes(enr.status)) {
        await settle(job.organization_id,job.id,jobClaim.acquired_at,true);
        continue;
      }
      const boundary = parseServiceBoundary((job.payload as Record<string, unknown>).service_boundary);
      await assertServiceBoundarySupabase(admin, boundary);
      const conversationId = boundary!.conversation_id;

      const mediaUrl =
        typeof payload.fixed_media_url === "string" && payload.fixed_media_url.trim()
          ? payload.fixed_media_url.trim()
          : null;
      let media: { type: MediaTypeWithCaption; mime: string } | null = null;
      if (mediaUrl) {
        const classified = classifyMediaWithCaption(mediaUrl);
        if (!classified.ok) {
          logger.warn("[followup] texto fixo com mídia recusada", {
            organization_id: job.organization_id,
            enrollment_id: enrollmentId,
            motivo: classified.motivo,
          });


          await completeTurnForEnrollment(bridge, job.organization_id, enrollmentId, nodeId, { kind: "skipped", reason: classified.motivo }, undefined, job.id, jobClaim);
          await settle(job.organization_id, job.id, jobClaim.acquired_at, true, classified.motivo);
          continue;
        }
        media = { type: classified.type, mime: classified.mime };
      }


      const eligible = await decideConversationEligibilityViaSupabase(admin, {
        organizationId: job.organization_id as string,
        conversationId,
        agora: new Date(),
        ttlMs: authorizationTtlMs(process.env),
      });
      if (eligible !== null && !eligible.permite) {

        const ownership = eligible.motivo === "conversa_de_humano" || eligible.motivo === "conversa_silenciada";
        let releasedByOption = false;
        if (ownership) {
          try {
            releasedByOption = await allowSendWithOwnerViaSupabase(admin, {
              organizationId: job.organization_id as string,
              contactId,
              enrollmentId: payload.followup_enrollment_id,
            });
          } catch (err) {
            // Fail-closed: não liberar sem conseguir ler o que a liberação exige.
            logger.warn("[followup] opção de envio com dono não pôde ser lida", {
              organization_id: job.organization_id,
              enrollment_id: enrollmentId,
              error: err instanceof Error ? err.message.slice(0, 160) : "erro desconhecido",
            });
          }
        }
        if (!releasedByOption) {
          logger.info("[followup] texto fixo não enviado — conversa não elegível para IA", {
            organization_id: job.organization_id,
            conversation_id: conversationId,
            motivo: eligible.motivo,
          });
          await settle(job.organization_id,job.id,jobClaim.acquired_at,true);
          continue;
        }
        logger.info("[followup] texto fixo liberado pela opção do fluxo — a conversa está com uma pessoa", {
          organization_id: job.organization_id,
          conversation_id: conversationId,
          motivo: eligible.motivo,
        });
      }



      const organization = job.organization_id as string;
      if (await blocksDueToCommercialRestriction(body, () => commercialRequiresHumanViaSupabase(admin, organization), (m, c) => logger.warn(`[followup] ${m}`, { organization_id: organization, ...c }))) {
        logger.info("[followup] texto fixo não enviado — restrição comercial da organização", {
          organization_id: organization,
          enrollment_id: enrollmentId,
        });
        await completeTurnForEnrollment(bridge, organization, enrollmentId, nodeId, { kind: "skipped", reason: "The sending was refused by the service rules." }, undefined, job.id, jobClaim);
        await settle(organization, job.id, jobClaim.acquired_at, true, "commercial_requires_human");
        continue;
      }


      const deferralLocal1 = await decideWindowDeferral(admin, {
        organizationId: job.organization_id as string,
        contactId,
        conversationId,
        enrollmentId,
      });
      if (deferralLocal1 !== null) {
        logger.info("[followup] texto fixo adiado — fora da janela de disparo", {
          organization_id: job.organization_id,
          conversation_id: conversationId,
          enrollment_id: enrollmentId,
          motivo: deferralLocal1.reason,
          next_run_at: deferralLocal1.until.toISOString(),
        });


        await completeTurnForEnrollment(
          bridge,
          job.organization_id,
          enrollmentId,
          nodeId,
          { kind: "deferred", until: deferralLocal1.until, reason: deferralLocal1.reason },
          undefined,
          job.id,
          jobClaim,
        );
        await settle(job.organization_id, job.id, jobClaim.acquired_at, false, undefined, {
          retryAt: deferralLocal1.until.toISOString(),
          hold: true,
        });
        continue;
      }

      // #2658-bis — O FREIO ANTI-BAN, TAMBÉM AQUI.
      const sessionOfPacing = await conversationChannel(
        admin,
        job.organization_id as string,
        conversationId,
        contactId,
      );
      if (sessionOfPacing !== null) {
        const pacing = pacingDeferral(
          await pacingOfChannel.decide(
            job.organization_id as string,
            sessionOfPacing,
            new Date(),
          ),
        );
        if (pacing !== null) {
          logger.info("[followup] texto fixo adiado pelo ritmo do canal", {
            organization_id: job.organization_id,
            conversation_id: conversationId,
            enrollment_id: enrollmentId,
            motivo: pacing.reason,
            next_run_at: pacing.until.toISOString(),
          });
          await completeTurnForEnrollment(
            bridge,
            job.organization_id,
            enrollmentId,
            nodeId,
            { kind: "deferred", until: pacing.until, reason: pacing.reason },
            undefined,
            job.id,
            jobClaim,
          );
          await settle(job.organization_id, job.id, jobClaim.acquired_at, false, undefined, {
            retryAt: pacing.until.toISOString(),
            hold: true,
          });
          continue;
        }
      }

      const proactiveContext={organizationId:job.organization_id as string,contactId,enrollmentId,nodeId,jobId:job.id,jobClaim};


      const selectionFromCalendar = await flowChoice(admin, job.organization_id as string, enrollmentId);
      try {
        await assertCalendarEffectSupabase(admin, {...proactiveContext, escolhaNoEnvio: selectionFromCalendar});
      } catch (err) {


        if (!(err instanceof CalendarSkipError)) throw err;
        logger.info("[followup] texto fixo pulado — contato com horário marcado", {
          organization_id: job.organization_id,
          conversation_id: conversationId,
          enrollment_id: enrollmentId,
          motivo: MOTIVO_DO_PULO,
          appointment_id: err.protection.appointment_id,
        });
        await completeTurnForEnrollment(bridge, job.organization_id, enrollmentId, nodeId, { kind: "skipped", reason: MOTIVO_DO_PULO }, undefined, job.id, jobClaim);
        await settle(job.organization_id, job.id, jobClaim.acquired_at, true, MOTIVO_DO_PULO);
        continue;
      }


      if (media) {
        const rejection = await outOfWindowMediaRejection(admin, {
          organizationId: job.organization_id as string,
          conversationId,
          agora: new Date(),
        });
        if (rejection) {
          logger.warn("[followup] mídia do passo recusada fora da janela", {
            organization_id: job.organization_id,
            conversation_id: conversationId,
            motivo: rejection,
          });

          await completeTurnForEnrollment(bridge, job.organization_id, enrollmentId, nodeId, { kind: "skipped", reason: rejection }, undefined, job.id, jobClaim);
          await settle(job.organization_id, job.id, jobClaim.acquired_at, true, rejection);
          continue;
        }
      }
      const result=await sendWithLedger(supabaseSendLedger(admin),{tenantId:job.organization_id,leadId:contactId,jobId:job.id,seq:1,body},async(key,messageId)=>sendMessageHandler(
        admin,
        {organization_id:job.organization_id,actor:{type:"webhook_source",id:enrollmentId},serviceBoundary:boundary,proactiveContext,internalMessageId:messageId,requestId:key},


        (media
          ? {conversation_id:conversationId,type:media.type,body,media_url:mediaUrl,media_mime:media.mime,metadata:{idempotency_key:key}}
          : {conversation_id:conversationId,type:"text",body,metadata:{idempotency_key:key}}) as Parameters<typeof sendMessageHandler>[2],
      ));
      if(result.kind!=="sent" && result.kind!=="already_sent") throw new Error(`message_${result.kind}`);


      if (sessionOfPacing !== null) {
        await pacingOfChannel.registraEnvio(
          job.organization_id as string,
          sessionOfPacing,
          new Date(),
        );
      }
      sent++;
      await completeTurnForEnrollment(bridge, job.organization_id, enrollmentId, nodeId, {
        kind: "sent",
      },undefined,job.id,jobClaim);
      await settle(job.organization_id,job.id,jobClaim.acquired_at,true);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err);
      logger.warn("[dev.pipeline] envio inline falhou", { error: message });
      let revoked = false;
      if (err instanceof StaleServiceBoundaryError) {
        const {data: fact,error: failureOfRead} = await admin.rpc("fn_autonomous_turn_revoked", {
          p_org: job.organization_id, p_job: job.id,
        });
        if (failureOfRead) throw failureOfRead;
        revoked = fact === true;
      }
      if (err instanceof InactiveOrgError || revoked) {


        const { error: failureOfDiscard } = await admin.rpc("fn_followup_turno_descartado", { p_org: job.organization_id, p_job: job.id });
        if (failureOfDiscard) throw failureOfDiscard;
      }
      await settle(job.organization_id,job.id,jobClaim.acquired_at,err instanceof StaleServiceBoundaryError||err instanceof InactiveOrgError,message,
        err instanceof CalendarDeferredError
          ? { retryAt: err.protection.reavaliar_em ?? null, hold: err.protection.motivo !== "leitura_indisponivel" }
          : undefined);
    }
  }
  return sent;
}
