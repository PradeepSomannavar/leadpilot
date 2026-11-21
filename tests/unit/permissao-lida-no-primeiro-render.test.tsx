import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const original = Reflect.getOwnPropertyDescriptor(globalThis, "Notification");

function comPermissaoDoNavegador(valor: string): void {
  Object.defineProperty(globalThis, "Notification", {
    configurable: true,
    writable: true,
    value: { permission: valor, requestPermission: vi.fn() },
  });
}

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "Notification", original);
  else Reflect.deleteProperty(globalThis, "Notification");
  vi.resetModules();
});

/** O `disabled` de cada interruptor de Push, gravado na primeira passada do cliente. */
const gravador = vi.hoisted(() => ({ primeiraPassada: [] as boolean[] }));
vi.mock("@/components/ui/switch", () => ({
  Switch: (p: { "aria-label"?: string; disabled?: boolean }) => {
    if (p["aria-label"]?.endsWith(" via push") && gravador.primeiraPassada.length < 6) {
      gravador.primeiraPassada.push(p.disabled === true);
    }
    return null;
  },
}));

/** Monta o componente de verdade no cliente e devolve o que a PRIMEIRA passada desenhou. */
async function pushDesabilitadoNoPrimeiroRender(): Promise<boolean[]> {
  vi.resetModules();
  gravador.primeiraPassada.length = 0;
  const { NotificationPrefsClient } = await import("@/app/app/settings/notifications/_client");
  const container = document.createElement("div");
  const raiz = createRoot(container);
  await act(async () => {
    raiz.render(<NotificationPrefsClient />);
  });
  raiz.unmount();
  return [...gravador.primeiraPassada];
}

describe("a permissão do navegador é lida no primeiro render", () => {
  it("o instrumento está vivo — controle positivo antes de qualquer conclusão", async () => {
    comPermissaoDoNavegador("denied");
    // Se o gravador parar de gravar, todo caso abaixo vira `[] === []` e passa
    // verde medindo nada.
    expect(
      (await pushDesabilitadoNoPrimeiroRender()).length,
      "o gravador não viu nenhum interruptor 'via push' — o instrumento morreu",
    ).toBe(6);
  });

  it("⭐ com a notificação BLOQUEADA no navegador, ele já nasce desabilitado", async () => {
    comPermissaoDoNavegador("denied");
    expect(
      (await pushDesabilitadoNoPrimeiroRender()).every(Boolean),
      "o interruptor nasce habilitado e só desabilita depois do efeito — " +
        "é a janela em que a tela oferece o que já está negado",
    ).toBe(true);
  });

  it("⭐ com a notificação CONCEDIDA, ele já nasce habilitado", async () => {
    comPermissaoDoNavegador("granted");
    expect(
      (await pushDesabilitadoNoPrimeiroRender()).some(Boolean),
      "a permissão está concedida e o interruptor nasce desabilitado",
    ).toBe(false);
  });

  it("⭐ VAPID ausente NÃO desabilita o Push — o conserto exagerado, barrado", async () => {
    expect(
      process.env.VAPID_PUBLIC_KEY ?? "",
      "controle: este caso só significa algo sem VAPID no ambiente",
    ).toBe("");

    comPermissaoDoNavegador("granted");
    expect(
      (await pushDesabilitadoNoPrimeiroRender()).some(Boolean),
      "sem VAPID o Push nasceu desabilitado — é o conserto exagerado, que tira " +
        "o aviso com a aba aberta junto",
    ).toBe(false);
  });
});
