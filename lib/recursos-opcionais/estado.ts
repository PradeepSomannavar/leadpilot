/** As LEITURAS que o catálogo de recursos opcionais consome — só servidor. */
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

async function detectar(id: string, ler: () => boolean | Promise<boolean>): Promise<[string, boolean | null]> {
  try {
    return [id, await ler()];
  } catch (erro) {
    logger.warn("recursos opcionais: detecção falhou — a tela mostra 'não consegui ler'", {
      recurso: id,
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return [id, null];
  }
}

/** O que o servidor tem configurado, por `id` do catálogo. */
export async function detectarServidor(): Promise<Record<string, boolean | null>> {
  const pares = await Promise.all([
    detectar("email", emailConfigurado),
    detectar("google_agenda", googleEstaConfigurado),
    detectar("meta", async () => {
      const app = await appDaMeta();
      return Boolean(app.appSecret && app.verifyToken);
    }),
    detectar("graph_parceiro", () => canalGraphParceiroLigado()),
    detectar("voz_whatsapp", () => getWacallsClient() !== null),
    // Mesma régua do botão: liga quando o self-hoster apontou a origem da
    // sala.
    detectar("videochamada_jitsi", () => resolveServidorDeVideo(env.JITSI_SERVER_URL) !== null),
    detectar("nuvemshop", nuvemshopConfigurada),
    detectar("google_ads", () => googleAdsEstaConfigurado()),
    detectar("web_push", vapidPronto),
    detectar("transcricao", () => env.TRANSCRIPTION_BASE_URL.trim().length > 0),
  ]);
  return Object.fromEntries(pares);
}

/** Fontes da tela da empresa. `organizationId` vem da SESSÃO, nunca da requisição. */
export async function fontesDaEmpresa(db: SupabaseClient, organizationId: string): Promise<FontesDeEstado> {
  const [modulos, settings, telefonia] = await Promise.all([
    // ponytail: `modulosLigados` falha fechada (erro de banco = nenhum módulo) e não
    // distingue "desligado" de "não li".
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
    // #1290: o mesmo sinal que o menu usa para mostrar Chamadas. Em paralelo,
    // então a tela de Recursos opcionais não paga uma espera a mais.
    telefoniaEmUso(db, organizationId),
  ]);
  return { modulos, settings, telefonia, servidor: {} };
}
