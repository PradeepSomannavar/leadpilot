



import { generateText } from "ai";
import type pg from "pg";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import { callProvider } from "@/lib/ai/log-invocation";
import { effectiveVision } from "@/lib/ai/points/capability-in-effective";
import { AUDIO_TRANSCRIPTION_POINT, IMAGE_VISION_POINT } from "@/lib/ai/points/record";
import { costCents, type TokenUsage } from "@/lib/agent-engine/edge/llm/pricing";
import { modelCostOutsideEngine } from "@/lib/agent-engine/edge/llm/catalog-pricing";
import {
  applyBudget,
  LlmBudgetExceededError,
  normalizeError,
  outputCap,
  organizationOutputCap,
} from "@/lib/agent-engine/edge/llm/run-model-call";
import { normalizeBudgetKey } from "@/lib/agent-engine/edge/llm/budget";
import { installationBudgetKey } from "@/lib/installation/behavior";
import {
  resolveOrgLlmConfig,
  type LlmEdgeConfig,
  type OrgLlmConfig,
} from "@/lib/agent-engine/edge/llm/credentials";
import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { createPool } from "@/lib/agent-engine/db/pool";
import { env } from "@/lib/env";
import type { EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import { UNREAD_MARKER, DERIVABLE_TYPES } from "@/lib/messaging/media/derivable";
import { deriveVideoText } from "@/lib/messaging/media/video-derive";
import {
  decideTranscription,
  type TranscriptionDecision,
  type TranscriptionOrigin,
} from "@/lib/messaging/media/transcricao-ladder";
import { TranscriptionTooLargeError, type TranscriptionProvider } from "@/lib/messaging/media/transcription";
import { logger } from "@/lib/logger";
import { validateProviderModelPair } from "@/lib/ai/pair-provider-template";
import { reactToReferralCompletion } from "@/lib/escalation/technical-handoff";
import { createAdminClient } from "@/lib/supabase/admin";
import { destinationRejectionReason } from "@/lib/automation/internal-destinations-authorized";
import { TECHNICAL_DETAIL } from "@/lib/event-log/dead-letter-event-notice";
import { REDACTED_MESSAGE } from "@/lib/lgpd/cascata";
import { readConversationPersonalStatus } from "@/lib/contacts/personal-contact";
import { evaluateSpokenRequests } from "@/workers/media-derive-worker.requests";

export const MEDIA_DERIVE_CONSUMER_KEY = "media_derive_v1";
const DRAIN_MAX_ATTEMPTS = 5;





let pool: pg.Pool | null = null;
function derivePool(): pg.Pool {
  if (!pool) pool = createPool(process.env.SUPABASE_DB_URL ?? "");
  return pool;
}

interface MessageRow {
  id: string;
  organization_id: string;

  conversation_id: string;
  type: string;
  media_mime: string | null;
  media_storage_path: string | null;
  media_derived_status: string | null;




  metadata: Record<string, unknown> | null;

  direction: string | null;

  sent_via: string | null;

  created_at: string | null;
}





const SENT_BY_PERSON: ReadonlySet<string> = new Set(["user", "external_device"]);

export async function deriveMessageMedia(row: EventRow): Promise<HandlerResult> {
  const consumer_key = MEDIA_DERIVE_CONSUMER_KEY;
  const messageId = (row.payload.message_id as string | undefined) ?? row.entity_id;
  if (!messageId) return { consumer_key, status: "skipped", detail: "no message_id" };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("messages")
    .select(
      "id, organization_id, conversation_id, type, media_mime, media_storage_path, media_derived_status, metadata, direction, sent_via, created_at",
    )
    .eq("id", messageId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return { consumer_key, status: "error", detail: error.message };

  const msg = data as MessageRow | null;
  if (!msg) return { consumer_key, status: "skipped", detail: "no media" };


  const markSkipped = async (detail: string): Promise<HandlerResult> => {
    try {
      const { error } = await admin.from("messages")
        .update({ media_derived_status: "skipped" })
        .eq("id", msg.id).eq("organization_id", msg.organization_id);
      if (!error) return { consumer_key, status: "skipped", detail };
    } catch {

    }
    return { consumer_key, status: "error", detail: "skip_status_update_failed" };
  };



  if (msg.media_storage_path && !isMediaPathInOrganization(msg.media_storage_path, row.organization_id)) {
    return markSkipped("invalid_media_path");
  }



  if (msg.metadata?.media_status === "expired") return markSkipped("expired by retention");

  if (!msg.media_storage_path) return markSkipped("no media");
  if (msg.media_derived_status === "ready") return { consumer_key, status: "skipped", detail: "already derived" };


  const ownerOfMedia = await readConversationPersonalStatus(admin, {
    organizationId: msg.organization_id,
    conversationId: msg.conversation_id,
  });


  if (ownerOfMedia.erro) {
    logger.warn("[media-derive] leitura de is_personal falhou; a mídia não vai ao provedor", {
      organization_id: msg.organization_id,
      conversation_id: msg.conversation_id,
      detail: ownerOfMedia.erro,
    });
    return { consumer_key, status: "error", detail: "personal_check_failed" };
  }
  if (ownerOfMedia.pessoal) return markSkipped("contato pessoal");

  if (!DERIVABLE_TYPES.has(msg.type)) return { consumer_key, status: "skipped", detail: `type ${msg.type}` };


  if (msg.type === "video") {
    const { data: flag } = await admin
      .from("ai_agent_versions")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("status", "published")
      .eq("video_frames_enabled", true)
      .limit(1)
      .maybeSingle();
    if (!flag) return markSkipped("video_frames_disabled");
  }


  const labelType =
    ({ image: "imagem", audio: "áudio", document: "documento", video: "vídeo" } as Record<
      string,
      string
    >)[msg.type] ?? "mídia";



  const markFailed = async (reason: string) => {
    return admin.from("messages")
      .update({
        media_derived_text: UNREAD_MARKER,
        media_derived_status: "failed",
        metadata: { ...(msg.metadata ?? {}), media_derived_reason: reason },
      })
      .eq("id", msg.id).eq("organization_id", msg.organization_id)



      .filter("body", "isdistinct", REDACTED_MESSAGE);
  };

  try {
    const dl = await admin.storage.from("whatsapp-media").download(msg.media_storage_path);
    if (dl.error || !dl.data) throw new Error(`storage_download_failed: ${dl.error?.message ?? "no_data"}`);
    const buffer = Buffer.from(await dl.data.arrayBuffer());


    const llmCfg: LlmEdgeConfig = {
      anthropicApiKey: process.env.ANTHROPIC_API_KEY,
      openaiApiKey: process.env.OPENAI_API_KEY,


      openrouterApiKey: process.env.OPENROUTER_API_KEY,
      cacheTtl: "1h",
    };



    const bindingOfView = await lerBindingDoPonto(admin, row.organization_id, "visao_de_imagem");

    let baseUrlOfView: string | null = null;
    let llm: Awaited<ReturnType<typeof resolveOrgLlmConfig>> | null = null;


    let originTemplate = "padrao";

    if (bindingOfView) {
      try {
        const withBinding = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id, {
          provider: bindingOfView.provider,
          credentialId: bindingOfView.credential_id,
        });
        llm = { ...withBinding, defaultModel: bindingOfView.model_id };
        originTemplate = "binding";


        baseUrlOfView = bindingOfView.base_url;
      } catch (err) {


        logger.warn("[media-derive] binding de visão sem credencial utilizável; usando o padrão da org", {
          organization_id: row.organization_id,
          provider: bindingOfView.provider,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!llm) {
      llm = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id);
    }



    const needsTranscription = msg.type === "audio" || msg.type === "video";
    let conversation: Awaited<ReturnType<typeof resolveOrgLlmConfig>> | null = llm;
    if (needsTranscription && bindingOfView) {


      try {
        conversation = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id);
      } catch {
        conversation = null;
      }
    }



    const keyOpenai = async (): Promise<string | null> => {
      if (llm.provider === "openai") return llm.apiKey;
      try {
        const oa = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id, {
          provider: "openai",
        });
        return oa.apiKey;
      } catch {
        return null;
      }
    };



    const decision: TranscriptionDecision = await decideTranscription({
      conversa:
        needsTranscription && conversation
          ? { provider: conversation.provider, apiKey: conversation.apiKey, modelId: conversation.defaultModel }
          : null,
      chaveOpenai: keyOpenai,

      elevenlabsEscolhido: async () => {
        if (!needsTranscription) return null;
        const binding = await lerBindingDoPonto(admin, row.organization_id, "transcricao_de_audio");
        if (binding?.provider !== "elevenlabs") return null;
        try {
          const el = await resolveOrgLlmConfig(derivePool(), llmCfg, row.organization_id, {
            provider: "elevenlabs",
            credentialId: binding.credential_id,
          });
          return { apiKey: el.apiKey, modelId: binding.model_id || "scribe_v1" };
        } catch (err) {
          logger.warn("[media-derive] ElevenLabs escolhido para transcrever, sem credencial utilizável; seguindo a escada", {
            organization_id: row.organization_id,
            error: err instanceof Error ? err.message : String(err),
          });
          return null;
        }
      },
    });
    logger.info("[media-derive] transcrição resolvida", {
      organization_id: row.organization_id,
      origem: decision.origem,
      motivo: decision.motivo,
    });



    if (msg.type === "audio" && !decision.transcriber) {
      await markFailed(decision.motivo);
      await warnMediaNotRead(
        msg.organization_id,
        labelType,
        decision.motivo,
        "Add the organization's conversation provider key (AI Providers) or the OpenAI key that transcribes — after that the next voice note turns into text again.",
      );
      return { consumer_key, status: "ok", detail: `transcricao_indisponivel: ${decision.origem}` };
    }



    const keyIsOfInstallation = llm.origemDaChave === "chave_da_instalacao";



    const deps = buildDeriveDeps(llm, decision, row.organization_id, admin, baseUrlOfView, keyIsOfInstallation, originTemplate);

    const text = await deriveMediaText(msg.type, buffer, msg.media_mime ?? "application/octet-stream", deps);



    if (msg.type === "audio" && !text.trim()) {
      const reason =
        `the model returned an empty audio transcription (${decision.origem}: ${decision.motivo})`;
      await markFailed(reason);
      await warnMediaNotRead(
        msg.organization_id,
        labelType,
        reason,
        "The provider responded without text. Check the model in AI Providers: if it accepts audio but returns empty, switch to another model with audio capability.",
      );
      return { consumer_key, status: "ok", detail: "transcricao_vazia" };
    }



    const { data: recorded, error: errorOfRecording } = await admin
      .from("messages")
      .update({ media_derived_text: text, media_derived_status: "ready" })
      .eq("id", msg.id)
      .eq("organization_id", msg.organization_id)
      .filter("body", "isdistinct", REDACTED_MESSAGE)
      .select("id");
    if (errorOfRecording) return { consumer_key, status: "error", detail: errorOfRecording.message };
    if (!recorded || recorded.length === 0) {
      return { consumer_key, status: "skipped", detail: "message_redacted" };
    }


    await reactToReferralCompletion(admin, {
      organizationId: msg.organization_id,
      conversationId: msg.conversation_id,
      messageId: msg.id,
      requestId: row.id,
    });


    if (
      msg.type === "audio" &&
      msg.direction === "inbound" &&
      !SENT_BY_PERSON.has(msg.sent_via ?? "") &&
      text.trim() !== ""
    ) {
      await evaluateSpokenRequests(admin, {
        organizationId: msg.organization_id,
        messageId: msg.id,
        conversationId: msg.conversation_id,
        transcricao: text,
        recebidaEm: msg.created_at ?? null,
      });
    }
    return { consumer_key, status: "ok" };
  } catch (err) {
    if (err instanceof TranscriptionTooLargeError) {
      const reason = "the audio exceeds OpenRouter's 25 MB transcription limit and wasn't sent to the service";
      try {
        const { error } = await markFailed(reason);
        if (error) return { consumer_key, status: "error", detail: "failed_status_update_failed" };
      } catch {
        return { consumer_key, status: "error", detail: "failed_status_update_failed" };
      }
      await warnMediaNotRead(
        msg.organization_id, labelType, reason,
        "Send a smaller audio, up to 25 MB, so the content can be transcribed.",
      );
      return { consumer_key, status: "skipped", detail: "transcription_audio_too_large" };
    }
    const detail = err instanceof Error ? err.message : String(err);
    if (row.attempts >= DRAIN_MAX_ATTEMPTS - 1) {
      logger.error("[media-derive] failed permanently", { message_id: msg.id, detail });
      await markFailed(
        `the derivation of ${labelType} failed on every attempt: ${detail.slice(0, 200)}`,
      );


      await warnMediaNotRead(
        msg.organization_id,
        labelType,
        "reading failed on every attempt, when opening the file or calling the AI provider",
        "The file's content didn't reach the agent. From the next message on it knows there was a file it couldn't read, and replies saying so instead of guessing what was in it.",
        detail.slice(0, 200),
      );
    }
    return { consumer_key, status: "error", detail };
  }
}


async function lerBindingDoPonto(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  purpose: string,
): Promise<{
  provider: string;
  model_id: string;
  credential_id: string | null;
  base_url: string | null;
} | null> {
  const { data, error } = await admin
    .from("ai_purpose_bindings")
    .select("provider, model_id, credential_id, base_url")
    .eq("organization_id", organizationId)
    .eq("purpose", purpose)
    .eq("is_enabled", true)
    .maybeSingle();
  if (error) {
    logger.warn("[media-derive] não consegui ler o binding do ponto", {
      organization_id: organizationId,
      purpose,
      error: error.message,
    });
    return null;
  }
  return (
    (data as {
      provider: string;
      model_id: string;
      credential_id: string | null;
      base_url: string | null;
    } | null) ?? null
  );
}

function buildDeriveDeps(
  llm: Pick<OrgLlmConfig, "provider" | "apiKey" | "defaultModel" | "orcamento" | "orcamentoIndisponivelPorque" | "origemDaChave" | "params">,
  decision: TranscriptionDecision,
  orgId: string,
  admin: ReturnType<typeof createAdminClient>,


  baseUrlOfView: string | null = null,
  keyIsOfInstallation = false,


  originTemplate = "padrao",
): DeriveDeps {
  const registry = createDefaultRegistry();


  const catalog = async (): Promise<boolean | null> => {
    const { data } = await admin
      .from("ai_models")
      .select("supports_vision")
      .eq("provider", llm.provider)
      .eq("model_id", llm.defaultModel ?? "")
      .is("deprecated_at", null)
      .maybeSingle();
    return data?.supports_vision ?? null;
  };


  const blockedByCeiling = async (d: {
    tipo: "imagem" | "áudio";
    oQueNaoSaiu: string;
    purpose: string;
    provider: string;
    model: string;
    origem: string;
  }): Promise<boolean> => {
    try {
      await applyBudget({
        db: derivePool(),
        organizationId: orgId,
        orcamentoDaConfig: llm.orcamento,
        orcamentoIndisponivelPorque: llm.orcamentoIndisponivelPorque,

        chave: installationBudgetKey(normalizeBudgetKey(env.AI_BUDGET_ENFORCEMENT)),

        origemDaChave: llm.origemDaChave,
        purpose: d.purpose,
        provider: d.provider,
        model: d.model,
        origem: d.origem,
        input: { tenantId: orgId },
        log: logger,
      });
      return false;
    } catch (err) {
      if (!(err instanceof LlmBudgetExceededError)) throw err;
      await warnMediaNotRead(
        orgId,
        d.tipo,
        `this month's AI spending limit was reached and the AI is set to stop at it, so ${d.oQueNaoSaiu} to the provider`,
        "While the limit applies, the AI doesn't reply either: conversations go to the human support queue.",
        undefined,
        "To fix it, raise the limit or turn off the stop in AI Usage › Budget.",
      );
      return true;
    }
  };
  const describeImage: DeriveDeps["describeImage"] = async (buffer, mime) => {


    const view = await effectiveVision({
      provider: llm.provider,
      modelId: llm.defaultModel ?? "",
      catalogo: catalog,
    });
    const visionCapable = view.enxerga;


    if (!visionCapable) {


      const reason = view.sabemos
        ? `the model ${llm.defaultModel ?? "configurado"} doesn't see images`
        : `I don't know whether the model ${llm.defaultModel ?? "configurado"} sees images, so I didn't risk sending the photo — choose a model from the catalog in AI Agent → Providers`;
      await warnMediaNotRead(orgId, "imagem", reason);
      return UNREAD_MARKER;
    }


    if (baseUrlOfView && keyIsOfInstallation) {
      await warnMediaNotRead(
        orgId,
        "imagem",
        "the AI address set for this company is only used with its own credential: add the company's key in AI Agent and Providers, or remove the custom address to go back to the installation's default provider",
      );
      return UNREAD_MARKER;
    }
    if (baseUrlOfView) {
      const refusal = await destinationRejectionReason(baseUrlOfView, "organizacao");
      if (refusal) {
        await warnMediaNotRead(
          orgId,
          "imagem",
          "the address set for vision wasn't accepted as a destination, so I didn't send the image or the key there — check the provider's address in AI Agent and Providers; an address chosen by the company can't point to the server's internal network",
          undefined,
          refusal,
        );
        return UNREAD_MARKER;
      }
    }
    const factory = registry[llm.provider];
    if (!factory) {
      await warnMediaNotRead(orgId, "imagem", `the provider ${llm.provider} isn't available on this installation`);
      return UNREAD_MARKER;
    }


    const pairOfView = validateProviderModelPair(llm.provider, llm.defaultModel ?? "");
    if (!pairOfView.valido) {
      logger.warn("ia: par provedor+modelo recusado antes da chamada", {
        organization_id: orgId,
        purpose: "visao_de_imagem",
        provider: llm.provider,
        model: llm.defaultModel ?? "",
        origem_da_configuracao: originTemplate,
        motivo: pairOfView.motivo,
      });
      await warnMediaNotRead(orgId, "imagem", pairOfView.motivo);
      return UNREAD_MARKER;
    }
    const template = llm.defaultModel ?? "";


    if (
      await blockedByCeiling({
        tipo: "imagem",
        oQueNaoSaiu: "the photo wasn't sent",
        purpose: IMAGE_VISION_POINT,
        provider: llm.provider,
        model: template,
        origem: originTemplate,
      })
    ) {
      return UNREAD_MARKER;
    }
    const start = Date.now();
    let response: Awaited<ReturnType<typeof generateText>>;
    try {
      response = await generateText({
        model: factory(llm.apiKey, template, baseUrlOfView ?? undefined),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Objectively describe this image in 1-2 sentences, in English, so a sales agent understands what the customer sent." },

              { type: "file", data: buffer, mediaType: mime.split(";")[0]! },
            ],
          },
        ],


        maxOutputTokens: outputCap(organizationOutputCap(llm.params), undefined),
      });
    } catch (err) {
      recordCallOfMedia(admin, orgId, () =>
        rowOfFailure(err, { purpose: IMAGE_VISION_POINT, provider: llm.provider, model: template, inicio: start }),
      );
      throw err;
    }
    recordCallOfMedia(admin, orgId, () => {
      const latency_ms = Date.now() - start;
      const use = {
        inputTokens: response.usage.inputTokens ?? 0,
        outputTokens: response.usage.outputTokens ?? 0,
        cacheReadTokens: response.usage.inputTokenDetails.cacheReadTokens ?? 0,
        cacheWriteTokens: response.usage.inputTokenDetails.cacheWriteTokens ?? 0,
      };
      const rowWith = (cost_cents: number | null): CallOfMedia => ({
        purpose: IMAGE_VISION_POINT,
        provider: llm.provider,
        model: template,
        input_tokens: use.inputTokens,
        output_tokens: use.outputTokens,
        cache_read_tokens: use.cacheReadTokens,
        cache_write_tokens: use.cacheWriteTokens,
        cost_cents,
        latency_ms,
      });


      return costWithCatalog(template, llm.provider, use, rowWith);
    });
    return response.text;
  };


  const withoutTranscription: DeriveDeps["transcriber"] = {
    transcribe: async () => {


      await warnMediaNotRead(orgId, "áudio", "an OpenAI key is missing to transcribe");
      return UNREAD_MARKER;
    },
  };


  const transcriberOfService = (
    service: NonNullable<DeriveDeps["transcriber"]>,
  ): DeriveDeps["transcriber"] => ({
    transcribe: async (audio, mime) => {
      const addressDoService = env.TRANSCRIPTION_BASE_URL;
      const refusal = addressDoService
        ? await destinationRejectionReason(addressDoService, "instalacao")
        : null;
      if (refusal) {
        await warnMediaNotRead(
          orgId,
          "áudio",
          "the address set for transcription wasn't accepted as a destination, so I didn't send the audio or the key there — check TRANSCRIPTION_BASE_URL; if the service runs on the internal network, whoever administers the installation allows the address in Administration › Internal destinations",
          undefined,
          refusal,
        );
        return UNREAD_MARKER;
      }
      return service.transcribe(audio, mime);
    },
  });


  const withCost = (service: TranscriptionProvider): TranscriptionProvider =>
    withCostRegistered(service, {
      admin,
      orgId,
      provider:
        decision.origem === "servico_da_instalacao" && env.TRANSCRIPTION_BASE_URL
          ? "desconhecido"
          : decision.anuncio.provider,
      model: decision.anuncio.modelId ?? "desconhecido",
      origem: decision.origem,
    });


  const transcriberTemplate = (service: TranscriptionProvider): TranscriptionProvider => ({
    transcribe: async (audio, mime) => {
      if (
        await blockedByCeiling({
          tipo: "áudio",
          oQueNaoSaiu: "the audio wasn't sent",
          purpose: AUDIO_TRANSCRIPTION_POINT,
          provider: decision.anuncio.provider,
          model: decision.anuncio.modelId ?? "",
          origem: decision.origem,
        })
      ) {
        return UNREAD_MARKER;
      }
      return service.transcribe(audio, mime);
    },
  });
  const transcriber: DeriveDeps["transcriber"] = !decision.transcriber
    ? withoutTranscription
    : decision.origem === "servico_da_instalacao"
      ? transcriberOfService(withCost(decision.transcriber))
      : decision.origem === "modelo_da_organizacao"
        ? transcriberTemplate(withCost(decision.transcriber))
        : withCost(decision.transcriber);
  return {
    transcriber,
    describeImage,
    extractPdf: extractPdfText,

    deriveVideo: (buffer) => deriveVideoText(buffer, { transcriber, describeImage }),
  };
}


interface CallOfMedia {
  purpose: typeof IMAGE_VISION_POINT | typeof AUDIO_TRANSCRIPTION_POINT;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;

  cost_cents: number | null;
  latency_ms: number;




  selection_origin?: TranscriptionOrigin;

  status?: "error";
  error_code?: string;
  error_message?: string;
  http_status?: number | null;
}





function rowOfFailure(
  err: unknown,
  d: {
    purpose: CallOfMedia["purpose"];
    provider: string;
    model: string;
    inicio: number;
    origem?: TranscriptionOrigin;
  },
): CallOfMedia {
  return {
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
    ...(d.origem ? { selection_origin: d.origem } : {}),
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cost_cents: null,
    latency_ms: Date.now() - d.inicio,
    status: "error",
    ...normalizeError(err),
  };
}





const TRANSCRIPTION_SELECTION_ORIGIN_DB: Partial<Record<TranscriptionOrigin, string>> = {
  servico_da_instalacao: "installation_service",
  padrao_openai_compativel: "openai_compatible_default",
  padrao_openrouter: "openrouter_default",
  elevenlabs_escolhido: "selected_elevenlabs",
};

function selectionOriginOfTranscription(origin: TranscriptionOrigin): string {
  return TRANSCRIPTION_SELECTION_ORIGIN_DB[origin] ?? origin;
}

function recordCallOfMedia(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  build: () => CallOfMedia | Promise<CallOfMedia>,
): void {
  const noticeAssembly = (err: unknown) => {
    logger.warn("[media-derive] não consegui montar a linha de custo", {
      organization_id: orgId,
      error: err instanceof Error ? err.message : String(err),
    });
  };
  const write = (rowLocal: CallOfMedia) => {
    try {
      void Promise.resolve(
        admin.from("llm_calls").insert({
          organization_id: orgId,
          status: "ok",
          ...rowLocal,
          ...(rowLocal.selection_origin
            ? { selection_origin: selectionOriginOfTranscription(rowLocal.selection_origin) }
            : {}),
          provider: callProvider(rowLocal.provider, rowLocal.model),
        }),
      ).then(
        ({ error }) => {
          if (error) {
            logger.warn("[media-derive] o banco recusou a linha de custo", {
              organization_id: orgId,
              purpose: rowLocal.purpose,
              error: error.message,
            });
          }
        },
        (err: unknown) => {
          logger.warn("[media-derive] não consegui gravar a linha de custo", {
            organization_id: orgId,
            purpose: rowLocal.purpose,
            error: err instanceof Error ? err.message : String(err),
          });
        },
      );
    } catch (err) {
      noticeAssembly(err);
    }
  };
  let mounted: CallOfMedia | Promise<CallOfMedia>;
  try {
    mounted = build();
  } catch (err) {
    noticeAssembly(err);
    return;
  }


  if (mounted instanceof Promise) void mounted.then(write, noticeAssembly);
  else write(mounted);
}





function costWithCatalog(
  model: string,
  provider: string,
  use: TokenUsage,
  rowWith: (cost_cents: number | null) => CallOfMedia,
): CallOfMedia | Promise<CallOfMedia> {
  const doEngine = costCents(model, use);
  if (doEngine !== null) return rowWith(doEngine);
  return modelCostOutsideEngine(derivePool(), { model, provider, usage: use, log: logger }).then(rowWith);
}





function withCostRegistered(
  service: TranscriptionProvider,
  ctx: {
    admin: ReturnType<typeof createAdminClient>;
    orgId: string;
    provider: string;
    model: string;
    origem: TranscriptionOrigin;
  },
): TranscriptionProvider {
  return {
    transcribe: async (audio, mime) => {
      const start = Date.now();
      let textLocal: string;
      let use: TokenUsage | null = null;
      let costInformed: number | null | undefined;
      try {
        if (service.transcribeMedindo) {
          ({ texto: textLocal, uso: use, custoCents: costInformed } = await service.transcribeMedindo(audio, mime));
        } else {
          textLocal = await service.transcribe(audio, mime);
        }
      } catch (err) {

        if (err instanceof TranscriptionTooLargeError) throw err;
        recordCallOfMedia(ctx.admin, ctx.orgId, () =>
          rowOfFailure(err, {
            purpose: AUDIO_TRANSCRIPTION_POINT,
            provider: ctx.provider,
            model: ctx.model,
            inicio: start,
            origem: ctx.origem,
          }),
        );
        throw err;
      }
      recordCallOfMedia(ctx.admin, ctx.orgId, () => {
        const latency_ms = Date.now() - start;
        const rowWith = (cost_cents: number | null): CallOfMedia => ({
          purpose: AUDIO_TRANSCRIPTION_POINT,
          provider: ctx.provider,
          model: ctx.model,
          selection_origin: ctx.origem,
          input_tokens: use?.inputTokens ?? 0,
          output_tokens: use?.outputTokens ?? 0,
          cache_read_tokens: use?.cacheReadTokens ?? 0,
          cache_write_tokens: use?.cacheWriteTokens ?? 0,
          cost_cents,
          latency_ms,
        });


        if (costInformed !== undefined) return rowWith(costInformed);
        return use ? costWithCatalog(ctx.model, ctx.provider, use, rowWith) : rowWith(null);
      });
      return textLocal;
    },
  };
}



export { UNREAD_MARKER };






export function unreadMediaNoticeText(notice: {
  tipo: string;
  motivo: string;
  consequencia: string;
  detalheTecnico?: string;

  paraResolver?: string;
}): { title: string; body: string } {
  return {
    title: `The agent couldn't read ${notice.tipo} that the customer sent`,
    body:
      `Motivo: ${notice.motivo}. ${notice.consequencia} ` +
      (notice.paraResolver ??
        `To fix it, adjust that point's model in AI Agent → Providers, or add the needed key in Credentials.`) +
      (notice.detalheTecnico ? ` ${TECHNICAL_DETAIL} ${notice.detalheTecnico}` : ""),
  };
}

async function warnMediaNotRead(
  organizationId: string,
  type: string,
  reason: string,




  consequencia = "Meanwhile, the agent replies saying it couldn't open the file.",

  detailTechnical?: string,
  toResolve?: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "unread_media")
      .eq("status", "open")
      .limit(1)
      .maybeSingle();
    if (alreadyOpen) return;



    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: "unread_media",
      severity: "warn",
      ...unreadMediaNoticeText({ tipo: type, motivo: reason, consequencia, detalheTecnico: detailTechnical, paraResolver: toResolve }),
    });


    if (error && error.code !== "23505") {
      logger.warn("[media-derive] o banco recusou o aviso de mídia não lida", {
        organization_id: organizationId,
        error: error.message,
      });
    }
  } catch (err) {
    logger.warn("[media-derive] não consegui abrir o aviso de mídia não lida", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
