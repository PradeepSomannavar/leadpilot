/** O webhook do NÚMERO, registrado no app da Meta (issue #850, fatia F1). */
import { graphBaseUrl } from "./graph-base";

/** Qual das duas chamadas da Meta falhou. A tela mostra isto junto do motivo. */
export type EtapaDoWebhook = "inscricao_na_waba" | "configuracao_do_numero";

export type DesfechoDoWebhook =
  | { ok: true; url: string | null }
  | { ok: false; etapa: EtapaDoWebhook; motivo: string };

interface RespostaDaGraph {
  ok: boolean;
  status: number;
  body: unknown;
}

/**
 * O motivo que o operador lê. A Meta devolve o detalhe útil em
 * `error_data.details` (a mensagem genérica costuma ser
 */
function motivoDoErro(res: RespostaDaGraph): string {
  const b = res.body as { error?: { message?: string; error_data?: { details?: string } } } | null;
  return (
    b?.error?.error_data?.details ??
    b?.error?.message ??
    (res.status === 0 ? "network unavailable" : `http_${res.status}`)
  );
}

async function postNaGraph(url: string, token: string, corpo: unknown): Promise<RespostaDaGraph> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(corpo),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    // Rede caída não é credencial ruim: o motivo precisa dizer isso, senão o
    // operador troca um token que estava certo (mesma lição de `validate-credentials`).
    return {
      ok: false,
      status: 0,
      body: { error: { message: `network unavailable: ${err instanceof Error ? err.message : "erro"}` } },
    };
  }
}

/** A URL que ESTA instalação publica para o webhook desta sessão de canal. */
export function urlDeCallbackDaSessao(base: string, webhookPathToken: string): string {
  return `${base.replace(/\/+$/, "")}/api/v1/webhooks/meta/${webhookPathToken}`;
}

/** Inscreve o app na WABA e aponta o webhook DESTE número para `callbackUrl`. */
export async function registrarWebhookDoNumero(input: {
  phoneNumberId: string;
  wabaId: string;
  token: string;
  callbackUrl: string;
  verifyToken: string;
}): Promise<DesfechoDoWebhook> {
  const inscricao = await postNaGraph(
    `${graphBaseUrl()}/${input.wabaId}/subscribed_apps`,
    input.token,
    {},
  );
  if (!inscricao.ok) {
    return { ok: false, etapa: "inscricao_na_waba", motivo: motivoDoErro(inscricao) };
  }

  const configuracao = await postNaGraph(
    `${graphBaseUrl()}/${input.phoneNumberId}`,
    input.token,
    {
      webhook_configuration: {
        override_callback_uri: input.callbackUrl,
        verify_token: input.verifyToken,
      },
    },
  );
  if (!configuracao.ok) {
    return { ok: false, etapa: "configuracao_do_numero", motivo: motivoDoErro(configuracao) };
  }

  return { ok: true, url: input.callbackUrl };
}

/** Devolve o número à URL do app (override vazio). */
export async function desfazerWebhookDoNumero(input: {
  phoneNumberId: string;
  token: string;
}): Promise<DesfechoDoWebhook> {
  const resposta = await postNaGraph(
    `${graphBaseUrl()}/${input.phoneNumberId}`,
    input.token,
    { webhook_configuration: { override_callback_uri: "" } },
  );
  if (!resposta.ok) {
    return { ok: false, etapa: "configuracao_do_numero", motivo: motivoDoErro(resposta) };
  }
  return { ok: true, url: null };
}
