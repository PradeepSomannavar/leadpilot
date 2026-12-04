import { appDaMeta } from "@/lib/channels/meta/app";
import {
  registrarWebhookDoNumero,
  urlDeCallbackDaSessao,
} from "@/lib/channels/meta/webhook-override";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export const COLUNAS_DO_DESFECHO_DO_WEBHOOK =
  "meta_webhook_override_uri, meta_webhook_override_erro, meta_webhook_override_em";

export interface DesfechoDoWebhookDaSessao {
  registrado: boolean;
  url: string | null;
  erro: string | null;
  em: string;
}

function isColumnOfOutcomeMissing(messageLocal: string | null | undefined): boolean {
  return (messageLocal ?? "").includes("meta_webhook_override");
}

export async function registrarWebhookDaSessao(input: {
  admin: ReturnType<typeof createAdminClient>;
  channelSessionId: string;
  phoneNumberId: string;
  wabaId: string;
  tokenCifrado: string;
  webhookPathToken: string;
  base: string;
  requestId?: string;
}): Promise<DesfechoDoWebhookDaSessao> {
  const inLocal = new Date().toISOString();

  const save = async (outcome: DesfechoDoWebhookDaSessao): Promise<void> => {
    const { error } = await input.admin
      .from("channel_sessions")
      .update({
        meta_webhook_override_uri: outcome.url,
        meta_webhook_override_erro: outcome.erro,
        meta_webhook_override_em: outcome.em,
      })
      .eq("id", input.channelSessionId);

    if (!error) return;
    if (isColumnOfOutcomeMissing(error.message)) {
      logger.warn(
        "migration 0311 não aplicada: o desfecho do webhook não foi gravado (a rota devolve o estado na resposta)",
        { requestId: input.requestId, channelSessionId: input.channelSessionId },
      );
      return;
    }
    logger.error("falha ao gravar o desfecho do webhook da sessão", {
      requestId: input.requestId,
      channelSessionId: input.channelSessionId,
      erro: error.message,
    });
  };

  const token = await decryptWebhookSecret(input.admin, input.tokenCifrado);
  if (!token) {
    const outcomeLocal: DesfechoDoWebhookDaSessao = {
      registrado: false,
      url: null,
      erro: "the channel's credential couldn't be decrypted on this installation (encryption GUC)",
      em: inLocal,
    };
    await save(outcomeLocal);
    return outcomeLocal;
  }

  const app = await appDaMeta();
  if (!app.verifyToken) {
    const outcomeLocal2: DesfechoDoWebhookDaSessao = {
      registrado: false,
      url: null,
      erro: "the installation doesn't have the verify token (official channels screen or META_WEBHOOK_VERIFY_TOKEN)",
      em: inLocal,
    };
    await save(outcomeLocal2);
    return outcomeLocal2;
  }

  const callbackUrl = urlDeCallbackDaSessao(input.base, input.webhookPathToken);
  const result = await registrarWebhookDoNumero({
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    token,
    callbackUrl,
    verifyToken: app.verifyToken,
  });

  const outcomeLocal3: DesfechoDoWebhookDaSessao = result.ok
    ? { registrado: true, url: result.url, erro: null, em: inLocal }
    : {
        registrado: false,
        url: null,
        erro:
          result.etapa === "inscricao_na_waba"
            ? `couldn't subscribe the app to the WABA (${result.motivo})`
            : `Meta refused the number's webhook (${result.motivo})`,
        em: inLocal,
      };
  await save(outcomeLocal3);
  return outcomeLocal3;
}
