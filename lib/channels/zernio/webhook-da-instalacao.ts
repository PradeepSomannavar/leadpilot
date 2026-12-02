import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { gravarPelaTela, gravarSeAusente, valorDaInstalacao } from "@/lib/instalacao/config";

import { CHANNEL_PROVIDER_ZERNIO } from "../capabilities";
import { socialRequest as pedirAoProvedor } from "../social/client";
import { EVENTOS_DO_WEBHOOK, apagarWebhook } from "./conexao-pela-instalacao";

export const CHAVE_DO_SEGREDO = "ZERNIO_PLATFORM_WEBHOOK_SECRET";
export const CHAVE_DO_ID = "ZERNIO_PLATFORM_WEBHOOK_ID";

export const MAXIMO_DE_PERFIS_NO_FILTRO = 50;

export const CAMINHO_DA_ENTRADA_DA_INSTALACAO = "/api/v1/webhooks/canal-da-instalacao";

export async function segredoDoWebhookDaInstalacao(): Promise<string | null> {
  return (await valorDaInstalacao(CHAVE_DO_SEGREDO)).valor;
}

export async function idDoWebhookDaInstalacao(): Promise<string | null> {
  return (await valorDaInstalacao(CHAVE_DO_ID)).valor;
}

async function ensureSecret(): Promise<{ segredo: string; novo: boolean }> {
  const current = await segredoDoWebhookDaInstalacao();
  if (current) return { segredo: current, novo: false };
  const generated = randomBytes(32).toString("hex");
  const stayed = await gravarSeAusente(CHAVE_DO_SEGREDO, generated, { ehSegredo: true });
  if (!stayed)
    throw new Error("the installation's webhook secret wasn't saved (encryption unavailable?)");
  return { segredo: stayed, novo: true };
}

export async function perfisDaInstalacao(
  admin: SupabaseClient,
  deleteSession?: string,
): Promise<string[]> {
  let query = admin
    .from("channel_sessions")
    .select("id, zernio_profile_id")
    .eq("provider", CHANNEL_PROVIDER_ZERNIO)
    .eq("zernio_credencial_da_instalacao", true)
    .is("archived_at", null)
    .not("zernio_profile_id", "is", null);
  if (deleteSession) query = query.neq("id", deleteSession);
  const { data, error } = await query;
  if (error) throw new Error(`installation connections not read: ${error.message}`);
  const profiles = ((data ?? []) as { zernio_profile_id: string }[]).map((l) => l.zernio_profile_id);
  return [...new Set(profiles)].sort();
}

const webhooksSchema = z.object({
  webhooks: z.array(
    z.object({ _id: z.string(), url: z.string(), isActive: z.boolean().optional() }),
  ),
});

interface Target {
  url?: string;
  nome: string;
}

async function apply(
  key: string,
  target: Target,
  secretLocal: { valor: string; novo: boolean },
  profilesLocal: string[],
): Promise<string | null> {
  const { webhooks } = webhooksSchema.parse(await pedirAoProvedor(key, "webhooks/settings"));
  const stored = await idDoWebhookDaInstalacao();
  let found =
    webhooks.find((w) => w._id === stored) ??
    (target.url ? webhooks.find((w) => w.url === target.url) : undefined);

  if (found && secretLocal.novo) {
    await apagarWebhook(key, found._id);
    found = undefined;
  }

  if (profilesLocal.length === 0) {
    if (found && found.isActive !== false) {
      await pedirAoProvedor(
        key,
        "webhooks/settings",
        { webhookId: found._id, isActive: false },
        "PUT",
      );
    }
    return found?._id ?? null;
  }

  const filter = profilesLocal.length > MAXIMO_DE_PERFIS_NO_FILTRO ? [] : profilesLocal;
  if (filter.length === 0) {
    logger.warn("[webhook-da-instalacao] mais perfis que o teto do filtro; assinatura sem filtro", {
      perfis: profilesLocal.length,
      teto: MAXIMO_DE_PERFIS_NO_FILTRO,
    });
  }

  let id: string;
  if (found) {
    await pedirAoProvedor(
      key,
      "webhooks/settings",
      {
        webhookId: found._id,
        profileIds: filter,
        isActive: true,
        ...(target.url ? { url: target.url } : {}),
      },
      "PUT",
    );
    id = found._id;
  } else {
    if (!target.url) return null;
    const created = z.object({ webhook: z.object({ _id: z.string() }) }).parse(
      await pedirAoProvedor(key, "webhooks/settings", {
        name: target.nome.slice(0, 50),
        url: target.url,
        secret: secretLocal.valor,
        events: [...EVENTOS_DO_WEBHOOK],
        profileIds: filter,
        isActive: true,
      }),
    );
    id = created.webhook._id;
  }
  if (id !== stored) {
    const r = await gravarPelaTela(CHAVE_DO_ID, id, { ehSegredo: false, ator: null });
    if (!r.ok)
      logger.warn("[webhook-da-instalacao] id da assinatura não gravado", { motivo: r.motivo });
  }
  return id;
}

export async function sincronizarWebhookDaInstalacao(
  admin: SupabaseClient,
  keyLocal: string,
  targetLocal: Target & { excluirSessao?: string },
): Promise<string | null> {
  const { segredo: secretLocal2, novo: newLocal } = await ensureSecret();
  let profilesLocal2 = await perfisDaInstalacao(admin, targetLocal.excluirSessao);
  let id: string | null = null;
  for (let previous = 0; previous < 3; previous++) {
    id = await apply(keyLocal, targetLocal, { valor: secretLocal2, novo: newLocal && previous === 0 }, profilesLocal2);
    const after = await perfisDaInstalacao(admin, targetLocal.excluirSessao);
    if (after.join() === profilesLocal2.join()) return profilesLocal2.length ? id : null;
    profilesLocal2 = after;
  }
  logger.warn(
    "[webhook-da-instalacao] conexões mudando durante a sincronização; a próxima corrige",
    {
      perfis: profilesLocal2.length,
    },
  );
  return profilesLocal2.length ? id : null;
}
