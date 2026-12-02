import { graphBaseUrl } from "./graph-base";

export type EtapaDoWebhook = "inscricao_na_waba" | "configuracao_do_numero";

export type DesfechoDoWebhook =
  | { ok: true; url: string | null }
  | { ok: false; etapa: EtapaDoWebhook; motivo: string };

interface ResponseOfGraph {
  ok: boolean;
  status: number;
  body: unknown;
}

function reasonOfError(res: ResponseOfGraph): string {
  const b = res.body as { error?: { message?: string; error_data?: { details?: string } } } | null;
  return (
    b?.error?.error_data?.details ??
    b?.error?.message ??
    (res.status === 0 ? "network unavailable" : `http_${res.status}`)
  );
}

async function postInGraph(url: string, token: string, bodyLocal: unknown): Promise<ResponseOfGraph> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(bodyLocal),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      body: { error: { message: `network unavailable: ${err instanceof Error ? err.message : "erro"}` } },
    };
  }
}

export function urlDeCallbackDaSessao(base: string, webhookPathToken: string): string {
  return `${base.replace(/\/+$/, "")}/api/v1/webhooks/meta/${webhookPathToken}`;
}

export async function registrarWebhookDoNumero(input: {
  phoneNumberId: string;
  wabaId: string;
  token: string;
  callbackUrl: string;
  verifyToken: string;
}): Promise<DesfechoDoWebhook> {
  const enrollment = await postInGraph(
    `${graphBaseUrl()}/${input.wabaId}/subscribed_apps`,
    input.token,
    {},
  );
  if (!enrollment.ok) {
    return { ok: false, etapa: "inscricao_na_waba", motivo: reasonOfError(enrollment) };
  }

  const configuration = await postInGraph(
    `${graphBaseUrl()}/${input.phoneNumberId}`,
    input.token,
    {
      webhook_configuration: {
        override_callback_uri: input.callbackUrl,
        verify_token: input.verifyToken,
      },
    },
  );
  if (!configuration.ok) {
    return { ok: false, etapa: "configuracao_do_numero", motivo: reasonOfError(configuration) };
  }

  return { ok: true, url: input.callbackUrl };
}

export async function desfazerWebhookDoNumero(input: {
  phoneNumberId: string;
  token: string;
}): Promise<DesfechoDoWebhook> {
  const response = await postInGraph(
    `${graphBaseUrl()}/${input.phoneNumberId}`,
    input.token,
    { webhook_configuration: { override_callback_uri: "" } },
  );
  if (!response.ok) {
    return { ok: false, etapa: "configuracao_do_numero", motivo: reasonOfError(response) };
  }
  return { ok: true, url: null };
}
