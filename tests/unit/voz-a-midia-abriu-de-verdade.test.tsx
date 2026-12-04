import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  onChange: null as ((p: unknown) => void) | null,
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: spy.get, post: spy.post, delete: spy.del },
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (options: { onChange?: (p: unknown) => void }) => {
    spy.onChange = options.onChange ?? null;
    return { status: "SUBSCRIBED" };
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/app/providers", () => ({
  Providers: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
  resetRealtimeAuthentication: vi.fn(),
}));

import { AuthProvider } from "@/hooks/auth/AuthProvider";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { useVoiceCallSession } from "@/hooks/voice/useVoiceCallSession";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const CALL = "33333333-3333-4333-8333-333333333333";


interface ChannelFalse {
  label: string;
  readyState: RTCDataChannelState;
  binaryType: string;
  onopen: (() => void) | null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null;
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

interface ConnectionFalse {
  connectionState: RTCPeerConnectionState;
  iceGatheringState: RTCIceGatheringState;
  localDescription: { sdp: string };
  onconnectionstatechange: (() => void) | null;
  canal: ChannelFalse;
}


let connection: ConnectionFalse | null = null;

let worklets: Record<string, { port: { postMessage: ReturnType<typeof vi.fn> } }> = {};

function installDublesDoBrowser() {
  connection = null;
  worklets = {};

  Object.defineProperty(globalThis.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn(), enabled: true }] })),
    },
  });

  class RTCPeerConnectionFalse {
    connectionState: RTCPeerConnectionState = "new";
    iceGatheringState: RTCIceGatheringState = "complete";
    localDescription = { sdp: "v=0 oferta" };
    onconnectionstatechange: (() => void) | null = null;
    canal!: ChannelFalse;
    constructor() {
      connection = this as unknown as ConnectionFalse;
    }
    createDataChannel(label: string): ChannelFalse {
      this.canal = {
        label,
        readyState: "connecting",
        binaryType: "blob",
        onopen: null,
        onmessage: null,
        send: vi.fn(),
        close: vi.fn(),
      };
      return this.canal;
    }
    async createOffer() {
      return { type: "offer", sdp: "v=0 oferta" };
    }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    addEventListener() {}
    removeEventListener() {}
    close() {}
  }

  class AudioWorkletNodeFalse {
    port = { onmessage: null, postMessage: vi.fn() };
    constructor(ctx: unknown, name: string) {
      worklets[name] = this;
    }
    connect() {}
    disconnect() {}
  }

  class AudioContextFalse {
    destination = {};
    audioWorklet = { addModule: vi.fn(async () => {}) };
    async resume() {}
    async close() {}
    createMediaStreamSource() {
      return { connect: () => {} };
    }
    createMediaStreamDestination() {
      return { stream: {} };
    }
  }

  vi.stubGlobal("RTCPeerConnection", RTCPeerConnectionFalse);
  vi.stubGlobal("AudioWorkletNode", AudioWorkletNodeFalse);
  vi.stubGlobal("AudioContext", AudioContextFalse);
  (globalThis as unknown as { window: Record<string, unknown> }).window.AudioContext =
    AudioContextFalse as unknown as typeof AudioContext;
}

function user(): AuthUser {
  return {
    id: EU,
    email: "quem@exemplo.com",
    full_name: "Quem Atende",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [],
  } as AuthUser;
}

const org: ActiveOrg = { orgId: ORG, name: "Org de teste", role: "agent" };

function rowConnected() {
  return {
    id: CALL,
    contact_id: null,
    direction: "outbound",
    peer_phone: "+5511999998888",
    status: "connected",
    end_reason: null,
    started_at: new Date().toISOString(),
    answered_at: new Date().toISOString(),
    owner_user_id: EU,
    created_by: EU,
  };
}

async function assentar(voltas = 10) {
  for (let i = 0; i < voltas; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function inCall() {
  window.sessionStorage.setItem("voz:midia", CALL);
  const ref = { current: null };
  const view = renderHook(() => useVoiceCallSession(ref), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthProvider user={user()} activeOrg={org}>
        {children}
      </AuthProvider>
    ),
  });
  await assentar();
  await act(async () => {
    spy.onChange?.({ new: rowConnected() });
  });
  await assentar();
  return view;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.useFakeTimers();
  installDublesDoBrowser();
  spy.get.mockResolvedValue({ data: [] });
  spy.post.mockResolvedValue({ data: { sdpAnswer: "v=0 resposta" } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the panel only says there is audio when the media has actually opened", () => {
  it("the call connected to the bank, alone, is not audio proof", async () => {
    const { result } = await inCall();



    expect(result.current.call?.status).toBe("connected");
    expect(connection).not.toBeNull();
    expect(connection?.canal.label).toBe("pcm");
    expect(result.current.estadoDaMidia).toBe("negociando");
  });

  it("channel `pcm` opening proves the route — ICE, DTLS and SCTP had to close", async () => {
    const { result } = await inCall();
    await act(async () => {
      connection!.canal.readyState = "open";
      connection!.canal.onopen?.();
    });
    expect(result.current.estadoDaMidia).toBe("aberta");
  });

  it("the first PCM frame is proof that there is SOUND, not just route", async () => {
    const { result } = await inCall();
    await act(async () => {
      connection!.canal.readyState = "open";
      connection!.canal.onopen?.();
    });
    await act(async () => {
      connection!.canal.onmessage?.({ data: new ArrayBuffer(256) });
    });
    expect(result.current.estadoDaMidia).toBe("com_audio");
  });

  it("ICE failing becomes `sem_rota` immediately, without waiting for any deadline", async () => {
    const { result } = await inCall();
    await act(async () => {
      connection!.connectionState = "failed";
      connection!.onconnectionstatechange?.();
    });
    expect(result.current.estadoDaMidia).toBe("sem_rota");
  });

  it("channel that never opens stops staying forever on `negociando`", async () => {
    const { result } = await inCall();
    expect(result.current.estadoDaMidia).toBe("negociando");


    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(result.current.estadoDaMidia).toBe("negociando");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(result.current.estadoDaMidia).toBe("sem_rota");
  });

  it("the deadline does not run over a channel that opened before it", async () => {
    const { result } = await inCall();
    await act(async () => {
      connection!.canal.readyState = "open";
      connection!.canal.onopen?.();
      connection!.canal.onmessage?.({ data: new ArrayBuffer(256) });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(result.current.estadoDaMidia).toBe("com_audio");
  });

  it("reconnection returns state: a network hiccup does not hold the panel at `caiu`", async () => {
    const { result } = await inCall();
    await act(async () => {
      connection!.canal.readyState = "open";
      connection!.canal.onopen?.();
      connection!.canal.onmessage?.({ data: new ArrayBuffer(256) });
    });
    await act(async () => {
      connection!.connectionState = "disconnected";
      connection!.onconnectionstatechange?.();
    });


    expect(result.current.estadoDaMidia).toBe("caiu");



    await act(async () => {
      connection!.connectionState = "connected";
      connection!.onconnectionstatechange?.();
    });
    expect(result.current.estadoDaMidia).toBe("com_audio");
  });

  it("state accounting does not swallow audio: every frame reaches playback", async () => {
    await inCall();
    await act(async () => {
      connection!.canal.readyState = "open";
      connection!.canal.onopen?.();
    });
    await act(async () => {
      for (let i = 0; i < 500; i++) connection!.canal.onmessage?.({ data: new ArrayBuffer(256) });
    });
    expect(worklets["playback-processor"]?.port.postMessage).toHaveBeenCalledTimes(500);
  });

  it("ending the call returns the media to `ociosa`", async () => {
    const { result } = await inCall();
    await act(async () => {
      connection!.canal.readyState = "open";
      connection!.canal.onopen?.();
    });
    await act(async () => {
      spy.onChange?.({ new: { ...rowConnected(), status: "ended" } });
    });
    await assentar();
    expect(result.current.estadoDaMidia).toBe("ociosa");
  });
});
