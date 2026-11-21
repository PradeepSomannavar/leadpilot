import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NotificationPrefsClient as NotificationPrefsClientType } from "./_client";
import type * as Prefs from "@/lib/notifications/prefs";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
// O assunto aqui é o store das preferências, não a permissão do navegador.
vi.mock("@/hooks/notifications/useNotificationPermission", () => ({
  useNotificationPermission: () => ({
    permission: "granted",
    enabled: true,
    request: async () => "granted",
    setEnabled: () => {},
  }),
}));

const pushClient = vi.hoisted(() => ({
  encerrarPushDesteAparelho: vi.fn(async () => {}),
  syncPushSubscription: vi.fn(async () => ({ situacao: "ativo", motivo: "" })),
}));
vi.mock("@/lib/notifications/push_client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/push_client")>()),
  ...pushClient,
}));

const CHAVE = "notify.prefs.v1";

let NotificationPrefsClient: typeof NotificationPrefsClientType;
let prefs: typeof Prefs;

beforeEach(async () => {
  window.localStorage.clear();
  vi.resetModules();
  ({ NotificationPrefsClient } = await import("./_client"));
  prefs = await import("@/lib/notifications/prefs");
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  pushClient.encerrarPushDesteAparelho.mockClear();
  pushClient.syncPushSubscription.mockClear();
});

/** O que o servidor Node (sem `window`) produz — `renderToStaticMarkup` nunca roda efeito. */
function renderizarComoServidor(): string {
  const janelaReal = globalThis.window;
  // @ts-expect-error — apagar de propósito para `typeof window === "undefined"` ser verdade.
  delete globalThis.window;
  try {
    return renderToStaticMarkup(<NotificationPrefsClient />);
  } finally {
    globalThis.window = janelaReal;
  }
}

/** O que a PRIMEIRA renderização do cliente produz — mesma chamada, `window` de verdade. */
function renderizarComoPrimeiraPassadaDoCliente(): string {
  return renderToStaticMarkup(<NotificationPrefsClient />);
}

function montar(): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    createRoot(container).render(<NotificationPrefsClient />);
  });
  return container;
}

describe("as preferências de notificação não divergem entre o SSR e a primeira renderização do cliente", () => {
  it("com o push de mensagem desligado, a primeira passada do cliente bate com o servidor", () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));

    const doServidor = renderizarComoServidor();
    const doCliente = renderizarComoPrimeiraPassadaDoCliente();

    expect(doServidor).toContain('data-testid="alerts-toggle"');
    expect(
      doCliente,
      "A primeira renderização do cliente leu o localStorage direto no " +
        "inicializador do useState, produzindo 'alerts-enable' — diferente do " +
        "que o servidor mandou ('alerts-toggle'). É o hydration mismatch.",
    ).toContain('data-testid="alerts-toggle"');
    expect(doCliente).toBe(doServidor);
  });

  it("com o interruptor legado `alerts.enabled=0`, a primeira passada do cliente também bate", () => {
    window.localStorage.setItem("alerts.enabled", "0");

    const doServidor = renderizarComoServidor();
    const doCliente = renderizarComoPrimeiraPassadaDoCliente();

    expect(doServidor).toContain('data-testid="alerts-toggle"');
    expect(doCliente).toBe(doServidor);
  });

  it("GUARDA DE VACUIDADE: depois do commit, a preferência real aparece", () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));

    expect(montar().innerHTML).toContain('data-testid="alerts-enable"');
  });

  it("gravarCanal avisa os ouvintes: o interruptor reflete a troca sem recarregar", () => {
    const container = montar();
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');

    act(() => {
      prefs.gravarCanal("message", "push", false);
    });

    expect(container.innerHTML).toContain('data-testid="alerts-enable"');
  });
});

describe("o interruptor de Push de mensagem liga e desliga a inscrição do aparelho", () => {
  async function clicar(container: HTMLElement, rotulo: string) {
    const botao = container.querySelector(`[aria-label="${rotulo}"]`) as HTMLElement;
    await act(async () => {
      botao.click();
    });
  }

  it("desligar só o de mensagem NÃO encerra o aparelho: regrava a inscrição com o tipo calado", async () => {
    const container = montar();
    await clicar(container, "Nova mensagem via push");
    expect(pushClient.encerrarPushDesteAparelho).not.toHaveBeenCalled();
    expect(pushClient.syncPushSubscription).toHaveBeenCalledTimes(1);
    expect(prefs.tiposCalados(prefs.lerPrefs())).toEqual(["message"]);
  });

  it("desligar o ÚLTIMO push ligado encerra o push deste aparelho", async () => {
    window.localStorage.setItem(
      CHAVE,
      JSON.stringify(
        Object.fromEntries(prefs.NOTIFY_UI_CATEGORIES.map((c) => [c, { in_app: true, push: c === "lead_assigned" }])),
      ),
    );
    const container = montar();
    await clicar(container, "Lead atribuído a você via push");
    expect(pushClient.encerrarPushDesteAparelho).toHaveBeenCalledTimes(1);
    expect(pushClient.syncPushSubscription).not.toHaveBeenCalled();
  });

  it("religar com a permissão concedida reinscreve o aparelho", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();
    await clicar(container, "Nova mensagem via push");
    expect(pushClient.syncPushSubscription).toHaveBeenCalledTimes(1);
    expect(pushClient.encerrarPushDesteAparelho).not.toHaveBeenCalled();
  });

  it("inscrição recusada pelo servidor: a mensagem aparece e o interruptor NÃO fica ligado", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    pushClient.syncPushSubscription.mockResolvedValueOnce({
      situacao: "recusado",
      motivo: "Invalid fields.",
    });
    const container = montar();

    await clicar(container, "Nova mensagem via push");

    expect(container.querySelector('[data-testid="push-recusado"]')).not.toBeNull();
    expect(container.textContent).toContain(
      "The server rejected this device's subscription, so alerts won't arrive: the Push switch went back to off.",
    );
    // A frase do servidor também chega — é o que a rota já devolve.
    expect(container.textContent).toContain("Invalid fields.");
    // E o interruptor voltou a desligar: `alerts-enable`, nunca `alerts-toggle`.
    expect(container.innerHTML).toContain('data-testid="alerts-enable"');
    expect(container.innerHTML).not.toContain('data-testid="alerts-toggle"');
  });

  // Sem rede, a causa dita é a rede — nunca "o servidor recusou".
  it("sem rede: diz que não falou com o servidor, não que ele recusou, e o interruptor desliga", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    pushClient.syncPushSubscription.mockResolvedValueOnce({ situacao: "sem_rede", motivo: "" });
    const container = montar();

    await clicar(container, "Nova mensagem via push");

    expect(container.querySelector('[data-testid="push-recusado"]')).not.toBeNull();
    expect(container.textContent).toContain("Couldn't reach the server");
    expect(container.textContent).not.toContain("O servidor recusou");
    expect(container.innerHTML).toContain('data-testid="alerts-enable"');
    expect(container.innerHTML).not.toContain('data-testid="alerts-toggle"');
  });

  it("navegador sem service worker (`ignorado`): frase própria e o interruptor continua ligado (#3157)", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    pushClient.syncPushSubscription.mockResolvedValueOnce({
      situacao: "ignorado",
      motivo: "sem_service_worker",
    });
    const container = montar();

    await clicar(container, "Nova mensagem via push");

    const aviso = container.querySelector('[data-testid="push-recusado"]');
    expect(aviso, "o interruptor ficou ligado em silêncio — o defeito da #3164").not.toBeNull();
    expect(aviso?.getAttribute("data-motivo")).toBe("sem_service_worker");
    expect(container.textContent).toContain(
      "This browser didn't register the alerts service worker: with the site closed, this device doesn't receive alerts.",
    );
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
    expect(container.innerHTML).not.toContain('data-testid="alerts-enable"');
  });

  // Sem VAPID quem fala é o cartão de `page.tsx`; o interruptor fica ligado
  // porque o aviso com a aba aberta funciona sem as chaves (#3157).
  it("instalação sem o par VAPID (`ignorado`): o interruptor continua ligado e nada é repetido aqui", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    pushClient.syncPushSubscription.mockResolvedValueOnce({ situacao: "ignorado", motivo: "sem_vapid" });
    const container = montar();

    await clicar(container, "Nova mensagem via push");

    expect(container.querySelector('[data-testid="push-recusado"]')).toBeNull();
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
    expect(container.innerHTML).not.toContain('data-testid="alerts-enable"');
  });

  it("as causas com frase: uma frase DIFERENTE para cada, e só as do navegador desligam o interruptor", async () => {
    // `sem_vapid` não está aqui: a frase dele é o cartão da página (caso acima).
    const desliga = { sem_service_worker: false, inscricao_incompleta: true, navegador_recusou: true } as const;
    const motivos = Object.keys(desliga) as (keyof typeof desliga)[];
    const frases = new Map<string, string>();

    for (const motivo of motivos) {
      // Pela store, e não só pelo storage: `sem_service_worker` deixa o
      // interruptor LIGADO, e o cache da store sobreviveria à volta seguinte.
      prefs.gravarCanal("message", "push", false);
      pushClient.syncPushSubscription.mockResolvedValueOnce({ situacao: "ignorado", motivo });
      const container = montar();

      await clicar(container, "Nova mensagem via push");

      const aviso = container.querySelector('[data-testid="push-recusado"]');
      expect(aviso?.getAttribute("data-motivo"), motivo).toBe(motivo);
      expect(container.innerHTML, motivo).toContain(
        desliga[motivo] ? 'data-testid="alerts-enable"' : 'data-testid="alerts-toggle"',
      );
      frases.set(motivo, aviso?.textContent ?? "");
    }

    expect(frases.size).toBe(motivos.length);
    expect(new Set(frases.values()).size, "duas causas mostram a MESMA frase").toBe(motivos.length);
    for (const [motivo, frase] of frases) expect(frase.length, motivo).toBeGreaterThan(40);
  });

  it("`ignorado` que é só preferência da pessoa: NÃO desliga o interruptor nem avisa (controle)", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    pushClient.syncPushSubscription.mockResolvedValueOnce({
      situacao: "ignorado",
      motivo: "preferencia_do_usuario",
    });
    const container = montar();

    await clicar(container, "Nova mensagem via push");

    expect(container.querySelector('[data-testid="push-recusado"]')).toBeNull();
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
    expect(container.innerHTML).not.toContain('data-testid="alerts-enable"');
  });

  // CONTROLE: aceita (ativo), o interruptor segue ligado e nada é dito.
  it("inscrição aceita: o interruptor fica ligado e nenhuma recusa aparece (controle)", async () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();

    await clicar(container, "Nova mensagem via push");

    expect(container.querySelector('[data-testid="push-recusado"]')).toBeNull();
    expect(container.innerHTML).toContain('data-testid="alerts-toggle"');
  });

  it("o in-app não mexe na inscrição; o push de outro tipo regrava os tipos calados", async () => {
    const container = montar();
    await clicar(container, "Nova mensagem via in_app");
    expect(pushClient.syncPushSubscription).not.toHaveBeenCalled();
    await clicar(container, "Lead ganho via push");
    expect(pushClient.encerrarPushDesteAparelho).not.toHaveBeenCalled();
    expect(pushClient.syncPushSubscription).toHaveBeenCalledTimes(1);
  });

  // Até 09/11/2026 o push de mensagem era o interruptor do aparelho, e quem só
  // queria "Lead atribuído a você" não conseguia: desligar mensagem travava os outros.
  it("com o push de mensagem desligado, os outros pushes seguem ligados e mexíveis, com o porquê", () => {
    window.localStorage.setItem(CHAVE, JSON.stringify({ message: { in_app: true, push: false } }));
    const container = montar();
    const lead = container.querySelector('[aria-label="Lead atribuído a você via push"]') as HTMLButtonElement;
    expect(lead.getAttribute("aria-checked")).toBe("true");
    expect(lead.disabled).toBe(false);
    expect(container.textContent).toContain(
      "Each alert turns on and off on its own in Push. Turning them all off ends this device's alerts outside the app.",
    );
  });

  it("passagem e etapa que avisa têm Push próprio e nenhum interruptor In-app", () => {
    const container = montar();
    for (const rotulo of ["The AI handed a conversation to the team", "Deal entered a stage that alerts"]) {
      expect(container.querySelector(`[aria-label="${rotulo} via push"]`)).not.toBeNull();
      expect(container.querySelector(`[aria-label="${rotulo} via in_app"]`)).toBeNull();
    }
  });

  it("com o push de mensagem ligado, os outros pushes seguem a própria preferência (controle)", () => {
    const container = montar();
    const lead = container.querySelector('[aria-label="Lead ganho via push"]') as HTMLButtonElement;
    expect(lead.getAttribute("aria-checked")).toBe("true");
    expect(lead.disabled).toBe(false);
  });
});
