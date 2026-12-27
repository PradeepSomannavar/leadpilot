import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

export interface WacallsSessionInfo {
  id: string;
  name: string;
  jid: string;
  state: string;
  paired: boolean;
}

export interface WacallsCallRecord {
  sessionId: string;
  callId: string;
  owner: string | null;
  direction: "inbound" | "outbound";
  peer: string;
  startedAt: number;
  status: "starting" | "ringing" | "connected" | "ended";
  endedAt?: number;
  endReason?: string;
}

export class WacallsClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiToken: string,
  ) {}

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiToken}`,
        ...init?.headers,
      },
      cache: "no-store",
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`wacalls_${res.status}: ${body.slice(0, 200)}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async createSession(name: string): Promise<{ id: string }> {
    return this.req("/api/sessions", { method: "POST", body: JSON.stringify({ name }) });
  }

  async listSessions(): Promise<WacallsSessionInfo[]> {
    const out = await this.req<{ sessions: WacallsSessionInfo[] }>("/api/sessions");
    return out.sessions;
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.req(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
  }

  async logoutSession(sessionId: string): Promise<void> {
    await this.req(`/api/sessions/${encodeURIComponent(sessionId)}/logout`, { method: "POST" });
  }

  async startCall(sessionId: string, clientId: string, phone: string): Promise<{ callId: string }> {
    const out = await this.req<{ call: { callId: string } }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/calls`,
      {
        method: "POST",
        headers: { "X-Client-Id": clientId },
        body: JSON.stringify({ phone }),
      },
    );
    return out.call;
  }

  async exchangeWebrtc(
    sessionId: string,
    callId: string,
    sdpOffer: string,
  ): Promise<{ sdpAnswer: string }> {
    const out = await this.req<{ sdp_answer: string }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/calls/${encodeURIComponent(callId)}/webrtc`,
      { method: "POST", body: JSON.stringify({ sdp_offer: sdpOffer }) },
    );
    return { sdpAnswer: out.sdp_answer };
  }

  async acceptCall(sessionId: string, callId: string, clientId: string): Promise<void> {
    await this.req(
      `/api/sessions/${encodeURIComponent(sessionId)}/calls/${encodeURIComponent(callId)}/accept`,
      { method: "POST", headers: { "X-Client-Id": clientId } },
    );
  }

  async rejectCall(sessionId: string, callId: string): Promise<void> {
    await this.req(
      `/api/sessions/${encodeURIComponent(sessionId)}/calls/${encodeURIComponent(callId)}/reject`,
      { method: "POST" },
    );
  }

  async endCall(sessionId: string, callId: string): Promise<void> {
    await this.req(
      `/api/sessions/${encodeURIComponent(sessionId)}/calls/${encodeURIComponent(callId)}`,
      { method: "DELETE" },
    );
  }

  async history(
    sessionId: string,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<{ calls: WacallsCallRecord[]; nextCursor: string | null }> {
    const search = new URLSearchParams();
    if (opts.limit !== undefined) search.set("limit", String(opts.limit));
    if (opts.cursor) search.set("cursor", opts.cursor);
    const qs = search.toString();
    const out = await this.req<{ calls: WacallsCallRecord[]; nextCursor?: string | null }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/history${qs ? `?${qs}` : ""}`,
    );
    return { calls: out.calls ?? [], nextCursor: out.nextCursor ?? null };
  }
}

export function getWacallsClient(): WacallsClient | null {
  const url = (env.WACALLS_API_BASE_URL ?? "").trim();
  const token = (env.WACALLS_API_TOKEN ?? "").trim();
  if (!url) {
    logger.debug("wacalls: WACALLS_API_BASE_URL ausente, cliente indisponível");
    return null;
  }
  if (!token) {
    logger.warn("wacalls: WACALLS_API_TOKEN ausente — a API do WaCalls exige Bearer", {});
    return null;
  }
  return new WacallsClient(url, token);
}

export function isWacallsDisconnected(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("websocket not connected");
}

export function wacallsFriendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (isWacallsDisconnected(err)) {
    return "The voice number is disconnected from WhatsApp right now. Wait a few seconds and try again; if it continues, disconnect the number and pair it again in Settings › Channels.";
  }
  if (msg.includes("wacalls_401") || msg.includes("wacalls_403")) {
    return "The voice calling service refused this server's credential. Check WACALLS_API_TOKEN.";
  }
  if (msg.includes("operator already on a call")) {
    return "You're already on another call. End it before starting a new one.";
  }
  if (msg.includes("not paired")) {
    return "The voice calling number hasn't been paired yet. Set it up in Settings › Channels.";
  }
  if (msg.includes("no such session") || /\bno session\b/.test(msg)) {
    return "Voice call session not found.";
  }
  return "Couldn't complete the call. Try again in a moment.";
}
