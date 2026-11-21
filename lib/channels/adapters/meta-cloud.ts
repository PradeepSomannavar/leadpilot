/** Adapter da WhatsApp Cloud API — o transporte do canal oficial. */
import { createAdminClient } from "@/lib/supabase/admin";
import { metaContactsPayload } from "@/lib/channels/meta/contact-card";
import { graphBaseUrl } from "@/lib/channels/meta/graph-base";
import { metaCloudTemplateOps } from "@/lib/channels/meta/templates";
import { resolveMetaCreds } from "../meta/credentials";
import type {
  ChannelAdapter,
  ChannelHealth,
  ChannelTenantScope,
  OutboundEnvelope,
  RecipientInput,
} from "../types";

/** Só dígitos. `+55 (31) 99896-6398` → `5531998966398`. */
export function toE164Digits(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** Credencial do ambiente — o caminho de instalação de número único. */
import { metaCredsFromEnv } from "../meta/credentials";
export { metaCredsFromEnv as getMetaCreds };

/** `kind: "contact"` → objeto `contacts` da Cloud API. */
export function contactPayload(env: OutboundEnvelope): Record<string, unknown> | null {
  if (env.kind !== "contact" || !env.contact) return null;
  return {
    type: "contacts",
    contacts: metaContactsPayload(env.contact.fullName, env.contact.phoneNumber),
  };
}

/** `kind` do envelope → objeto de mídia da Cloud API. */
export function mediaPayload(env: OutboundEnvelope): Record<string, unknown> | null {
  if (!env.media) return null;
  const link = env.media.url;
  const caption = env.media.caption ?? undefined;

  switch (env.kind) {
    case "image":
      return { type: "image", image: { link, ...(caption ? { caption } : {}) } };
    case "video":
      return { type: "video", video: { link, ...(caption ? { caption } : {}) } };
    case "audio":
      // `voice: true` é o que faz virar BOLHA DE VOZ. Sem ele, anexo de música.
      // Exige ogg/opus — a Meta não converte, diferente do outro canal.
      return { type: "audio", audio: { link, voice: true } };
    default:
      return {
        type: "document",
        document: {
          link,
          ...(env.media.filename ? { filename: env.media.filename } : {}),
          ...(caption ? { caption } : {}),
        },
      };
  }
}

export const metaCloudAdapter: ChannelAdapter = {
  provider: "meta_cloud",

  resolveRecipient(input: RecipientInput): string | null {
    // Grupos: a API de grupos da Cloud é recente e não faz parte deste seam ainda.
    if (input.isGroup) return null;
    if (!input.phoneNumber) return null;
    const digits = toE164Digits(input.phoneNumber);
    return digits.length > 0 ? digits : null;
  },

  /**
   * SEMPRE `true`, e isso não é preguiça: para este canal a pergunta não tem
   * resposta síncrona honesta.
   */
  isConfigured(): boolean {
    // Quem decide é `send()`, que pode consultar o banco. Ver o comentário.
    return true;
  },

  /** Pergunta à plataforma se o número ainda responde. */
  async checkHealth(
    input: ChannelTenantScope & { sessionRef: string },
  ): Promise<ChannelHealth> {
    const creds = await resolveMetaCreds(createAdminClient(), {
      organizationId: input.organizationId,
      phoneNumberId: input.sessionRef,
    });
    if (!creds) return { reachable: false, status: null, detail: "sem_credencial_para_a_sessao" };

    try {
      const res = await fetch(
        `${graphBaseUrl()}/${input.sessionRef}?fields=display_phone_number,quality_rating`,
        {
          headers: { Authorization: `Bearer ${creds.token}` },
          // Teto de espera: um endpoint que pendura a conexão penduraria o cron
          // junto, e a varredura pararia para TODAS as sessões.
          signal: AbortSignal.timeout(15_000),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; code?: number };
      };

      if (res.status === 401 || res.status === 403) {
        return { reachable: true, status: "FAILED", detail: null };
      }
      if (!res.ok || body.error) {
        // A Graph devolve 400 com `error.code` para token vencido — que é falha
        // de credencial, não indisponibilidade.
        return { reachable: true, status: "FAILED", detail: (body.error?.message ?? "").slice(0, 200) || null };
      }
      return { reachable: true, status: "WORKING", detail: null };
    } catch (err) {
      const detail = err instanceof Error ? err.message : "erro_desconhecido";
      return { reachable: false, status: null, detail: detail.slice(0, 200) };
    }
  },

  codes: {
    notConfigured: "meta_not_configured",
    sendFailed: "meta_error",
    unknownError: "meta_unknown",
  },

  async fetchInboundMedia(input): Promise<{ buffer: Buffer; mime: string }> {
    const creds = await resolveMetaCreds(createAdminClient(), {
      organizationId: input.organizationId,
      phoneNumberId: input.sessionRef,
    });
    if (!creds) {
      throw new Error("meta_not_configured: no credential to download the media.");
    }

    const prefix = "meta-media:";
    if (!input.url.startsWith(prefix)) {
      throw new Error("meta_media_invalid_ref: bridge not recognized.");
    }
    const mediaId = input.url.slice(prefix.length);
    if (!/^[A-Za-z0-9._~-]+$/.test(mediaId)) {
      throw new Error("meta_media_invalid_ref: invalid media_id.");
    }

    const headers = { Authorization: `Bearer ${creds.token}` };
    const lookup = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(mediaId)}`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    const metadata = (await lookup.json().catch(() => ({}))) as {
      url?: string;
      mime_type?: string;
      error?: { code?: number; message?: string };
    };
    if (!lookup.ok || metadata.error || !metadata.url) {
      const detalhe = metadata.error?.message ?? lookup.statusText ?? "no URL";
      throw new Error(
        `meta_media_lookup_failed: ${metadata.error?.code ?? lookup.status} ${detalhe}`.trim(),
      );
    }

    // ⚠️ ALLOWLIST DE HOST, e ela é fail-closed de propósito: a `url` vem da
    // resposta da Graph API, e seguir cegamente uma URL que chegou de fora é …
    const HOSTS_DE_MIDIA_DA_META = [".fbsbx.com", ".fbcdn.net"] as const;
    const mediaUrl = new URL(metadata.url);
    const hostPermitido = HOSTS_DE_MIDIA_DA_META.some(
      (sufixo) => mediaUrl.hostname === sufixo.slice(1) || mediaUrl.hostname.endsWith(sufixo),
    );
    if (mediaUrl.protocol !== "https:" || !hostPermitido) {
      throw new Error(
        `meta_media_lookup_failed: unexpected media host (${mediaUrl.protocol}//${mediaUrl.hostname}).`,
      );
    }

    const download = await fetch(mediaUrl.toString(), {
      headers,
      signal: AbortSignal.timeout(30_000),
    });
    if (!download.ok) {
      throw new Error(`meta_media_download_failed: ${download.status} ${download.statusText}`.trim());
    }

    const buffer = Buffer.from(await download.arrayBuffer());
    const mime =
      download.headers.get("content-type")?.split(";")[0]?.trim() ||
      metadata.mime_type ||
      input.hintMime ||
      "application/octet-stream";
    return { buffer, mime };
  },

  /** "digitando…" no aparelho do cliente, antes da 1ª bolha do turno da IA. */
  async signalTyping(
    input: ChannelTenantScope & { sessionRef: string; recipient: string; inboundExternalId: string | null },
  ): Promise<void> {
    if (!input.inboundExternalId) return;
    const creds = await resolveMetaCreds(createAdminClient(), {
      organizationId: input.organizationId,
      phoneNumberId: input.sessionRef,
    });
    if (!creds) return;

    const res = await fetch(`${graphBaseUrl()}/${creds.phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        status: "read",
        message_id: input.inboundExternalId,
        typing_indicator: { type: "text" },
      }),
      // Teto curto de propósito: no início do turno ninguém espera esta chamada
      // (`acenderDigitando`), mas antes da 1ª bolha `esperarComoHumano` a aguarda …
      signal: AbortSignal.timeout(5_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: { code?: number; message?: string };
    };
    if (!res.ok || body.error) {
      throw new Error(`meta_${body.error?.code ?? res.status}: ${body.error?.message ?? `http_${res.status}`}`);
    }
  },

  async sendReaction(input: ChannelTenantScope & { sessionRef: string; recipient: string | null; externalId: string; emoji: string }): Promise<{ externalId: string | null }> {
    if (!input.recipient) throw new Error("recipient_unavailable");
    const creds = await resolveMetaCreds(createAdminClient(), { organizationId: input.organizationId, phoneNumberId: input.sessionRef });
    if (!creds) throw new Error("meta_not_configured");
    const res = await fetch(`${graphBaseUrl()}/${creds.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: input.recipient, type: "reaction", reaction: { message_id: input.externalId, emoji: input.emoji } }),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { code?: number; message?: string } };
    if (!res.ok || body.error) throw new Error(`meta_${body.error?.code ?? res.status}: ${body.error?.message ?? `http_${res.status}`}`);
    return { externalId: body.messages?.[0]?.id ?? null };
  },

  async send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }> {
    // Sessão primeiro, env como fallback. O `sessionRef` do canal oficial É o
    // `phone_number_id` (ver `resolveSessionRef`), então ele é a chave da busca.
    const creds = await resolveMetaCreds(createAdminClient(), {
      organizationId: envelope.organizationId,
      phoneNumberId: envelope.sessionRef,
    });
    // LANÇA, não devolve null: com `isConfigured` sempre true, quem desiste é
    // este ponto — e `{externalId:
    if (!creds) {
      throw new Error(
        "meta_not_configured: no credential for this session (neither in the session nor in the environment).",
      );
    }

    const corpo =
      contactPayload(envelope) ??
      mediaPayload(envelope) ??
      { type: "text", text: { body: envelope.body ?? "" } };

    await envelope.beforeSend?.();
    const res = await fetch(
      `${graphBaseUrl()}/${creds.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creds.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: envelope.to,
          ...corpo,
        }),
      },
    );

    const body = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { code?: number; message?: string; error_data?: { details?: string } };
    };

    if (!res.ok || body.error) {
      // `details` é o campo que diz QUAL parâmetro divergiu; sem ele o operador lê
      // "Parameter format does not match" e não tem pista nenhuma.
      const detalhe = body.error?.error_data?.details ?? body.error?.message ?? `http_${res.status}`;
      throw new Error(`meta_${body.error?.code ?? res.status}: ${detalhe}`);
    }

    return { externalId: body.messages?.[0]?.id ?? null };
  },

  /** Gestão das definições aprovadas PELA TELA (#3635). */
  templates: metaCloudTemplateOps,
};
