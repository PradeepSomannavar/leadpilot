import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MOTIVOS_DO_APARELHO,
  MOTIVOS_QUE_DESLIGAM,
  encerrarPushDesteAparelho,
  pushNaoEntrega,
  syncPushSubscription,
  type MotivoDoIgnorado,
} from "./push_client";
import { NOTIFY_UI_CATEGORIES } from "./prefs";


const ALL_THE_REASONS: MotivoDoIgnorado[] = [
  "fora_do_navegador",
  "preferencia_do_usuario",
  ...MOTIVOS_DO_APARELHO,
];

const order: string[] = [];
const fetchFake = vi.fn(async (..._args: unknown[]) => {
  order.push("delete");
  return new Response(null, { status: 200 });
});
const unsubscribe = vi.fn(async () => {
  order.push("unsubscribe");
  return true;
});
const register = vi.fn();

function withServiceWorker(sub: { endpoint: string; unsubscribe: typeof unsubscribe } | null) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register,
      getRegistration: vi.fn(async () => ({ pushManager: { getSubscription: async () => sub } })),
    },
  });
}

beforeEach(() => {
  order.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchFake);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("encerrarPushDesteAparelho", () => {
  it("manda the DELETE with the endpoint before of cancelar the inscriçãthe in the navegador", async () => {
    withServiceWorker({ endpoint: "https://push/1", unsubscribe });
    await encerrarPushDesteAparelho();
    expect(order).toEqual(["delete", "unsubscribe"]);
    const [url, init] = fetchFake.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/notifications/push");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBe(JSON.stringify({ endpoint: "https://push/1" }));
  });

  it("DELETE falhando nãthe prevents the cancelamento, and the promessa resolve", async () => {
    fetchFake.mockRejectedValueOnce(new Error("rede fora"));
    withServiceWorker({ endpoint: "https://push/1", unsubscribe });
    await expect(encerrarPushDesteAparelho()).resolves.toBeUndefined();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("cancelamento falhando também nãthe lançthe", async () => {
    unsubscribe.mockRejectedValueOnce(new Error("x"));
    withServiceWorker({ endpoint: "https://push/1", unsubscribe });
    await expect(encerrarPushDesteAparelho()).resolves.toBeUndefined();
  });

  it("without inscriçãthe: none pedido to the server", async () => {
    withServiceWorker(null);
    await encerrarPushDesteAparelho();
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it("without service worker in the navegador: none pedido and none lançamento", async () => {
    await expect(encerrarPushDesteAparelho()).resolves.toBeUndefined();
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it("nãthe registra service worker for sair", async () => {
    withServiceWorker({ endpoint: "https://push/1", unsubscribe });
    await encerrarPushDesteAparelho();
    expect(register).not.toHaveBeenCalled();
  });
});

describe("syncPushSubscription", () => {
  const subscribe = vi.fn(async () => ({
    toJSON: () => ({ endpoint: "https://push/1", keys: { p256dh: "p", auth: "a" } }),
  }));

  beforeEach(() => {
    vi.stubGlobal("Notification", { permission: "granted" });
    fetchFake.mockImplementation(async () =>
      new Response(JSON.stringify({ data: { enabled: true, public_key: "AAAA" } }), { status: 200 }),
    );
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register: vi.fn(async () => ({ pushManager: { getSubscription: async () => null, subscribe } })) },
    });
  });

  afterEach(() => {
    window.localStorage.clear();
    fetchFake.mockReset();
  });

  // `alerts.enabled` é espelho: a permissão concedida para outra linha da tela o

  it("all the pushes desligados: nãthe inscreve nem manda PUT, same with the espelho in 1", async () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify(Object.fromEntries(NOTIFY_UI_CATEGORIES.map((c) => [c, { in_app: true, push: false }]))));
    window.localStorage.setItem("alerts.enabled", "1");
    await syncPushSubscription();
    expect(subscribe).not.toHaveBeenCalled();
    expect(fetchFake.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toBe(false);
  });

  it("push of message enabled: inscreve and manda PUT (controle positivo)", async () => {
    await syncPushSubscription();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(fetchFake.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toBe(true);
  });

  it("só the of message disabled: the aparelho continues inscrito and the PUT leva the tipo calado", async () => {
    window.localStorage.setItem("notify.prefs.v1", JSON.stringify({ message: { in_app: true, push: false } }));
    await syncPushSubscription();
    expect(subscribe).toHaveBeenCalledTimes(1);
    const put = fetchFake.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
    expect(JSON.parse(String((put![1] as RequestInit).body)).tipos_calados).toEqual(["message"]);
  });

  it("PUT recusado (422): the funçãthe REPORTA the rejection with the frase of the server", async () => {
    fetchFake.mockImplementation(async (...args: unknown[]) => {
      const init = args[1] as RequestInit | undefined;
      return init?.method === "PUT"
        ? new Response(JSON.stringify({ error: { code: "validation_failed", message: "Invalid fields." } }), {
            status: 422,
          })
        : new Response(JSON.stringify({ data: { enabled: true, public_key: "AAAA" } }), { status: 200 });
    });

    const result = await syncPushSubscription();

    expect(result.situacao).toBe("recusado");
    expect(result.motivo).toBe("Invalid fields.");
  });


  it("PUT without rede (fetch lançthe): reporta sem_rede, nãthe recusado", async () => {
    fetchFake.mockImplementation(async (...args: unknown[]) => {
      const init = args[1] as RequestInit | undefined;
      if (init?.method === "PUT") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ data: { enabled: true, public_key: "AAAA" } }), { status: 200 });
    });

    const result = await syncPushSubscription();

    expect(result.situacao).toBe("sem_rede");
    expect(result.motivo).toBe("");
  });


  it("PUT aceito (200): reporta ativo, without rejection (controle)", async () => {
    const result = await syncPushSubscription();

    expect(result.situacao).toBe("ativo");
    expect(result.motivo).toBe("");
  });

  describe("the `ignored` diz QUAL caminho nãthe inscreveu", () => {
    it("without the par VAPID in the instalaçãthe: reason `sem_vapid`", async () => {
      fetchFake.mockImplementation(async () =>
        new Response(JSON.stringify({ data: { enabled: false, public_key: "" } }), { status: 200 }),
      );

      const result = await syncPushSubscription();

      expect(result).toEqual({ situacao: "ignorado", motivo: "sem_vapid" });

      expect(pushNaoEntrega(result)).toBe(false);
    });

    it("without the service worker registrado: reason `sem_service_worker`", async () => {
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,

        value: { register: vi.fn(async () => ({})) },
      });

      const result = await syncPushSubscription();

      expect(result).toEqual({ situacao: "ignorado", motivo: "sem_service_worker" });
      expect(pushNaoEntrega(result)).toBe(false);
    });

    it("inscriçãthe without endpoint and without the chaves: reason `inscricao_incompleta`", async () => {
      subscribe.mockResolvedValueOnce({
        toJSON: () => ({ endpoint: "", keys: {} }),
      } as unknown as Awaited<ReturnType<typeof subscribe>>);

      const result = await syncPushSubscription();

      expect(result).toEqual({ situacao: "ignorado", motivo: "inscricao_incompleta" });
      expect(pushNaoEntrega(result)).toBe(true);
    });

    it("the navegador rejection create the inscriçãthe: reason `navegador_recusou`, without rejeitar", async () => {
      subscribe.mockRejectedValueOnce(new Error("NotAllowedError"));

      const result = await syncPushSubscription();

      expect(result).toEqual({ situacao: "ignorado", motivo: "navegador_recusou" });
      expect(pushNaoEntrega(result)).toBe(true);
    });

    it("preferência of the pessoa (all the pushes desligados): reason `preferencia_do_usuario`", async () => {
      window.localStorage.setItem("notify.prefs.v1", JSON.stringify(Object.fromEntries(NOTIFY_UI_CATEGORIES.map((c) => [c, { in_app: true, push: false }]))));

      const result = await syncPushSubscription();

      expect(result).toEqual({ situacao: "ignorado", motivo: "preferencia_do_usuario" });


      expect(pushNaoEntrega(result)).toBe(false);
    });

    it("fora of the navegador (SSR): reason `fora_do_navegador`", async () => {
      const actualWindow = globalThis.window;
      // @ts-expect-error — apagar de propósito para `typeof window === "undefined"` ser verdade.
      delete globalThis.window;
      try {
        const result = await syncPushSubscription();

        expect(result).toEqual({ situacao: "ignorado", motivo: "fora_do_navegador" });
        expect(pushNaoEntrega(result)).toBe(false);
      } finally {
        globalThis.window = actualWindow;
      }
    });

    it("GET of the configuraçãthe nãthe responde: `sem_rede`, NEVER `sem_vapid`", async () => {
      fetchFake.mockRejectedValueOnce(new TypeError("Failed to fetch"));

      const result = await syncPushSubscription();

      expect(result).toEqual({ situacao: "sem_rede", motivo: "" });
      expect(pushNaoEntrega(result)).toBe(true);
    });
  });

  describe("pushNaoEntrega — the tabela causa × interruptor", () => {
    it("`ativo` nãthe desliga; `recusado`/`sem_rede` desligam (what the #3116 já mede)", () => {
      expect(pushNaoEntrega({ situacao: "ativo", motivo: "" })).toBe(false);
      expect(pushNaoEntrega({ situacao: "recusado", motivo: "Invalid fields." })).toBe(true);
      expect(pushNaoEntrega({ situacao: "sem_rede", motivo: "" })).toBe(true);
    });

    it("CONTROLE: preferência of the pessoa and `fora of the navegador` NÃthe desligam", () => {
      expect(pushNaoEntrega({ situacao: "ignorado", motivo: "preferencia_do_usuario" })).toBe(false);
      expect(pushNaoEntrega({ situacao: "ignorado", motivo: "fora_do_navegador" })).toBe(false);
    });



    it("só the navegador that rejection or returns inscriçãthe incompleta desliga; without VAPID and without service worker NÃthe", () => {
      const expected: Record<MotivoDoIgnorado, boolean> = {
        fora_do_navegador: false,
        preferencia_do_usuario: false,
        sem_vapid: false,
        sem_service_worker: false,
        inscricao_incompleta: true,
        navegador_recusou: true,
      };
      expect(MOTIVOS_DO_APARELHO.length, "a lista de motivos encolheu para nada").toBe(4);
      expect([...MOTIVOS_QUE_DESLIGAM].sort()).toEqual(["inscricao_incompleta", "navegador_recusou"]);
      for (const reason of ALL_THE_REASONS) {
        expect(pushNaoEntrega({ situacao: "ignorado", motivo: reason }), reason).toBe(expected[reason]);
      }
    });

    it("without notícia none (undefined), nãthe mexe in the interruptor", () => {
      expect(pushNaoEntrega(undefined)).toBe(false);
      expect(pushNaoEntrega(null)).toBe(false);
    });
  });
});
