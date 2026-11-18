/** Data Manager: aceite da requisição e conclusão assíncrona são estados distintos. */
import { z } from "zod";
import type { ConversaoOffline, CredencialDeConversao, ResultadoDeEnvio } from "../types";
import { configuracaoDoGoogleAds } from "./config";
import { renovarToken } from "./token";
import { telefoneCriptografado } from "./telefone";

const BASE = "https://datamanager.googleapis.com/v1";
const texto = z.string().min(1);
const recebimento = z.object({ requestId: texto });
const diagnostico = z.object({
  requestStatusPerDestination: z.array(
    z.object({
      requestStatus: z.string(),
      destination: z.object({
        operatingAccount: z.object({ accountId: texto }),
        productDestinationId: texto,
      }),
      errorInfo: z
        .object({ errorCounts: z.array(z.object({ reason: z.string() })).optional() })
        .optional(),
      warningInfo: z.object({ warningCounts: z.array(z.unknown()).optional() }).optional(),
    }),
  ),
});

export function montarEvento(credencial: CredencialDeConversao, conversao: ConversaoOffline) {
  const google = credencial.google!;
  const conta = (id: string) => ({ accountType: "GOOGLE_ADS", accountId: id.replace(/\D/g, "") });
  const clique =
    conversao.identificadoresGoogle ??
    (conversao.cliqueDeOrigem ? { gclid: conversao.cliqueDeOrigem } : null);
  const telefone = google.enviarTelefone ? telefoneCriptografado(conversao.telefone) : null;
  return {
    destinations: [
      {
        operatingAccount: conta(google.customerId),
        ...(google.loginCustomerId ? { loginAccount: conta(google.loginCustomerId) } : {}),
        productDestinationId: google.conversionActionId,
      },
    ],
    ...(telefone ? { encoding: "HEX" } : {}),
    events: [
      {
        transactionId: conversao.eventoId,
        eventTimestamp: conversao.ocorridoEm.toISOString(),
        eventSource: "MESSAGE",
        ...(clique ? { adIdentifiers: clique } : {}),
        ...(telefone ? { userData: { userIdentifiers: [{ phoneNumber: telefone }] } } : {}),
        ...(conversao.valorCentavos !== null
          ? {
              conversionValue: conversao.valorCentavos / 100,
              currency: conversao.moeda.toUpperCase(),
            }
          : {}),
      },
    ],
    // Não inventa consentimento. O telefone só vai quando a organização ligou
    // `google_send_hashed_phone` (0436) — e sempre criptografado, nunca em claro.
  };
}

function erroHttp(status: number): ResultadoDeEnvio {
  if (status === 429 || status >= 500)
    return {
      tipo: "transitorio",
      detalhe: `Google temporarily unavailable (HTTP ${status}).`,
    };
  return {
    tipo: "permanente",
    detalhe: `Google refused the operation (HTTP ${status}). Check the Data Manager API in the Google Cloud project, the authorization and the conversion account/action.`,
  };
}

async function chamar(
  credencial: CredencialDeConversao,
  caminho: string,
  corpo?: unknown,
): Promise<{ ok: true; corpo: unknown } | { ok: false; resultado: ResultadoDeEnvio }> {
  const app = configuracaoDoGoogleAds("data_manager");
  if (!app || !credencial.google)
    return {
      ok: false,
      resultado: {
        tipo: "permanente",
        detalhe: "Set up Google's OAuth app on this installation.",
      },
    };
  const token = await renovarToken(app, credencial.google.refreshToken, { agora: new Date() });
  if (!token.ok)
    return {
      ok: false,
      resultado: {
        tipo: token.motivo === "resposta_invalida" ? "transitorio" : "permanente",
        detalhe:
          "Couldn't renew the Google authorization. Try again or reconnect the account.",
      },
    };
  try {
    const resposta = await fetch(`${BASE}/${caminho}`, {
      method: corpo ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${token.token.access_token}`,
        "content-type": "application/json",
      },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!resposta.ok) return { ok: false, resultado: erroHttp(resposta.status) };
    return { ok: true, corpo: await resposta.json() };
  } catch {
    return {
      ok: false,
      resultado: {
        tipo: "transitorio",
        detalhe:
          "No readable response from Google. A new attempt will be made with the same sale identifier.",
      },
    };
  }
}

export async function enviarDataManager(
  credencial: CredencialDeConversao,
  conversao: ConversaoOffline,
): Promise<ResultadoDeEnvio> {
  const resposta = await chamar(credencial, "events:ingest", montarEvento(credencial, conversao));
  if (!resposta.ok) return resposta.resultado;
  const lida = recebimento.safeParse(resposta.corpo);
  if (!lida.success)
    return {
      tipo: "transitorio",
      detalhe: "Google didn't return the receipt. The sending hasn't been confirmed yet.",
    };
  return {
    tipo: "processando",
    protocolo: lida.data.requestId,
    detalhe: "Google received the request and is still processing the conversion.",
  };
}

export async function consultarDataManager(
  credencial: CredencialDeConversao,
  protocolo: string,
): Promise<ResultadoDeEnvio> {
  const resposta = await chamar(
    credencial,
    `requestStatus:retrieve?${new URLSearchParams({ requestId: protocolo })}`,
  );
  if (!resposta.ok) return resposta.resultado;
  const lida = diagnostico.safeParse(resposta.corpo);
  if (!lida.success || lida.data.requestStatusPerDestination.length !== 1) {
    return {
      tipo: "transitorio",
      detalhe: "Google hasn't returned a recognized diagnosis for this conversion yet.",
    };
  }
  const status = lida.data.requestStatusPerDestination[0]!;
  if (
    status.destination.operatingAccount.accountId !==
      credencial.google?.customerId.replace(/\D/g, "") ||
    status.destination.productDestinationId !== credencial.google.conversionActionId
  ) {
    return {
      tipo: "permanente",
      detalhe:
        "The connection changed account or action since the sending. Restore the original destination to look up the receipt; the sale wasn't resent.",
    };
  }
  if (status.requestStatus === "SUCCESS") {
    const avisos = status.warningInfo?.warningCounts?.length ?? 0;
    return {
      tipo: "ok",
      detalhe: `Processing completed by Google${avisos ? " com avisos; consulte os diagnósticos da conta" : ""}. Attribution should be checked in the ads manager.`,
    };
  }
  if (status.requestStatus === "FAILED" || status.requestStatus === "PARTIAL_SUCCESS") {
    // Só códigos enumerados, sem mensagem remota que possa repetir dados do cliente.
    const codigos = status.errorInfo?.errorCounts
      ?.map((e) => e.reason)
      .filter((c) => /^[A-Z_]+$/.test(c))
      .join(", ")
      .slice(0, 300);
    return {
      tipo: "permanente",
      rejeicaoConfirmada: true,
      detalhe: `Google finished processing with a rejection: ${codigos || status.requestStatus}. See the account's diagnostics.`,
    };
  }
  return {
    tipo: "processando",
    protocolo,
    detalhe: "Waiting for Google to finish processing.",
  };
}
