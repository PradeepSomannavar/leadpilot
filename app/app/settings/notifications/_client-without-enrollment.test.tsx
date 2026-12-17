import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NotificationPrefsClient as NotificationPrefsClientType } from "./_client";

// O assunto aqui é a inscrição, não a tradução: `t()` devolve a chave, que é o
// texto em português — é o que a tela mostra para quem usa o produto em pt-BR.
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/notifications/useNotificationPermission", () => ({
  useNotificationPermission: () => ({
    permission: "granted",
    enabled: true,
    request: async () => "granted",
    setEnabled: () => {},
  }),
}));

const CHAVE = "notify.prefs.v1";

const fetchFalso = vi.fn(async (..._args: unknown[]) => new Response(null, { status: 200 }));

let NotificationPrefsClient: typeof NotificationPrefsClientType;

/** O service worker que o navegador devolve — `{}` é o navegador que não registrou. */
function comServiceWorker(registro: unknown): void {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn(async () => registro) },
  });
}

function inscricaoValida() {
  return {
    pushManager: {
      getSubscription: async () => null,
      subscribe: async () => ({
        toJSON: () => ({ endpoint: "https://push/1", keys: { p256dh: "p", auth: "a" } }),
      }),
    },
  };
}

beforeEach(async () => {
  window.localStorage.clear();
  vi.resetModules();
  vi.stubGlobal("Notification", { permission: "granted" });
  // Padrão: a instalação SEM o par VAPID — o estado de todo primeiro deploy e o
  // que a issue nomeia. Quem precisa de outro responde o seu.
  fetchFalso.mockImplementation(
    async () => new Response(JSON.stringify({ data: { enabled: false } }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchFalso);
  ({ NotificationPrefsClient } = await import("./_client"));
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
  fetchFalso.mockReset();
});

function montar(): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    createRoot(container).render(<NotificationPrefsClient />);
  });
  return container;
}

async function ligarOPush(container: HTMLElement): Promise<void> {
  const botao = container.querySelector('[aria-label="New message via push"]') as HTMLElement;
  await act(async () => {
    botao.click();
  });
}

function interruptorDoPush(container: HTMLElement): Element | null {
  return container.querySelector('[aria-label="New message via push"]');
}

describe("without a subscription, the screen explains the cause without removing the warning while the tab is open (issues #3164 and #3157)", () => {
  it("browser does not register the service worker: shows the service-worker sentence and keeps the switch enabled", async () => {
    // `register` resolve SEM `pushManager`: é o navegador que não registra o
    // service worker — o primeiro caminho que a issue nomeia.
    comServiceWorker({});
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();

    await ligarOPush(container);

    const aviso = container.querySelector('[data-testid="push-recusado"]');
    expect(aviso, "o interruptor ficou ligado e a tela não disse nada").not.toBeNull();
    expect(aviso?.getAttribute("data-motivo")).toBe("sem_service_worker");
    expect(aviso?.getAttribute("role")).toBe("status");
    expect(container.textContent).toContain(
      "This browser didn't register the alerts service worker: with the site closed, this device doesn't receive alerts.",
    );
    expect(interruptorDoPush(container)?.getAttribute("aria-checked")).toBe("true");
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
    // Nada foi inscrito: nenhum PUT saiu.
    expect(
      fetchFalso.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT"),
    ).toBe(false);
  });

  it("installation without the VAPID pair: the switch stays enabled and the client does not repeat the page's card", async () => {
    comServiceWorker(inscricaoValida());
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();

    await ligarOPush(container);

    expect(interruptorDoPush(container)?.getAttribute("aria-checked")).toBe("true");
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
    // Quem explica a falta das chaves é o cartão de `page.tsx`, não uma
    // segunda frase aqui.
    expect(container.querySelector('[data-testid="push-recusado"]')).toBeNull();
    expect(container.textContent).not.toContain("The server rejected this device's subscription");
  });

  it("CONTROL (#3157): PUT rejected by the server keeps its sentence and disables the switch", async () => {
    comServiceWorker(inscricaoValida());
    fetchFalso.mockImplementation(async (...args: unknown[]) => {
      const init = args[1] as RequestInit | undefined;
      if (init?.method === "PUT")
        return new Response(JSON.stringify({ error: { message: "Invalid fields." } }), {
          status: 422,
        });
      return new Response(JSON.stringify({ data: { enabled: true, public_key: "AAAA" } }), {
        status: 200,
      });
    });
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();

    await ligarOPush(container);

    const aviso = container.querySelector('[data-testid="push-recusado"]');
    expect(aviso?.getAttribute("data-motivo")).toBe("recusado");
    expect(container.textContent).toContain(
      "The server rejected this device's subscription, so alerts won't arrive: the Push switch went back to off.",
    );
    // A frase que a rota mandou também aparece — é o que a #3157 consertou.
    expect(container.textContent).toContain("Invalid fields.");
    expect(container.innerHTML).toContain('data-testid="alerts-enable"');
  });

  it("CONTROL (#3157): with the subscription accepted, the switch stays enabled and nothing is said", async () => {
    comServiceWorker(inscricaoValida());
    fetchFalso.mockImplementation(async (...args: unknown[]) => {
      const init = args[1] as RequestInit | undefined;
      if (init?.method === "PUT") return new Response(null, { status: 200 });
      return new Response(JSON.stringify({ data: { enabled: true, public_key: "AAAA" } }), {
        status: 200,
      });
    });
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();

    await ligarOPush(container);

    expect(container.querySelector('[data-testid="push-recusado"]')).toBeNull();
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
  });
});
