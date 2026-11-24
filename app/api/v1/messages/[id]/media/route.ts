// app/api/v1/messages/[id]/media/route.ts
/** GET /api/v1/messages/[id]/media — authenticated access to the message media. */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { cabecalhoDeDownload, urlAssinadaParaDownload } from "@/lib/messaging/media/download-com-nome";
import { VALIDADE_DO_LINK_DE_MIDIA_S } from "@/lib/messaging/media/link-temporario";
import { nomeOriginalDaMensagem } from "@/lib/messaging/media/nome-de-arquivo";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import { ConversorOcupado, TETO_REPRODUCAO_BYTES, paraReproducaoAac } from "@/lib/messaging/media/voice-transcode";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { createAdminClient } from "@/lib/supabase/admin";
import { nomeParaBaixar } from "@/lib/messaging/media/nome-para-baixar";
import { fusoDaOrganizacao } from "@/lib/propostas/data-no-fuso";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const Consulta = z.object({
  formato: z.enum(["aac"]).optional(),
  /** `?baixar=1` — a DOWNLOAD request with the original name (#2613). */
  baixar: z.string().optional(),
});

/** Ceiling for playback conversion: each request is ffmpeg on the VPS CPU. */
const TETO_CONVERSAO_POR_USUARIO = 30;
const TETO_CONVERSAO_POR_ORGANIZACAO = 120;
const JANELA_CONVERSAO_S = 60;
/** Converter busy for the process: one conversion takes a few seconds. */
const ESPERA_CONVERSOR_OCUPADO_S = 5;

/** What old Safari can't play and ffmpeg can open. The rest plays already. */
const AUDIO_CONVERTIVEL = new Set(["audio/ogg", "audio/webm", "audio/opus"]);

type Linha = {
  media_url: string | null;
  media_mime: string | null;
  channel_session_id: string | null;
};

/**
 * The bytes the worker hasn't persisted yet, through the channel ADAPTER — never
 * through a hard-coded provider function.
 */
async function fetchFromChannel(orgId: string, msg: Linha) {
  const admin = createAdminClient();
  const { data: session } = await admin
    .from("channel_sessions")
    .select(`provider, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", orgId)
    .eq("id", msg.channel_session_id)
    .maybeSingle();

  const adapter = getAdapter(
    ((session?.provider as string) ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider,
  );
  const sessionRef = session ? resolveSessionRef(session as unknown as ChannelSessionRef) : null;
  if (!adapter.fetchInboundMedia || !sessionRef || !msg.media_url) return null;

  return adapter.fetchInboundMedia({
    organizationId: orgId,
    sessionRef,
    url: msg.media_url,
    hintMime: msg.media_mime,
  });
}

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: messageId } = await ctx.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const authUser = await loadAuthUser();
  const t = (text: string) => traduzir(text, authUser?.idioma ?? "en");
  const active = await orgAtivaDaApi(authUser, requestId);
  if (!active.ok) return active.response;
  const activeOrg = active.org;
  if (!activeOrg) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }

  // Validation AFTER authorization: whoever isn't logged in gets 401, not 422.
  const params = new URL(req.url).searchParams;
  const query = Consulta.safeParse({
    formato: params.get("formato") ?? undefined,
    baixar: params.get("baixar") ?? undefined,
  });
  if (!query.success) {
    return fail("validation_failed", t("Unsupported format: use ?formato=aac."), 422, { requestId });
  }
  const forPlayback = query.data.formato === "aac";
  // `?baixar=1` and nothing else (#2613): the query is text, and any other value — `0`
  // included — must not become a download.
  const download = query.data.baixar === "1" && !forPlayback;
  if (forPlayback) {
    const perUser = await checkRateLimit(
      `midia-aac:${user.id}`,
      TETO_CONVERSAO_POR_USUARIO,
      JANELA_CONVERSAO_S,
    );
    const blocked = perUser.allowed
      ? await checkRateLimit(
          `midia-aac-org:${activeOrg.orgId}`,
          TETO_CONVERSAO_POR_ORGANIZACAO,
          JANELA_CONVERSAO_S,
        )
      : perUser;
    if (!blocked.allowed) {
      return fail("rate_limited", t("Too many audio conversions in a row. Try again in a minute."), 429, {
        requestId,
        headers: {
          "Retry-After": String(JANELA_CONVERSAO_S),
          "X-RateLimit-Limit": String(blocked.limit),
          "X-RateLimit-Remaining": String(Math.max(0, blocked.limit - blocked.count)),
        },
      });
    }
  }

  // Session client: RLS guarantees the message belongs to one of the user's orgs.
  // Explicit organization_id filter per doctrine (defense-in-depth).
  const { data: msg, error } = await supabase
    .from("messages")
    .select("id, media_url, media_mime, media_size_bytes, media_storage_path, metadata, channel_session_id, sent_at")
    .eq("id", messageId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (error) {
    return fail("internal_error", t("Error fetching message."), 500, { requestId });
  }
  if (!msg) {
    return fail("not_found", t("Message has no media."), 404, { requestId });
  }

  // The file name only on the download request — the preview opens as usual.
  // The original stored by ingestion (#2613) wins;
  const originalName = download ? nomeOriginalDaMensagem(msg.metadata) : null;
  const fileName = !download
    ? null
    : nomeParaBaixar(
        {
          id: msg.id,
          nomeOriginal: originalName,
          media_mime: msg.media_mime,
          media_storage_path: msg.media_storage_path,
          sent_at: (msg as { sent_at?: string | null }).sent_at ?? null,
        },
        originalName ? "UTC" : await fusoDaOrganizacao(supabase, activeOrg.orgId),
      );
  if (!msg.media_storage_path && !msg.media_url) {
    // The media was pruned by retention (the `expired` marker from migration 0557 is
    // the written proof).
    const meta = (msg.metadata ?? {}) as Record<string, unknown>;
    const expired = meta.media_status === "expired";
    const days = typeof meta.media_retention_days === "number" ? meta.media_retention_days : null;
    return fail(
      expired ? "media_expired" : "not_found",
      !expired
        ? t("Message has no media.")
        : days !== null
          ? t("Media deleted by the retention policy ({n} days)").replace("{n}", String(days))
          : t("Media deleted by the retention policy."),
      expired ? 410 : 404,
      { requestId },
    );
  }

  // RLS authorizes the row, not the object it points to. The admin client
  // ignores Storage RLS:
  if (msg.media_storage_path != null && !isMediaPathInOrganization(msg.media_storage_path, activeOrg.orgId)) {
    return fail("not_found", t("Message has no media."), 404, { requestId });
  }

  if (forPlayback) return convertForPlayback(activeOrg.orgId, msg, requestId, t);

  if (msg.media_storage_path) {
    const admin = createAdminClient();
    // `download` is what makes Storage answer `Content-Disposition:
    // attachment;
    const { data: signed, error: signErr } = await admin.storage
      .from("whatsapp-media")
      .createSignedUrl(
        msg.media_storage_path,
        VALIDADE_DO_LINK_DE_MIDIA_S,
        fileName ? { download: fileName } : undefined,
      );
    if (!signErr && signed?.signedUrl) {
      const response = comIdDaRequisicao(NextResponse.redirect(
        fileName ? urlAssinadaParaDownload(signed.signedUrl, fileName) : signed.signedUrl,
        302,
      ), requestId);
      response.headers.set("X-Request-Id", requestId);
      return response;
    }
    if (signErr) {
      logger.error("messages.media.sign_failed", {
        message_id: messageId,
        erro: signErr.message,
      });
    }
  }

  // The drain is a minute-by-minute cron, so this window is daily: whoever opens the
  // conversation before persistence lands here.
  if (msg.media_url) {
    try {
      const media = await fetchFromChannel(activeOrg.orgId, msg);
      if (!media) {
        // A channel with no inbound media isn't a defect: it's a normal state. 404 tells
        // the truth ("there's nothing to serve"); 502 would accuse a failure that doesn't exist.
        return fail("not_found", t("Message has no media."), 404, { requestId });
      }
      return comIdDaRequisicao(new Response(new Uint8Array(media.buffer), {
        status: 200,
        headers: {
          "Content-Type": media.mime,
          "Cache-Control": "private, max-age=60",
          // Same name as the persisted path, via the header: here the bytes
          // leave from OUR response (the worker hasn't uploaded to Storage yet), and …
          ...(fileName ? { "Content-Disposition": cabecalhoDeDownload(fileName) } : {}),
          "X-Request-Id": requestId,
        },
      }), requestId);
    } catch {
      return fail("bad_gateway", t("Media unavailable right now."), 502, { requestId });
    }
  }

  return fail("not_found", t("Message has no media."), 404, { requestId });
}

/** `?formato=aac`: the audio bytes, converted to AAC in MP4. */
async function convertForPlayback(
  orgId: string,
  msg: Linha & { media_storage_path: string | null; media_size_bytes: number | null },
  requestId: string,
  t: (text: string) => string,
): Promise<Response> {
  const base = (msg.media_mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (!AUDIO_CONVERTIVEL.has(base)) {
    return fail("unsupported_media_type", t("Unsupported audio format."), 415, { requestId });
  }
  const tooLarge = () =>
    fail("payload_too_large", t("Could not prepare the audio for this device."), 413, { requestId });
  if ((msg.media_size_bytes ?? 0) > TETO_REPRODUCAO_BYTES) return tooLarge();

  let bytes: Buffer;
  try {
    if (msg.media_storage_path) {
      const { data, error } = await createAdminClient()
        .storage.from("whatsapp-media")
        .download(msg.media_storage_path);
      if (error || !data) throw new Error(error?.message ?? "download_vazio");
      bytes = Buffer.from(await data.arrayBuffer());
    } else {
      const media = await fetchFromChannel(orgId, msg);
      if (!media) return fail("not_found", t("Message has no media."), 404, { requestId });
      bytes = Buffer.from(media.buffer);
    }
  } catch {
    return fail("bad_gateway", t("Media unavailable right now."), 502, { requestId });
  }
  if (bytes.length > TETO_REPRODUCAO_BYTES) return tooLarge();

  let aac: Buffer;
  try {
    aac = await paraReproducaoAac(bytes, orgId);
  } catch (err) {
    if (err instanceof ConversorOcupado) {
      return fail("conversor_ocupado", t("Many audio files are being prepared right now. Try again in a few seconds."), 503, {
        requestId,
        headers: { "Retry-After": String(ESPERA_CONVERSOR_OCUPADO_S) },
      });
    }
    logger.error("messages.media.conversao_aac_falhou", {
      erro: err instanceof Error ? err.message : String(err),
    });
    return fail("conversao_indisponivel", t("Could not prepare the audio for this device."), 502, {
      requestId,
    });
  }
  return new Response(new Uint8Array(aac), {
    status: 200,
    headers: {
      "Content-Type": "audio/mp4",
      // `no-store`: neither the browser nor a proxy caches the audio (D4 of ADR-0006).
      "Cache-Control": "private, no-store",
      "X-Request-Id": requestId,
    },
  });
}
