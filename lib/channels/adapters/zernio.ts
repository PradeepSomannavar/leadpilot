import { createAdminClient } from "@/lib/supabase/admin";
import type { FetchedMedia } from "@/lib/messaging/media/types";

import { resolveZernioCreds } from "../zernio/credentials";
import { zernioTemplateOps } from "../zernio/templates";
import { zernioReportConversion } from "../zernio/conversoes";
import { parametrosDoParceiro } from "../zernio/parametros-do-modelo";
import type { TemplateContract } from "../meta/template-contract";
import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { zernioMediaFetchInit } from "../zernio/webhook";
import { DETALHE_NAO_RECEBE, PREFIXO_ENVIO_RESTRITO } from "../defeito-do-numero";
import { marcaDeEspera, segundosDoRetryAfter } from "../erro-da-plataforma";
import type {
  ChannelAdapter,
  ChannelHealth,
  ChannelTenantScope,
  OutboundEnvelope,
  RecipientInput,
} from "../types";

function toE164Digits(raw: string): string {
  return raw.replace(/\D/g, "");
}

function attachmentFields(env: OutboundEnvelope): Record<string, unknown> {
  if (!env.media) return {};
  const base: Record<string, unknown> = {
    attachmentUrl: env.media.url,
    ...(env.media.filename ? { attachmentName: env.media.filename } : {}),
  };
  const captionLocal: Record<string, unknown> = env.media.caption ? { message: env.media.caption } : {};
  switch (env.kind) {
    case "image":
      return { ...base, ...captionLocal, attachmentType: "image" };
    case "video":
      return { ...base, ...captionLocal, attachmentType: "video" };
    case "audio":
      return { ...base, attachmentType: "audio", voiceNote: true };
    default:
      return { ...base, ...captionLocal, attachmentType: "file" };
  }
}

export const zernioAdapter: ChannelAdapter = {
  provider: "zernio",

  resolveRecipient(input: RecipientInput): string | null {
    if (input.isGroup) return null;

    const ofIdentity = input.waIdentity?.startsWith("phone:")
      ? input.waIdentity.slice("phone:".length)
      : null;
    const rawLocal = ofIdentity ?? input.phoneNumber ?? null;
    if (rawLocal) {
      const digits = toE164Digits(rawLocal);
      if (digits.length > 0) return digits;
    }

    const opaque = input.waIdentity?.includes(":")
      ? input.waIdentity.slice(input.waIdentity.indexOf(":") + 1)
      : null;
    return opaque && opaque.length > 0 ? opaque : null;
  },

  isConfigured(): boolean {
    return true;
  },

  async send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }> {
    if (envelope.kind === "contact") {
      throw new Error("zernio_contact_not_supported: sending a contact card isn't supported on this channel.");
    }
    const admin = createAdminClient();
    const creds = await resolveZernioCreds(admin, {
      organizationId: envelope.organizationId,
      accountId: envelope.sessionRef,
    });
    if (!creds) {
      throw new Error(
        "zernio_not_configured: no credential for this account (neither in the session nor in the environment).",
      );
    }

    if (!envelope.providerConversationId) {
      throw new Error(
        "zernio_no_conversation: free-form sending requires the provider's thread; open the conversation with a template first (the thread arrives in the webhook).",
      );
    }

    const url =
      `${creds.baseUrl}/v1/inbox/conversations/` +
      `${encodeURIComponent(envelope.providerConversationId)}/messages`;

    const body: Record<string, unknown> = {
      accountId: creds.accountId,
      ...(envelope.media ? attachmentFields(envelope) : { message: envelope.body ?? "" }),
      ...(envelope.replyToExternalId ? { replyTo: envelope.replyToExternalId } : {}),
    };

    await envelope.beforeSend?.();
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const json = (await res.json().catch(() => null)) as {
      success?: boolean;
      data?: { messageId?: string };
      error?: string;
      code?: string;
      platformError?: { code?: number | string } | null;
    } | null;

    if (!res.ok || json?.success === false) {
      const detailLocal = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
      const codeOfPlatform = String(json?.platformError?.code ?? "");
      if (
        res.status === 429 ||
        String(json?.code ?? "") === "131056" ||
        codeOfPlatform === "131056" ||
        `${detailLocal}`.includes("131056")
      ) {
        const wait = res.status === 429 ? segundosDoRetryAfter(res.headers?.get("retry-after")) : null;
        throw new Error(`zernio_throttled: ${res.status} ${detailLocal}${marcaDeEspera(wait)}`.trim());
      }
      throw new Error(`zernio_send_failed: ${res.status} ${detailLocal}`.trim());
    }

    return { externalId: json?.data?.messageId ?? null };
  },

  async sendTemplate(input: ChannelTenantScope & {
    beforeSend?: () => Promise<void>;
    sessionRef: string;
    to: string;
    name: string;
    language: string;
    values: Record<string, string>;
    contrato?: TemplateContract | null;
  }): Promise<{ externalId: string | null }> {
    const admin = createAdminClient();
    const creds = await resolveZernioCreds(admin, {
      organizationId: input.organizationId,
      accountId: input.sessionRef,
    });
    if (!creds) {
      throw new Error(
        "zernio_not_configured: no credential for this account (neither in the session nor in the environment).",
      );
    }

    const { templateParams: params, headerMedia, templateButtonParams } = parametrosDoParceiro(
      input.contrato ?? null,
      input.values,
    );

    await input.beforeSend?.();
    const res = await fetch(`${creds.baseUrl}/v1/inbox/conversations`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        accountId: creds.accountId,
        participantId: input.to,
        templateName: input.name,
        ...(input.language ? { templateLanguage: input.language } : {}),
        ...(params.length ? { templateParams: params } : {}),
        ...(headerMedia ? { headerMedia } : {}),
        ...(templateButtonParams ? { templateButtonParams } : {}),
      }),
    });

    const json = (await res.json().catch(() => null)) as {
      success?: boolean;
      data?: { messageId?: string };
      error?: string;
      code?: string;
      platformError?: { code?: number | string };
    } | null;

    if (!res.ok || json?.success === false) {
      const detailLocal2 = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
      const platform =
        json?.platformError?.code !== undefined ? ` [plataforma:${json.platformError.code}]` : "";
      throw new Error(`zernio_template_failed: ${res.status} ${detailLocal2}${platform}`.trim());
    }

    return { externalId: json?.data?.messageId ?? null };
  },

  async fetchInboundMedia(input: ChannelTenantScope & {
    sessionRef: string;
    url: string;
    hintMime?: string | null;
  }): Promise<FetchedMedia> {
    const admin = createAdminClient();
    const creds = await resolveZernioCreds(admin, {
      organizationId: input.organizationId,
      accountId: input.sessionRef,
    });
    if (!creds) throw new Error("zernio_not_configured: no credential to download the media.");

    assertSafeOutboundUrl(input.url);
    await assertSafeResolvedDestination(new URL(input.url).hostname);

    const res = await fetch(input.url, zernioMediaFetchInit(creds.apiKey));
    if (!res.ok) {
      throw new Error(`zernio_media_failed: ${res.status} ${res.statusText}`.trim());
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    const mime = res.headers.get("content-type")?.split(";")[0]?.trim() || input.hintMime || "application/octet-stream";
    return { buffer, mime };
  },

  async checkHealth(
    input: ChannelTenantScope & { sessionRef: string },
  ): Promise<ChannelHealth> {
    const admin = createAdminClient();
    const creds = await resolveZernioCreds(admin, {
      organizationId: input.organizationId,
      accountId: input.sessionRef,
    });
    if (!creds) return { reachable: false, status: null, detail: "sem_credencial_para_a_sessao" };

    let res: Response;
    try {
      res = await fetch(
        `${creds.baseUrl}/v1/accounts/${encodeURIComponent(creds.accountId)}/health`,
        {
          headers: { Authorization: `Bearer ${creds.apiKey}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : "erro_desconhecido";
      return { reachable: false, status: null, detail: detail.slice(0, 200) };
    }

    if (res.status === 401 || res.status === 403) {
      return { reachable: true, status: "FAILED", detail: null };
    }
    if (res.status === 404) {
      return { reachable: true, status: "STOPPED", detail: null };
    }
    if (!res.ok) {
      return { reachable: false, status: null, detail: `provedor_respondeu_${res.status}` };
    }

    const json = (await res.json().catch(() => null)) as {
      status?: string;
      platformConnection?: {
        status?: string;
        phoneStatus?: string | null;
        metaError?: { code?: number; subcode?: number; message?: string } | null;
        inboundWebhookSubscribed?: boolean | null;
      } | null;
      messagingRestriction?: { code?: number | null; subcode?: number | null } | null;
    } | null;

    const link = json?.platformConnection;

    const restriction = json?.messagingRestriction;
    const restrictionCode =
      restriction && typeof restriction === "object"
        ? (restriction.code ?? restriction.subcode ?? "desconhecido")
        : null;
    const ofStanding = (): ChannelHealth => {
      if (link?.inboundWebhookSubscribed === false) {
        return { reachable: true, status: "WORKING", detail: DETALHE_NAO_RECEBE };
      }
      if (restrictionCode !== null) {
        return { reachable: true, status: "WORKING", detail: `${PREFIXO_ENVIO_RESTRITO}${restrictionCode}` };
      }
      const defectsWithoutMeasurement = [
        ...(link?.inboundWebhookSubscribed === true ? [] : (["nao_recebe"] as const)),
        ...(restriction === undefined ? (["envio_restrito"] as const) : []),
      ];
      return {
        reachable: true,
        status: "WORKING",
        detail: null,
        ...(defectsWithoutMeasurement.length > 0 ? { defeitosSemMedida: defectsWithoutMeasurement } : {}),
      };
    };

    if (link?.status === "disconnected") {
      const e = link.metaError;
      const detail = e?.code ? `meta_${e.code}${e.subcode ? `_${e.subcode}` : ""}` : "meta_recusou_o_numero";
      return { reachable: true, status: "FAILED", detail };
    }
    if (link?.status === "unknown") {
      return { reachable: false, status: null, detail: "sonda_do_elo_meta_inconclusiva" };
    }
    if (link?.status === "connected") return ofStanding();

    return json?.status === "error"
      ? { reachable: true, status: "FAILED", detail: "conta_em_erro" }
      : ofStanding();
  },

  templates: zernioTemplateOps,

  reportConversion: zernioReportConversion,

  codes: {
    notConfigured: "zernio_not_configured",
    sendFailed: "zernio_error",
    unknownError: "zernio_unknown",
    throttled: "zernio_throttled",
  },
};
