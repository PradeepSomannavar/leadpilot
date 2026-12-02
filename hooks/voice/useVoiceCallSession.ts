"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { randomId } from "@/lib/random-id";
import { float32ToInt16LE, int16LEToFloat32 } from "@/lib/wacalls/pcm";

export type VoiceCallStatus = "starting" | "ringing" | "connected" | "ended";

export type EstadoDaMidia = "ociosa" | "negociando" | "aberta" | "com_audio" | "sem_rota" | "caiu" | "falhou";

const OPENING_DEADLINE_MS = 12_000;

export interface VoiceCallRow {
  id: string;
  contact_id: string | null;
  direction: "inbound" | "outbound";
  peer_phone: string;
  status: VoiceCallStatus;
  end_reason: string | null;
  started_at: string;
  answered_at: string | null;
  owner_user_id?: string | null;
  created_by?: string | null;
}

export interface FimDaChamada {
  id: string;
  contact_id: string | null;
  end_reason: string | null;
  atendida: boolean;
  porMim: boolean;
}

interface VoiceCallsListResponse {
  data: VoiceCallRow[];
}

export function mesclarRespostaDaChamada(
  current: VoiceCallRow | null,
  response: VoiceCallRow,
): VoiceCallRow {
  if (!current || current.id !== response.id) return response;
  const merged = { ...response } as Record<string, unknown>;
  for (const [key, value] of Object.entries(current)) {
    if (value !== null && value !== undefined) merged[key] = value;
  }
  return merged as unknown as VoiceCallRow;
}

const TAB_MARK = "voz:midia";
const TAB_ID = "voz:aba";

let inMemoryMark: string | null = null;
const markListeners = new Set<() => void>();

function readMarkOfTab(): string | null {
  try {
    return window.sessionStorage.getItem(TAB_MARK);
  } catch {
    return inMemoryMark;
  }
}

function storeMarkOfTab(callId: string | null): void {
  inMemoryMark = callId;
  try {
    if (callId) window.sessionStorage.setItem(TAB_MARK, callId);
    else window.sessionStorage.removeItem(TAB_MARK);
  } catch {
    // Storage bloqueado: fica o espelho em memória.
  }
  markListeners.forEach((notify) => notify());
}

function signMarkOfTab(notify: () => void): () => void {
  markListeners.add(notify);
  return () => {
    markListeners.delete(notify);
  };
}
const withoutServerMark = () => null;

function tabId(): string | undefined {
  try {
    let id = window.sessionStorage.getItem(TAB_ID);
    if (!id) {
      id = randomId();
      window.sessionStorage.setItem(TAB_ID, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

const STATUS_ORDER: Record<VoiceCallStatus, number> = {
  starting: 0,
  ringing: 1,
  connected: 2,
  ended: 3,
};

export const RECONCILIAR_CHAMADA_MS = 10_000;

function isRelevant(row: VoiceCallRow): boolean {
  return row.status !== "ended";
}

export function useVoiceCallSession(remoteAudioRef: RefObject<HTMLAudioElement | null>) {
  const { user, activeOrg } = useAuth();
  const canEnable = usePermission("voice.call");
  const orgId = canEnable ? activeOrg?.orgId : undefined;

  const [call, setCall] = useState<VoiceCallRow | null>(null);
  const [muted, setMuted] = useState(false);
  const [connectingMedia, setConnectingMedia] = useState(false);
  const [mediaState, setMediaState] = useState<EstadoDaMidia>("ociosa");

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const deadlineRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receivedAudioRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const callRef = useRef<VoiceCallRow | null>(null);
  const isAcceptingRef = useRef(false);
  const closingRef = useRef(false);
  const [closing, setClosing] = useState(false);
  const [lastEnd, setLastEnd] = useState<FimDaChamada | null>(null);
  const channelOpenedRef = useRef(false);
  const mediaAttemptedRef = useRef<string | null>(null);
  const mediaGenerationRef = useRef(0);
  const lastCallRef = useRef<string | null>(null);
  const closedRef = useRef(new Set<string>());
  const tabMark = useSyncExternalStore(signMarkOfTab, readMarkOfTab, withoutServerMark);
  useEffect(() => {
    callRef.current = call;
  }, [call]);

  const mine =
    !!call &&
    (call.owner_user_id
      ? call.owner_user_id === user.id
      : !!call.created_by && call.created_by === user.id);

  const mediaInAnotherTab = mine && call?.status === "connected" && tabMark !== call.id;

  const teardownMedia = useCallback(() => {
    mediaGenerationRef.current++;
    try {
      dcRef.current?.close();
    } catch {}
    dcRef.current = null;

    try {
      pcRef.current?.close();
    } catch {}
    pcRef.current = null;

    try {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    localStreamRef.current = null;

    try {
      void audioCtxRef.current?.close();
    } catch {}
    audioCtxRef.current = null;

    if (deadlineRef.current) clearTimeout(deadlineRef.current);
    deadlineRef.current = null;
    receivedAudioRef.current = false;

    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    setMuted(false);
    setConnectingMedia(false);
    setMediaState("ociosa");
  }, [remoteAudioRef]);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    const booked = readMarkOfTab();
    const url = booked
      ? `/api/v1/voice/calls/history?id=${encodeURIComponent(booked)}&limit=1`
      : "/api/v1/voice/calls/history?limit=5";
    apiClient
      .get<VoiceCallsListResponse>(url)
      .then(async (res) => {
        let rows = res.data;
        if (booked && !rows.some((r) => r.id === booked && isRelevant(r))) {
          rows = (await apiClient.get<VoiceCallsListResponse>("/api/v1/voice/calls/history?limit=5")).data;
        }
        if (cancelled) return;
        const active = rows.find((r) => isRelevant(r) && !closedRef.current.has(r.id));
        if (active) setCall((current) => current ?? active);
      })
      .catch(() => {
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  const reconcile = useCallback(async () => {
    const current = callRef.current;
    if (!current || !isRelevant(current)) return;
    try {
      const res = await apiClient.get<VoiceCallsListResponse>(
        `/api/v1/voice/calls/history?id=${encodeURIComponent(current.id)}&limit=1`,
      );
      const inServer = res.data.find((r) => r.id === current.id);
      if (!inServer) return;
      if (inServer.status === "ended" && !closedRef.current.has(inServer.id)) {
        closedRef.current.add(inServer.id);
        setLastEnd({
          id: inServer.id,
          contact_id: inServer.contact_id,
          end_reason: inServer.end_reason,
          atendida: !!inServer.answered_at,
          porMim: closingRef.current,
        });
      }
      setCall((now) => {
        if (!now || now.id !== inServer.id) return now;
        if (STATUS_ORDER[inServer.status] <= STATUS_ORDER[now.status]) return now;
        return isRelevant(inServer) ? { ...now, ...inServer } : null;
      });
    } catch {
      // Sem resposta agora; o intervalo pergunta de novo.
    }
  }, []);

  const onRealtimeChange = useCallback((payload: unknown) => {
    if ((payload as { tipo?: string } | null)?.tipo === "reassinado") {
      void reconcile();
      return;
    }
    const row = (payload as { new?: VoiceCallRow } | null)?.new;
    if (!row?.id) return;
    if (row.status === "ended") {
      const current = callRef.current;
      if (current?.id === row.id && !closedRef.current.has(row.id)) {
        setLastEnd({
          id: row.id,
          contact_id: row.contact_id ?? current.contact_id,
          end_reason: row.end_reason,
          atendida: !!(row.answered_at ?? current.answered_at),
          porMim: closingRef.current,
        });
      }
      closedRef.current.add(row.id);
    } else if (closedRef.current.has(row.id)) return;
    setCall((current) => {
      if (current && current.id !== row.id && isRelevant(current)) return current;
      return isRelevant(row) ? row : null;
    });
  }, [reconcile]);

  useRealtimeChannel({
    name: "voice-calls",
    postgresChanges: {
      event: "*",
      table: "voice_calls",
      filter: orgId ? `organization_id=eq.${orgId}` : undefined,
    },
    onChange: onRealtimeChange,
    enabled: !!orgId,
  });

  const connectMedia = useCallback(async (callId: string) => {
    mediaAttemptedRef.current = callId;
    const generation = ++mediaGenerationRef.current;
    setConnectingMedia(true);
    setMediaState("negociando");
    receivedAudioRef.current = false;
    channelOpenedRef.current = false;

    let myStream: MediaStream | null = null;
    let myConnection: RTCPeerConnection | null = null;
    let myContext: AudioContext | null = null;
    const superseded = () => {
      if (mediaGenerationRef.current === generation) return false;
      try {
        myStream?.getTracks().forEach((t) => t.stop());
      } catch {}
      try {
        myConnection?.close();
      } catch {}
      try {
        void myContext?.close();
      } catch {}
      return true;
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      myStream = stream;
      if (superseded()) return;
      localStreamRef.current = stream;

      const pc = new RTCPeerConnection({ iceServers: [] });
      myConnection = pc;
      pcRef.current = pc;

      const dc = pc.createDataChannel("pcm", { ordered: true });
      dc.binaryType = "arraybuffer";
      dcRef.current = dc;

      dc.onopen = () => {
        channelOpenedRef.current = true;
        setMediaState(receivedAudioRef.current ? "com_audio" : "aberta");
      };
      pc.onconnectionstatechange = () => {
        if (mediaGenerationRef.current !== generation) return;
        const state = pc.connectionState;
        if (state === "failed" || state === "closed" || state === "disconnected") {
          setMediaState(channelOpenedRef.current ? "caiu" : "sem_rota");
          void reconcile();
          return;
        }
        if (state === "connected" && dc.readyState === "open") {
          setMediaState(receivedAudioRef.current ? "com_audio" : "aberta");
        }
      };
      deadlineRef.current = setTimeout(() => {
        setMediaState((current) => (current === "negociando" ? "sem_rota" : current));
      }, OPENING_DEADLINE_MS);

      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioContextClass({ sampleRate: 16000 });
      myContext = ctx;
      audioCtxRef.current = ctx;

      await ctx.audioWorklet.addModule("/worklets/capture-processor.js");
      if (superseded()) return;
      await ctx.audioWorklet.addModule("/worklets/playback-processor.js");
      if (superseded()) return;
      await ctx.resume();
      if (superseded()) return;

      const micSource = ctx.createMediaStreamSource(stream);
      const captureNode = new AudioWorkletNode(ctx, "capture-processor");
      captureNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (dc.readyState === "open") {
          dc.send(float32ToInt16LE(e.data));
        }
      };
      micSource.connect(captureNode);
      captureNode.connect(ctx.destination);

      // DataChannel (PCM 16-bit LE) -> playback-processor -> MediaStreamDestination -> tag <audio>
      const playbackNode = new AudioWorkletNode(ctx, "playback-processor");
      const streamDest = ctx.createMediaStreamDestination();
      playbackNode.connect(streamDest);
      dc.onmessage = (e: MessageEvent<ArrayBuffer>) => {
        if (!receivedAudioRef.current) {
          receivedAudioRef.current = true;
          setMediaState("com_audio");
        }
        playbackNode.port.postMessage(int16LEToFloat32(e.data));
      };

      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = streamDest.stream;
        void remoteAudioRef.current.play().catch(() => {});
      }

      const offer = await pc.createOffer();
      if (superseded()) return;
      await pc.setLocalDescription(offer);
      if (superseded()) return;

      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === "complete") {
          resolve();
        } else {
          const checkState = () => {
            if (pc.iceGatheringState === "complete") {
              pc.removeEventListener("icegatheringstatechange", checkState);
              resolve();
            }
          };
          pc.addEventListener("icegatheringstatechange", checkState);
        }
      });

      if (superseded()) return;
      const res = await apiClient.post<{ data: { sdpAnswer: string } }>(
        `/api/v1/voice/calls/${callId}/webrtc`,
        { sdpOffer: pc.localDescription!.sdp, aba: tabId() },
      );
      if (superseded()) return;
      await pc.setRemoteDescription({ type: "answer", sdp: res.data.sdpAnswer });
    } catch (err) {
      if (mediaGenerationRef.current !== generation) return;
      showApiError(err);
      teardownMedia();
      setMediaState("falhou");
    } finally {
      if (mediaGenerationRef.current === generation) setConnectingMedia(false);
    }
  }, [remoteAudioRef, teardownMedia, reconcile]);

  useEffect(() => {
    const live = !!call && isRelevant(call);
    if (live) lastCallRef.current = call.id;

    if (!live) {
      if (pcRef.current || localStreamRef.current || mediaAttemptedRef.current) teardownMedia();
      const ended = lastCallRef.current;
      if (ended && readMarkOfTab() === ended) storeMarkOfTab(null);
      if (ended) {
        mediaAttemptedRef.current = null;
        lastCallRef.current = null;
      }
      return;
    }

    const connected = call.status === "connected";
    if (mine && tabMark === call.id && connected && mediaAttemptedRef.current !== call.id && !pcRef.current) {
      void connectMedia(call.id);
    }
  }, [mine, call, tabMark, connectMedia, teardownMedia]);

  const liveCallId = call && isRelevant(call) ? call.id : null;
  useEffect(() => {
    if (!liveCallId) return;
    const interval = setInterval(() => void reconcile(), RECONCILIAR_CHAMADA_MS);
    const onReturn = () => {
      if (document.visibilityState === "visible") void reconcile();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [liveCallId, reconcile]);

  const listenHere = useCallback(() => {
    const current = callRef.current;
    if (!current || !isRelevant(current)) return;
    teardownMedia();
    storeMarkOfTab(current.id);
    void connectMedia(current.id);
  }, [connectMedia, teardownMedia]);

  const startCall = useCallback(async (contactId: string) => {
    if (!canEnable) return;
    let created: VoiceCallRow;
    try {
      const res = await apiClient.post<{ data: VoiceCallRow }>("/api/v1/voice/calls", { contactId });
      created = res.data;
    } catch (err) {
      showApiError(err);
      return;
    }
    storeMarkOfTab(created.id);
    lastCallRef.current = created.id;
    setCall((current) => mesclarRespostaDaChamada(current, created));
    void connectMedia(created.id);
  }, [canEnable, connectMedia]);

  const acceptCall = useCallback(async () => {
    const current = callRef.current;
    if (!current || isAcceptingRef.current) return;
    isAcceptingRef.current = true;
    storeMarkOfTab(current.id);
    try {
      await apiClient.post(`/api/v1/voice/calls/${current.id}/accept`, {});
      void connectMedia(current.id);
    } catch (err) {
      storeMarkOfTab(null);
      showApiError(err);
    } finally {
      isAcceptingRef.current = false;
    }
  }, [connectMedia]);

  const rejectCall = useCallback(async () => {
    const current = callRef.current;
    if (!current) return;
    try {
      await apiClient.post(`/api/v1/voice/calls/${current.id}/reject`, {});
    } catch (err) {
      showApiError(err);
    } finally {
      closedRef.current.add(current.id);
      setCall(null);
    }
  }, []);

  const hangUp = useCallback(async () => {
    const current = callRef.current;
    if (!current || closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    try {
      await apiClient.delete(`/api/v1/voice/calls/${current.id}`);
    } catch (err) {
      showApiError(err);
    } finally {
      if (!closedRef.current.has(current.id)) {
        setLastEnd({
          id: current.id,
          contact_id: current.contact_id,
          end_reason: current.end_reason,
          atendida: !!current.answered_at,
          porMim: true,
        });
      }
      closedRef.current.add(current.id);
      closingRef.current = false;
      setClosing(false);
      setCall(null);
    }
  }, []);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !muted;
    stream.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  }, [muted]);

  useEffect(() => teardownMedia, [teardownMedia]);

  return {
    call,
    minha: mine,
    muted,
    connectingMedia,
    estadoDaMidia: mediaState,
    midiaEmOutraAba: mediaInAnotherTab,
    encerrando: closing,
    ultimoFim: lastEnd,
    startCall,
    acceptCall,
    rejectCall,
    hangUp,
    toggleMute,
    ouvirAqui: listenHere,
  };
}
