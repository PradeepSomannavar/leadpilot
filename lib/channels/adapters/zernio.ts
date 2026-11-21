/** Adapter do canal intermediado — o transporte de um BSP. */
import { createAdminClient } from "@/lib/supabase/admin";
import type { FetchedMedia } from "@/lib/messaging/media/types";

import { resolveZernioCreds } from "../zernio/credentials";
import { zernioTemplateOps } from "../zernio/templates";
import { zernioReportConversion } from "../zernio/conversoes";
import { parametrosDoParceiro } from "../zernio/parametros-do-modelo";
import type { TemplateContract } from "../meta/template-contract";
import { assertDestinoResolvidoSeguro } from "@/lib/automation/outbound-ip";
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

/** Só dígitos. `+595 (99) 173-3685` → `595991733685`. */
function toE164Digits(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** `kind` do envelope → o par (attachmentType, voiceNote) que a API espera. */
function attachmentFields(env: OutboundEnvelope): Record<string, unknown> {
  if (!env.media) return {};
  const base: Record<string, unknown> = {
    attachmentUrl: env.media.url,
    ...(env.media.filename ? { attachmentName: env.media.filename } : {}),
  };
  // A legenda só acompanha o anexo que vira MENSAGEM. Numa nota de voz ela
  // sobra:
  const legenda: Record<string, unknown> = env.media.caption ? { message: env.media.caption } : {};
  switch (env.kind) {
    case "image":
      return { ...base, ...legenda, attachmentType: "image" };
    case "video":
      return { ...base, ...legenda, attachmentType: "video" };
    case "audio":
      // `voiceNote: true` é o que faz virar BOLHA DE VOZ. A API aceita a flag
      // mas NÃO converte: exige ogg/opus mono, igual ao canal oficial.
      return { ...base, attachmentType: "audio", voiceNote: true };
    default:
      return { ...base, ...legenda, attachmentType: "file" };
  }
}

export const zernioAdapter: ChannelAdapter = {
  provider: "zernio",

  /** Telefone em dígitos — é o `participantId` da API. */
  resolveRecipient(input: RecipientInput): string | null {
    if (input.isGroup) return null;

    const doIdentity = input.waIdentity?.startsWith("phone:")
      ? input.waIdentity.slice("phone:".length)
      : null;
    const bruto = doIdentity ?? input.phoneNumber ?? null;
    if (bruto) {
      const digitos = toE164Digits(bruto);
      if (digitos.length > 0) return digitos;
    }

    // Sem telefone, devolve o id opaco da plataforma em vez de `null`.
    const opaco = input.waIdentity?.includes(":")
      ? input.waIdentity.slice(input.waIdentity.indexOf(":") + 1)
      : null;
    return opaco && opaco.length > 0 ? opaco : null;
  },

  /**
   * SEMPRE `true`, e isso não é preguiça: para este canal a pergunta não tem
   * resposta síncrona honesta.
   */
  isConfigured(): boolean {
    // Sempre `true`, e NÃO `zernioCredsFromEnv() !== null` — que é o que a
    // `main` trazia.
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
    // LANÇA, não devolve null: com `isConfigured` sempre true, quem desiste é
    // este ponto — e `{externalId:
    if (!creds) {
      throw new Error(
        "zernio_not_configured: no credential for this account (neither in the session nor in the environment).",
      );
    }

    // Sem thread conhecida não há envio livre. Falhar aqui, com mensagem que
    // nomeia o motivo, é melhor que montar uma URL com `undefined` e receber um …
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
      // `replyTo` recebe o id que a PLATAFORMA conhece — para WhatsApp, o
      // `wamid`.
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
      // O `code` do provider entra na mensagem quando existe: é ele que
      // distingue "fora da janela" de "número bloqueado" de "conta suspensa", e …
      const detalhe = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
      // Dois avisos de VELOCIDADE, e nenhum diz que a mensagem está errada —
      // por isso o código próprio, que o handler traduz em `queued` (e numa …
      const codigoDaPlataforma = String(json?.platformError?.code ?? "");
      if (
        res.status === 429 ||
        String(json?.code ?? "") === "131056" ||
        codigoDaPlataforma === "131056" ||
        `${detalhe}`.includes("131056")
      ) {
        const espera = res.status === 429 ? segundosDoRetryAfter(res.headers?.get("retry-after")) : null;
        throw new Error(`zernio_throttled: ${res.status} ${detalhe}${marcaDeEspera(espera)}`.trim());
      }
      throw new Error(`zernio_send_failed: ${res.status} ${detalhe}`.trim());
    }

    // 201 ao abrir a conversa, 200 ao responder nela — os dois caminhos
    // devolvem a mesma forma, então quem lê não precisa saber qual foi.
    return { externalId: json?.data?.messageId ?? null };
  },

  /** Manda uma definição aprovada — e, com ela, REABRE a janela de 24h. */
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

    // A ordem e o lugar de cada valor saem do CONTRATO conferido: cabeçalho,
    // corpo e sufixo de link numa lista plana;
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
      const detalhe = json?.code ? `${json.code}: ${json.error ?? ""}` : (json?.error ?? res.statusText);
      // O código da PLATAFORMA (131050, 132015…) vai marcado no texto:
      const plataforma =
        json?.platformError?.code !== undefined ? ` [plataforma:${json.platformError.code}]` : "";
      throw new Error(`zernio_template_failed: ${res.status} ${detalhe}${plataforma}`.trim());
    }

    return { externalId: json?.data?.messageId ?? null };
  },

  /** Baixa o anexo que o cliente mandou. */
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

    // A URL do anexo vem do PAYLOAD do webhook, e este fetch leva a API key do
    // tenant no Authorization.
    assertSafeOutboundUrl(input.url);
    await assertDestinoResolvidoSeguro(new URL(input.url).hostname);

    const res = await fetch(input.url, zernioMediaFetchInit(creds.apiKey));
    if (!res.ok) {
      // 400 costuma ser mídia já descartada pela plataforma, e 401 credencial —
      // desfechos diferentes, e o status no erro é o que distingue os dois para …
      throw new Error(`zernio_media_failed: ${res.status} ${res.statusText}`.trim());
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    // O `content-type` da resposta manda sobre a dica do webhook: é o que o
    // arquivo REALMENTE é, e é ele que vai no `contentType` do upload.
    const mime = res.headers.get("content-type")?.split(";")[0]?.trim() || input.hintMime || "application/octet-stream";
    return { buffer, mime };
  },

  /** Pergunta ao provedor se a conta ainda está de pé. */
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
      // Teto de espera: sem ele, um provedor que pendura a conexão pendura o
      // cron junto, e a varredura de saúde deixa de rodar para TODAS as sessões.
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

    const elo = json?.platformConnection;

    // De pé, mas não inteiro: o detalhe diz o quê, e o status continua WORKING.
    // Não receber vem antes: é o defeito que ninguém vê — o envio segue saindo.
    const restricao = json?.messagingRestriction;
    const restricaoCodigo =
      restricao && typeof restricao === "object"
        ? (restricao.code ?? restricao.subcode ?? "desconhecido")
        : null;
    const dePe = (): ChannelHealth => {
      if (elo?.inboundWebhookSubscribed === false) {
        return { reachable: true, status: "WORKING", detail: DETALHE_NAO_RECEBE };
      }
      if (restricaoCodigo !== null) {
        return { reachable: true, status: "WORKING", detail: `${PREFIXO_ENVIO_RESTRITO}${restricaoCodigo}` };
      }
      // Sem defeito à vista não é número inteiro: só `true` descarta o defeito de
      // recebimento, e só a chave presente (mesmo `null`) descarta a restrição.
      const defeitosSemMedida = [
        ...(elo?.inboundWebhookSubscribed === true ? [] : (["nao_recebe"] as const)),
        ...(restricao === undefined ? (["envio_restrito"] as const) : []),
      ];
      return {
        reachable: true,
        status: "WORKING",
        detail: null,
        ...(defeitosSemMedida.length > 0 ? { defeitosSemMedida } : {}),
      };
    };

    if (elo?.status === "disconnected") {
      const e = elo.metaError;
      // O código da Meta no detalhe, NUNCA a mensagem crua inteira: ela é longa
      // e às vezes carrega identificadores que não têm por que entrar num aviso.
      const detail = e?.code ? `meta_${e.code}${e.subcode ? `_${e.subcode}` : ""}` : "meta_recusou_o_numero";
      return { reachable: true, status: "FAILED", detail };
    }
    if (elo?.status === "unknown") {
      return { reachable: false, status: null, detail: "sonda_do_elo_meta_inconclusiva" };
    }
    if (elo?.status === "connected") return dePe();

    // Sem `platformConnection`: decide pelo veredito geral da conta.
    return json?.status === "error"
      ? { reachable: true, status: "FAILED", detail: "conta_em_erro" }
      : dePe();
  },

  /** Gestão das definições aprovadas — ver `../zernio/templates.ts`. */
  templates: zernioTemplateOps,

  /** Venda reportada à Meta pela ponte do provedor — ver `../zernio/conversoes.ts`. */
  reportConversion: zernioReportConversion,

  codes: {
    notConfigured: "zernio_not_configured",
    sendFailed: "zernio_error",
    unknownError: "zernio_unknown",
    // O pedido de DESACELERAR (131056 da plataforma, 429 do provedor). Código
    // próprio porque o desfecho é outro — ver o ramo de `send` acima.
    throttled: "zernio_throttled",
  },
};
