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


export interface OriginateParams {
  toNumber: string;
  fromNumber?: string;
  trunkEndpoint: string;
  callerLabel?: string;
  channelId: string;
}

export async function originateCall(params: OriginateParams) {
  const dialNumber = params.toNumber.replace(/^\+/, "");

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


export async function answerChannel(channelId: string) {
  return ariFetch(`/ari/channels/${channelId}/answer`, { method: "POST" });
}

export async function hangupChannel(channelId: string, reason = "normal") {
  return ariFetch(`/ari/channels/${channelId}?reason=${reason}`, { method: "DELETE" });
}


export async function setChannelVariable(channelId: string, variable: string, value: string) {
  return ariFetch(`/ari/channels/${channelId}/variable?variable=${encodeURIComponent(variable)}&value=${encodeURIComponent(value)}`, {
    method: "POST",
  });
}

export async function continueDialplan(channelId: string, context: string, extension: string, priority = 1) {
  return ariFetch(`/ari/channels/${channelId}/continue`, {
    method: "POST",
    body: JSON.stringify({ context, extension, priority }),
  });
}


export interface AriChannel {
  id: string;
  dialplan?: { exten?: string };
  caller?: { number?: string; name?: string };
}

export interface AriEvent {
  type: string;
  channel?: AriChannel;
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
