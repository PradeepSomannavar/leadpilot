import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reg = { pushManager: { getSubscription: vi.fn(), subscribe: vi.fn() } };
vi.mock("./permission", () => ({ getPermission: () => "granted", areAlertsEnabled: () => true }));
vi.mock("./service_worker", () => ({ ensureNotifyServiceWorker: async () => reg }));

import { syncPushSubscription } from "./push_client";


const bytes = (fill: number) => {
  const b = new Uint8Array(65).fill(fill);
  b[0] = 4;
  return b;
};
const b64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function enrollment(key: Uint8Array | null, endpoint: string) {
  return {
    options: { applicationServerKey: key ? key.buffer : null },
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
  };
}

describe("syncPushSubscription", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Response("{}")
        : new Response(JSON.stringify({ data: { enabled: true, public_key: b64url(bytes(7)) } })),
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const endpointOfPut = () => {
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    return put ? JSON.parse(String(put[1].body)).endpoint : null;
  };

  it("inscriçãthe feita with the MESMA chave of the server é reaproveitada", async () => {
    const current = enrollment(bytes(7), "https://push/atual");
    reg.pushManager.getSubscription.mockResolvedValue(current);

    await syncPushSubscription();

    expect(current.unsubscribe).not.toHaveBeenCalled();
    expect(reg.pushManager.subscribe).not.toHaveBeenCalled();
    expect(endpointOfPut()).toBe("https://push/atual");
  });

  it("inscriçãthe feita with OUTRA chave é desfeita and refeita with the of the server", async () => {

    // a inscrição antiga nunca mais recebe nada, e o navegador não avisa.
    const old = enrollment(bytes(9), "https://push/velha");
    const newValue = enrollment(bytes(7), "https://push/nova");
    reg.pushManager.getSubscription.mockResolvedValue(old);
    reg.pushManager.subscribe.mockResolvedValue(newValue);

    await syncPushSubscription();

    expect(old.unsubscribe).toHaveBeenCalledTimes(1);
    const keyRequested = reg.pushManager.subscribe.mock.calls[0]?.[0]?.applicationServerKey;
    expect(Array.from(keyRequested as Uint8Array)).toEqual(Array.from(bytes(7)));
    expect(endpointOfPut()).toBe("https://push/nova");
  });

  it("navegador that nãthe informa the chave of the inscriçãthe: reaproveita, without refazer the each abertura", async () => {
    const current = enrollment(null, "https://push/atual");
    reg.pushManager.getSubscription.mockResolvedValue(current);

    await syncPushSubscription();

    expect(current.unsubscribe).not.toHaveBeenCalled();
    expect(reg.pushManager.subscribe).not.toHaveBeenCalled();
    expect(endpointOfPut()).toBe("https://push/atual");
  });

  it("without inscriçãthe: inscreve with the chave of the server", async () => {
    const newValue = enrollment(bytes(7), "https://push/nova");
    reg.pushManager.getSubscription.mockResolvedValue(null);
    reg.pushManager.subscribe.mockResolvedValue(newValue);

    await syncPushSubscription();

    expect(reg.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(endpointOfPut()).toBe("https://push/nova");
  });
});
