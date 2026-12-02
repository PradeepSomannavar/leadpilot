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
import { RECONCILIAR_CHAMADA_MS, useVoiceCallSession } from "@/hooks/voice/useVoiceCallSession";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const CALL = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";

interface ConnectionFalse {
  connectionState: RTCPeerConnectionState;
  onconnectionstatechange: (() => void) | null;
  fechada: boolean;
}
let connections: ConnectionFalse[] = [];
let trails: Array<{ stop: ReturnType<typeof vi.fn> }> = [];

let releaseMicrophone: (() => void) | null = null;
let microphonePostponed = false;

function installDublesDoBrowser() {
  connections = [];
  trails = [];
  releaseMicrophone = null;
  microphonePostponed = false;

  Object.defineProperty(globalThis.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => {
        const trail = { stop: vi.fn(), enabled: true };
        trails.push(trail);
        if (microphonePostponed) await new Promise<void>((r) => (releaseMicrophone = r));
        return { getTracks: () => [trail], getAudioTracks: () => [trail] };
      }),
    },
  });

  class RTCPeerConnectionFalse {
    connectionState: RTCPeerConnectionState = "new";
    iceGatheringState: RTCIceGatheringState = "complete";
    localDescription = { sdp: "v=0 oferta" };
    onconnectionstatechange: (() => void) | null = null;
    fechada = false;
    constructor() {
      connections.push(this as unknown as ConnectionFalse);
    }
    createDataChannel(label: string) {
      return { label, readyState: "connecting", binaryType: "blob", onopen: null, onmessage: null, send: vi.fn(), close: vi.fn() };
    }
    async createOffer() {
      return { type: "offer", sdp: "v=0 oferta" };
    }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    addEventListener() {}
    removeEventListener() {}
    close() {
      this.fechada = true;
    }
  }
  class AudioWorkletNodeFalse {
    port = { onmessage: null, postMessage: vi.fn() };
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

function rowLocal(over: Record<string, unknown> = {}) {
  return {
    id: CALL,
    contact_id: CONTACT,
    direction: "outbound",
    peer_phone: "553198966398",
    status: "ringing",
    end_reason: null,
    started_at: new Date().toISOString(),
    answered_at: null,
    owner_user_id: EU,
    created_by: EU,
    ...over,
  };
}

const connected = () => rowLocal({ status: "connected", answered_at: new Date().toISOString() });

async function assentar(voltas = 12) {
  for (let i = 0; i < voltas; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function postsOfMedia() {
  return spy.post.mock.calls.filter((c) => String(c[0]).endsWith("/webrtc"));
}

async function build() {
  const ref = { current: null };
  const user = { id: EU, email: "q@e.com", full_name: "Q", avatar_url: null, is_platform_admin: false, idioma: "en", organizations: [] } as AuthUser;
  const activeOrg: ActiveOrg = { orgId: ORG, name: "Org", role: "agent" };
  const view = renderHook(() => useVoiceCallSession(ref), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthProvider user={user} activeOrg={activeOrg}>
        {children}
      </AuthProvider>
    ),
  });
  await assentar();
  return view;
}

async function deliver(row: Record<string, unknown>) {
  await act(async () => {
    spy.onChange?.({ new: row });
  });
  await assentar();
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.useFakeTimers();
  installDublesDoBrowser();
  spy.get.mockResolvedValue({ data: [] });
  spy.del.mockResolvedValue(undefined);
  spy.post.mockImplementation(async (url: string) =>
    String(url).endsWith("/webrtc") ? { data: { sdpAnswer: "v=0 resposta" } } : { data: rowLocal() },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("only the gesture tab opens the audio", () => {
  it("ANOTHER tab from the same user receives 'connected' and DOES NOT change the bridge - warns", async () => {

    const { result } = await build();
    await deliver(connected());
    expect(postsOfMedia(), "abriu áudio numa aba que não discou — derruba a ponte da aba certa").toHaveLength(0);
    expect(connections).toHaveLength(0);
    expect(result.current.midiaEmOutraAba).toBe(true);
  });

  it("'Call' opens the audio NO GESTO, still playing, just once — and 'connected' doesn't open again", async () => {
    const { result } = await build();
    await act(async () => {
      await result.current.startCall(CONTACT);
    });
    await assentar();
    expect(postsOfMedia(), "o áudio não abriu no clique").toHaveLength(1);

    expect((postsOfMedia()[0]![1] as { aba?: string }).aba).toMatch(/^[0-9a-f-]{36}$/);

    await deliver(rowLocal({ status: "ringing" }));
    await deliver(connected());
    await deliver(connected());
    expect(postsOfMedia(), "dois 'connected' abriram duas pernas").toHaveLength(1);
    expect(result.current.midiaEmOutraAba).toBe(false);
  });

  it("recharge in the middle of the call: the flap reopens once, even with two 'connected' and the microphone pending", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    microphonePostponed = true;
    await build();
    await deliver(connected());
    await deliver(connected());
    await act(async () => releaseMicrophone?.());
    await assentar();
    expect(postsOfMedia()).toHaveLength(1);
  });

  it("SDP exchange that fails does not enter a retry loop", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    spy.post.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/webrtc")) throw new Error("wacalls_502");
      return { data: rowLocal() };
    });
    await build();
    await deliver(connected());
    await deliver(connected());
    await deliver(connected());
    expect(postsOfMedia()).toHaveLength(1);
  });

  it("'Listen here' brings the audio to this tab: a new exchange, and the warning disappears", async () => {
    const { result } = await build();
    await deliver(connected());
    expect(result.current.midiaEmOutraAba).toBe(true);
    await act(async () => result.current.ouvirAqui());
    await assentar();
    expect(postsOfMedia()).toHaveLength(1);
    expect(window.sessionStorage.getItem("voz:midia")).toBe(CALL);
    expect(result.current.midiaEmOutraAba).toBe(false);
  });

  it("Successful attempt does not hang the microphone or send an offer: the call ends with the microphone pending", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    microphonePostponed = true;
    await build();
    await deliver(connected());
    await deliver(rowLocal({ status: "ended" }));
    await act(async () => releaseMicrophone?.());
    await assentar();
    expect(postsOfMedia(), "a tentativa morta ainda trocou SDP — derrubaria a ponte de outra").toHaveLength(0);
    expect(trails.every((t) => t.stop.mock.calls.length > 0), "microfone ficou aceso").toBe(true);
    expect(connections.every((c) => c.fechada)).toBe(true);
  });

  it("the successful attempt leaves no remains: the NEXT call from this tab still opens the audio", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    microphonePostponed = true;
    await build();
    await deliver(connected());
    await deliver(rowLocal({ status: "ended" }));
    await act(async () => releaseMicrophone?.());
    await assentar();

    microphonePostponed = false;
    const SECOND = "77777777-7777-4777-8777-777777777777";
    window.sessionStorage.setItem("voz:midia", SECOND);
    await deliver(rowLocal({ id: SECOND, status: "connected", answered_at: new Date().toISOString() }));
    expect(postsOfMedia().map((c) => String(c[0]))).toEqual([`/api/v1/voice/calls/${SECOND}/webrtc`]);
  });

  it("microphone denied on click: the panel says it failed and 'Try again' opens a new attempt", async () => {
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }),
    );
    const { result } = await build();
    await act(async () => {
      await result.current.startCall(CONTACT);
    });
    await assentar();
    expect(result.current.estadoDaMidia).toBe("falhou");
    await deliver(connected());
    expect(result.current.estadoDaMidia, "o 'connected' apagou o aviso de falha").toBe("falhou");
    expect(postsOfMedia()).toHaveLength(0);

    await act(async () => result.current.ouvirAqui());
    await assentar();
    expect(postsOfMedia()).toHaveLength(1);
    expect(result.current.estadoDaMidia).toBe("negociando");
  });

  it("reload prefers the connection marked in this tab, even with a newer one in the organization", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    const OTHER = "88888888-8888-4888-8888-888888888888";
    spy.get.mockImplementation(async (url: string) =>
      String(url).includes(`id=${CALL}`)
        ? { data: [connected()] }
        : { data: [rowLocal({ id: OTHER, status: "ringing", direction: "inbound", owner_user_id: null, created_by: null })] },
    );
    const { result } = await build();
    expect(result.current.call?.id, "adotou a ligação mais nova da organização").toBe(CALL);
    expect(postsOfMedia().map((c) => String(c[0]))).toEqual([`/api/v1/voice/calls/${CALL}/webrtc`]);
  });

  it("the tab mark is erased when the call it marked ends", async () => {
    const { result } = await build();
    await act(async () => {
      await result.current.startCall(CONTACT);
    });
    await assentar();
    expect(window.sessionStorage.getItem("voz:midia")).toBe(CALL);
    await deliver(rowLocal({ status: "ended" }));
    expect(window.sessionStorage.getItem("voz:midia")).toBeNull();
  });
});

describe("the panel notices the end even without the real time warning", () => {
  it("the 'ended' that has not arrived: within an interval, the server says it is finished and the panel disappears", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    const { result } = await build();
    await deliver(connected());
    expect(result.current.call?.status).toBe("connected");



    spy.get.mockClear();
    spy.get.mockResolvedValue({ data: [rowLocal({ status: "ended" })] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECONCILIAR_CHAMADA_MS);
    });
    await assentar();
    expect(result.current.call, "painel fantasma: o banco disse ended e a tela não soube").toBeNull();

    const ofCheck = spy.get.mock.calls.map((c) => String(c[0]));
    expect(ofCheck.length).toBeGreaterThan(0);
    expect(ofCheck.every((u) => u.includes(`id=${CALL}`)), ofCheck.join(" | ")).toBe(true);
    expect(trails.every((t) => t.stop.mock.calls.length > 0)).toBe(true);
  });

  it("the channel is back ('resubscribed'): check it instantly, without waiting for the break", async () => {
    const { result } = await build();
    await deliver(connected());
    spy.get.mockClear();
    spy.get.mockResolvedValue({ data: [rowLocal({ status: "ended" })] });
    await act(async () => {
      spy.onChange?.({ tipo: "reassinado" });
    });
    await assentar();
    expect(spy.get).toHaveBeenCalledTimes(1);
    expect(result.current.call).toBeNull();
  });

  it("the audio connection dropped: check it immediately — this is the first news of the end", async () => {
    window.sessionStorage.setItem("voz:midia", CALL);
    const { result } = await build();
    await deliver(connected());
    spy.get.mockClear();
    spy.get.mockResolvedValue({ data: [rowLocal({ status: "ended" })] });
    await act(async () => {
      const pc = connections.at(-1)!;
      pc.connectionState = "closed";
      pc.onconnectionstatechange?.();
    });
    await assentar();
    expect(spy.get).toHaveBeenCalledTimes(1);
    expect(result.current.call).toBeNull();
  });

  it("old reading does not resurrect the closed connection", async () => {
    const { result } = await build();
    await deliver(connected());
    await deliver(rowLocal({ status: "ended" }));
    expect(result.current.call).toBeNull();
    await deliver(connected());
    expect(result.current.call, "um evento atrasado trouxe o painel de volta").toBeNull();
  });

  it("control: reading from the server with PREVIOUS status does not downgrade the connection", async () => {
    const { result } = await build();
    await deliver(connected());
    spy.get.mockResolvedValue({ data: [rowLocal({ status: "ringing" })] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECONCILIAR_CHAMADA_MS);
    });
    await assentar();
    expect(result.current.call?.status).toBe("connected");
  });

  it("no connection, no query beyond boot", async () => {
    await build();
    const before = spy.get.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECONCILIAR_CHAMADA_MS * 6);
    });
    expect(spy.get.mock.calls.length).toBe(before);
  });
});

describe("close exits once", () => {
  it("two consecutive clicks on close send ONE request", async () => {
    let responder!: () => void;
    spy.del.mockImplementation(() => new Promise<void>((r) => (responder = r)));
    const { result } = await build();
    await deliver(connected());
    let a!: Promise<void>;
    let b!: Promise<void>;
    act(() => {
      a = result.current.hangUp();
      b = result.current.hangUp();
    });
    expect(result.current.encerrando).toBe(true);
    await act(async () => {
      responder();
      await Promise.all([a, b]);
    });
    expect(spy.del).toHaveBeenCalledTimes(1);
    expect(result.current.call).toBeNull();
  });
});
