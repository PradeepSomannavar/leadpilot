import type { SupabaseClient } from "@supabase/supabase-js";

import { googleEstaConfigurado } from "@/lib/agenda/google/config";
import { canalGraphParceiroLigado } from "@/lib/channels/graph-parceiro/credentials";
import { appDaMeta } from "@/lib/channels/meta/app";
import { emailConfigurado } from "@/lib/email/roteador";
import { env } from "@/lib/env";
import { modulosLigados } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { vapidPronto } from "@/lib/notifications/vapid";
import { isConfigured as nuvemshopConfigurada } from "@/lib/nuvemshop/config";
import { googleAdsEstaConfigurado } from "@/lib/plataformas-de-anuncio/google/config";
import { getWacallsClient } from "@/lib/wacalls/client";
import { telefoniaEmUso } from "@/lib/telefonia/em-uso";
import { resolveServidorDeVideo } from "@/lib/video/jitsi";

import type { FontesDeEstado } from "./catalogo";

async function detect(id: string, read: () => boolean | Promise<boolean>): Promise<[string, boolean | null]> {
  try {
    return [id, await read()];
  } catch (errorLocal) {
    logger.warn("recursos opcionais: detecção falhou — a tela mostra 'não consegui ler'", {
      recurso: id,
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return [id, null];
  }
}

export async function detectarServidor(): Promise<Record<string, boolean | null>> {
  const pairs = await Promise.all([
    detect("email", emailConfigurado),
    detect("google_agenda", googleEstaConfigurado),
    detect("meta", async () => {
      const app = await appDaMeta();
      return Boolean(app.appSecret && app.verifyToken);
    }),
    detect("graph_parceiro", () => canalGraphParceiroLigado()),
    detect("voz_whatsapp", () => getWacallsClient() !== null),
    detect("videochamada_jitsi", () => resolveServidorDeVideo(env.JITSI_SERVER_URL) !== null),
    detect("nuvemshop", nuvemshopConfigurada),
    detect("google_ads", () => googleAdsEstaConfigurado()),
    detect("web_push", vapidPronto),
    detect("transcricao", () => env.TRANSCRIPTION_BASE_URL.trim().length > 0),
  ]);
  return Object.fromEntries(pairs);
}

export async function fontesDaEmpresa(db: SupabaseClient, organizationId: string): Promise<FontesDeEstado> {
  const [modules, settings, telephony] = await Promise.all([
    modulosLigados(db),
    (async (): Promise<FontesDeEstado["settings"]> => {
      try {
        const { data, error } = await db
          .from("organizations")
          .select("settings")
          .eq("id", organizationId)
          .maybeSingle();
        if (error || !data) return null;
        const s = (data as { settings?: unknown }).settings;
        return s && typeof s === "object" && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
      } catch {
        return null;
      }
    })(),
    telefoniaEmUso(db, organizationId),
  ]);
  return { modulos: modules, settings, telefonia: telephony, servidor: {} };
}
