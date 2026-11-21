/** workers/voice-agent/ariClient.ts */

import WebSocket from "ws";

const ARI_URL = process.env.ARI_URL!;
const ARI_USERNAME = process.env.ARI_USERNAME!;
const ARI_PASSWORD = process.env.ARI_PASSWORD!;
const ARI_APP = process.env.ARI_APP ?? "voice-agent";

function authHeader() {
  const token = Buffer.from(`${ARI_USERNAME}:${ARI_PASSWORD}`).toString("base64");
  return { Authorization: `Basic ${token}` };
}

async function ariFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${ARI_URL}${path}`, {
    ...init,
    headers: { ...authHeader(), "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`ARI ${init.method ?? "GET"} ${path} -> ${res.status}: ${body}`);
  }
  const ct = res.headers.get("content-type") ?? "";
  return ct.includes("application/json") ? res.json() : null;
}

// ---------- Chamadas de saída (originate) ----------

export interface OriginateParams {
  toNumber: string;        // número de destino, ex: "5551999998888"
  fromNumber?: string;     // caller ID opcional
  trunkEndpoint: string;   // ex: "PJSIP/meu-trunk" (tech/nome-do-endpoint)
  callerLabel?: string;    // vira variable no dialplan, útil pra correlacionar com crm_calls
  /**
   * ID que o PRÓPRIO chamador escolhe pro canal (ARI aceita `channelId` no
   * create). Existe pra fechar uma race real:
   */
  channelId: string;
}

/**
 * Origina uma chamada de saída e entrega direto pro dialplan (contexto
 * [voice-agent-out] em extensions.conf), NÃO pra Stasis app.
 */
export async function originateCall(params: OriginateParams) {
  // PJSIP rejeita "+" no dial string ("Could not create dialog to invalid
  // URI") — E.164 com "+" é o formato de armazenamento/exibição (crm_calls …
  const dialNumber = params.toNumber.replace(/^\+/, "");

  // Formato PJSIP/<endpoint>/<uri> falha com "Could not create dialog to
  // invalid URI" pra número cru (testado ao vivo, os dois com e sem "+"). …
  const [tech, endpointName] = params.trunkEndpoint.split("/");
  const endpoint = `${tech}/${dialNumber}@${endpointName}`;

  return ariFetch("/ari/channels", {
    method: "POST",
    body: JSON.stringify({
      endpoint,
      context: "voice-agent-out",
      extension: "s",
      priority: 1,
      channelId: params.channelId,
      callerId: params.fromNumber,
      variables: {
        AUDIOSOCKET_UUID: params.channelId,
        ...(params.callerLabel ? { CALL_LABEL: params.callerLabel } : {}),
      },
    }),
  });
}

// ---------- Controle de canal ----------

export async function answerChannel(channelId: string) {
  return ariFetch(`/ari/channels/${channelId}/answer`, { method: "POST" });
}

export async function hangupChannel(channelId: string, reason = "normal") {
  return ariFetch(`/ari/channels/${channelId}?reason=${reason}`, { method: "DELETE" });
}

// ---------- Entrega pro dialplan (AudioSocket, chamadas de ENTRADA) ----------

/**
 * Seta uma variável de canal — usado pra passar o UUID do AudioSocket antes
 * de devolver o canal pro dialplan (`continueDialplan`).
 */
export async function setChannelVariable(channelId: string, variable: string, value: string) {
  return ariFetch(`/ari/channels/${channelId}/variable?variable=${encodeURIComponent(variable)}&value=${encodeURIComponent(value)}`, {
    method: "POST",
  });
}

/**
 * Devolve o controle do canal pro dialplan, num contexto/extensão/prioridade
 * específicos — usado pra sair da Stasis app depois que o worker já resolveu …
 */
export async function continueDialplan(channelId: string, context: string, extension: string, priority = 1) {
  return ariFetch(`/ari/channels/${channelId}/continue`, {
    method: "POST",
    body: JSON.stringify({ context, extension, priority }),
  });
}

// ---------- Eventos (WebSocket) ----------

/** Só os campos que o worker de voz lê — o envelope ARI real tem muito mais. */
export interface AriChannel {
  id: string;
  dialplan?: { exten?: string };
  caller?: { number?: string; name?: string };
}

export interface AriEvent {
  type: string;
  channel?: AriChannel;
  /** Só em ChannelDestroyed -- motivo do fim da chamada (texto ITU Q.850). */
  cause_txt?: string;
}

export type AriEventHandler = (event: AriEvent) => void | Promise<void>;

export function connectAriEvents(onEvent: AriEventHandler): WebSocket {
  const wsUrl = `${process.env.ARI_WS_URL}?app=${ARI_APP}&api_key=${ARI_USERNAME}:${ARI_PASSWORD}&subscribeAll=true`;
  const ws = new WebSocket(wsUrl);

  ws.on("message", (raw) => {
    try {
      const event = JSON.parse(raw.toString());
      void onEvent(event);
    } catch (err) {
      console.error("[ari] evento inválido:", err);
    }
  });

  ws.on("close", () => console.warn("[ari] websocket fechado — reconectar via supervisor do worker"));
  ws.on("error", (err) => console.error("[ari] erro de websocket:", err));

  return ws;
}
