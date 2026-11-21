/** Registrar o webhook de uma sessão de canal oficial — o caso de uso, não a chamada. */
import { appDaMeta } from "@/lib/channels/meta/app";
import {
  registrarWebhookDoNumero,
  urlDeCallbackDaSessao,
} from "@/lib/channels/meta/webhook-override";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

/** As três colunas do desfecho, na ordem em que a migration 0311 as cria. */
export const COLUNAS_DO_DESFECHO_DO_WEBHOOK =
  "meta_webhook_override_uri, meta_webhook_override_erro, meta_webhook_override_em";

export interface DesfechoDoWebhookDaSessao {
  /** A Meta está entregando no NOSSO endereço? */
  registrado: boolean;
  /** A URL que ficou registrada (null quando não registrou). */
  url: string | null;
  /** O motivo, para a tela — null quando deu certo. */
  erro: string | null;
  /** Quando foi esta tentativa (ISO). */
  em: string;
}

/** O erro é "a migration 0311 não rodou neste banco" — e não um erro de verdade. */
function ehColunaDoDesfechoAusente(mensagem: string | null | undefined): boolean {
  return (mensagem ?? "").includes("meta_webhook_override");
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
  const em = new Date().toISOString();

  const gravar = async (desfecho: DesfechoDoWebhookDaSessao): Promise<void> => {
    const { error } = await input.admin
      .from("channel_sessions")
      .update({
        meta_webhook_override_uri: desfecho.url,
        meta_webhook_override_erro: desfecho.erro,
        meta_webhook_override_em: desfecho.em,
      })
      .eq("id", input.channelSessionId);

    if (!error) return;
    if (ehColunaDoDesfechoAusente(error.message)) {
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
    // Cifra indisponível ou ciphertext ilegível: sem token não há como falar com a
    // Meta em nome desta sessão.
    const desfecho: DesfechoDoWebhookDaSessao = {
      registrado: false,
      url: null,
      erro: "the channel's credential couldn't be decrypted on this installation (encryption GUC)",
      em,
    };
    await gravar(desfecho);
    return desfecho;
  }

  const app = await appDaMeta();
  if (!app.verifyToken) {
    // O verify token é o que a Meta repete no handshake: sem ele o override até
    // registraria, e o GET de verificação responderia 403 — webhook registrado e …
    const desfecho: DesfechoDoWebhookDaSessao = {
      registrado: false,
      url: null,
      erro: "the installation doesn't have the verify token (official channels screen or META_WEBHOOK_VERIFY_TOKEN)",
      em,
    };
    await gravar(desfecho);
    return desfecho;
  }

  const callbackUrl = urlDeCallbackDaSessao(input.base, input.webhookPathToken);
  const resultado = await registrarWebhookDoNumero({
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    token,
    callbackUrl,
    verifyToken: app.verifyToken,
  });

  const desfecho: DesfechoDoWebhookDaSessao = resultado.ok
    ? { registrado: true, url: resultado.url, erro: null, em }
    : {
        registrado: false,
        url: null,
        erro:
          resultado.etapa === "inscricao_na_waba"
            ? `couldn't subscribe the app to the WABA (${resultado.motivo})`
            : `Meta refused the number's webhook (${resultado.motivo})`,
        em,
      };
  await gravar(desfecho);
  return desfecho;
}
