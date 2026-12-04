
import type { SupabaseClient } from "@supabase/supabase-js";

import { ORIGEM_DO_WHATSAPP } from "@/lib/channels/origem-do-negocio";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

import {
  ehAPrimeiraMensagemDoContato,
  estamparOrigemDaPagina,
  normalizarUtm,
} from "./origem-do-site";

type Admin = ReturnType<typeof createAdminClient>;


export const JANELA_DO_CLIQUE_MINUTOS = 10;


const MAXIMUM_OF_CANDIDATES = 20;


export function origemPorHorarioLigada(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const conversions = (settings as Record<string, unknown>).conversions;
  if (!conversions || typeof conversions !== "object") return false;
  return (conversions as Record<string, unknown>).site_origin_by_click_time === true;
}


const TTL_OF_KEY_MS = 30_000;
const memoOfKey = new Map<string, { at: number; ligada: boolean }>();


export function esquecerChaveDaOrigemPorHorario(): void {
  memoOfKey.clear();
}


async function keyEnabled(admin: Admin, organizationId: string): Promise<boolean> {
  const inMemo = memoOfKey.get(organizationId);
  if (inMemo && Date.now() - inMemo.at < TTL_OF_KEY_MS) return inMemo.ligada;
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`reading the key failed: ${error.message}`);
  const enabled = origemPorHorarioLigada((data as { settings?: unknown } | null)?.settings);
  memoOfKey.set(organizationId, { at: Date.now(), ligada: enabled });
  return enabled;
}

export interface CliqueCandidato {
  id: string;
  utm: Record<string, string>;
  createdAt: string;

  numeroDoLink: string | null;
}

export interface CliqueEscolhido {
  cliqueId: string;

  utm: Record<string, string>;
  candidatos: number;
}

const onlyDigits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");


export function escolherCliquePorHorario(
  candidates: CliqueCandidato[],
  numberOfSession: string | null,
): CliqueEscolhido | null {
  const number = onlyDigits(numberOfSession);
  const ofNumber = number
    ? candidates.filter((c) => onlyDigits(c.numeroDoLink) === number)
    : candidates;
  if (ofNumber.length === 0) return null;

  const sorted = [...ofNumber].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const moreRecent = sorted[0];
  if (!moreRecent) return null;
  const others = sorted.slice(1);
  const utm = others.reduce<Record<string, string>>(
    (common, c) => Object.fromEntries(Object.entries(common).filter(([k, v]) => c.utm[k] === v)),
    { ...moreRecent.utm },
  );
  return { cliqueId: moreRecent.id, utm, candidatos: sorted.length };
}

export interface EntradaParaHorario {
  organizationId: string;
  contactId: string;
  messageId: string | null;
  channelSessionId: string;
}


export async function casarOrigemPorHorario(
  admin: Admin,
  entry: EntradaParaHorario,
): Promise<void> {
  const { organizationId, contactId, messageId, channelSessionId } = entry;
  if (!messageId) return;

  try {
    if (!(await keyEnabled(admin, organizationId))) return;

    const since = new Date(Date.now() - JANELA_DO_CLIQUE_MINUTOS * 60_000).toISOString();
    const { data: clicks, error } = await admin
      .from("meta_ads_click_refs")
      .select("id, utm, created_at, tracking_link_id")
      .eq("organization_id", organizationId)
      .not("tracking_link_id", "is", null)
      .is("matched_at", null)
      .is("contact_id", null)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(MAXIMUM_OF_CANDIDATES);
    if (error) throw new Error(error.message);
    if (!clicks || clicks.length === 0) return;

    if (!(await ehAPrimeiraMensagemDoContato(admin, organizationId, contactId, messageId))) return;



    const { data: contact, error: errorOfContact } = await admin
      .from("contacts")
      .select("source, source_metadata")
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (errorOfContact) throw new Error(errorOfContact.message);
    const sourcePrevious = (contact as { source?: string | null } | null)?.source ?? null;
    const metadata = (contact?.source_metadata ?? {}) as Record<string, unknown>;
    if (!contact || metadata.ad_platform != null) return;

    const rows = clicks as Array<{
      id: string;
      utm: unknown;
      created_at: string;
      tracking_link_id: string;
    }>;
    const idsOfLinks = [...new Set(rows.map((c) => c.tracking_link_id))];
    const [links, session] = await Promise.all([
      admin
        .from("ad_tracking_links")
        .select("id, whatsapp_e164")
        .eq("organization_id", organizationId)
        .in("id", idsOfLinks),
      admin
        .from("channel_sessions")
        .select("phone_number")
        .eq("organization_id", organizationId)
        .eq("id", channelSessionId)
        .maybeSingle(),
    ]);
    if (links.error) throw new Error(links.error.message);
    const numberOfLink = new Map(
      ((links.data ?? []) as Array<{ id: string; whatsapp_e164: string }>).map((l) => [
        l.id,
        l.whatsapp_e164,
      ]),
    );

    const choice = escolherCliquePorHorario(
      rows.map((c) => ({
        id: c.id,
        utm: normalizarUtm(c.utm),
        createdAt: c.created_at,
        numeroDoLink: numberOfLink.get(c.tracking_link_id) ?? null,
      })),
      (session.data as { phone_number: string | null } | null)?.phone_number ?? null,
    );
    if (!choice) return;



    const { data: reserved, error: errorOfReservation } = await admin
      .from("meta_ads_click_refs")
      .update({ contact_id: contactId })
      .eq("organization_id", organizationId)
      .eq("id", choice.cliqueId)
      .is("matched_at", null)
      .is("contact_id", null)
      .select("id")
      .maybeSingle();
    if (errorOfReservation) throw new Error(errorOfReservation.message);
    if (!reserved) return;

    const saved = await estamparOrigemDaPagina(
      admin,
      organizationId,
      contactId,
      { utm: choice.utm, capturadaEm: new Date().toISOString() },
      { inferidaPor: "horario", sourceAnterior: sourcePrevious },
    );
    if (!saved) {


      await admin
        .from("meta_ads_click_refs")
        .update({ contact_id: null })
        .eq("organization_id", organizationId)
        .eq("id", choice.cliqueId)
        .eq("contact_id", contactId)
        .is("matched_at", null);
      logger.warn("origem-por-horario: origem NÃO gravada (a mensagem entra assim mesmo)", {
        contactId,
      });
      return;
    }
    logger.info("origem-por-horario: origem inferida pelo horário do clique", {
      contactId,
      cliqueId: choice.cliqueId,
      candidatos: choice.candidatos,
      utm: Object.keys(choice.utm),
    });
  } catch (error) {
    logger.error("origem-por-horario: falhou (a mensagem entra assim mesmo)", {
      contactId,
      error: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
    });
  }
}


const TAG_OF_SITE = "Website";


const KEYS_OF_SOURCE_OF_SITE = new Set([
  "ad_platform",
  "ad_source_id",
  "origem",
  "origem_capturada_em",
  "origem_inferida_por",
  "origem_inferida_source_anterior",
]);


function withoutInferredSource(metadata: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata).filter(
      ([key]) => !KEYS_OF_SOURCE_OF_SITE.has(key) && !key.startsWith("utm_"),
    ),
  );
}


export async function desfazerOrigemDeduzida(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<void> {
  try {
    const { data: contact, error } = await admin
      .from("contacts")
      .select("source_metadata")
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const metadata = ((contact as { source_metadata?: unknown } | null)?.source_metadata ??
      {}) as Record<string, unknown>;
    if (metadata.origem_inferida_por !== "horario") return;

    const sourcePrevious =
      typeof metadata.origem_inferida_source_anterior === "string"
        ? metadata.origem_inferida_source_anterior
        : ORIGEM_DO_WHATSAPP.source;

    const { error: errorOfContact } = await admin
      .from("contacts")
      .update({ source: sourcePrevious, source_metadata: withoutInferredSource(metadata) })
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .eq("source_metadata->>origem_inferida_por", "horario");
    if (errorOfContact) throw new Error(errorOfContact.message);

    const { data: cards, error: errorOfCards } = await admin
      .from("crm_leads")
      .select("id, tags, source_metadata")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .eq("source_metadata->>origem_inferida_por", "horario");
    if (errorOfCards) throw new Error(errorOfCards.message);
    for (const card of (cards ?? []) as Array<{
      id: string;
      tags: string[] | null;
      source_metadata: Record<string, unknown> | null;
    }>) {
      const { error: errorOfCard } = await admin
        .from("crm_leads")
        .update({
          source: sourcePrevious,
          source_metadata: withoutInferredSource(card.source_metadata ?? {}),
          tags: (card.tags ?? []).filter((tag) => tag !== TAG_OF_SITE),
        })
        .eq("organization_id", organizationId)
        .eq("id", card.id);
      if (errorOfCard) throw new Error(errorOfCard.message);
    }
    logger.info("origem-por-horario: origem deduzida desfeita (o código provou outro dono)", {
      contactId,
      cards: (cards ?? []).length,
    });
  } catch (error) {
    logger.error("origem-por-horario: desfazer a origem deduzida falhou", {
      contactId,
      error: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
    });
  }
}
