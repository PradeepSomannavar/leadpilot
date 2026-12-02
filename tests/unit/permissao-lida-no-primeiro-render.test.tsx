import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const original = Reflect.getOwnPropertyDescriptor(globalThis, "Notification");

function withPermissionBrowser(value: string): void {
  Object.defineProperty(globalThis, "Notification", {
    configurable: true,
    writable: true,
    value: { permission: value, requestPermission: vi.fn() },
  });
}

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "Notification", original);
  else Reflect.deleteProperty(globalThis, "Notification");
  vi.resetModules();
});


const gravador = vi.hoisted(() => ({ primeiraPassada: [] as boolean[] }));
vi.mock("@/components/ui/switch", () => ({
  Switch: (p: { "aria-label"?: string; disabled?: boolean }) => {
    if (p["aria-label"]?.endsWith(" via push") && gravador.primeiraPassada.length < 6) {
      gravador.primeiraPassada.push(p.disabled === true);
    }
    return null;
  },
}));


async function pushDisabledInFirstRender(): Promise<boolean[]> {
  vi.resetModules();
  gravador.primeiraPassada.length = 0;
  const { NotificationPrefsClient } = await import("@/app/app/settings/notifications/_client");
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => {
    root.render(<NotificationPrefsClient />);
  });
  root.unmount();
  return [...gravador.primeiraPassada];
}

describe("browser permission is read on first render", () => {
  it("the instrument is alive — positive control before any conclusions", async () => {
    withPermissionBrowser("denied");


    expect(
      (await pushDisabledInFirstRender()).length,
      "o gravador não viu nenhum interruptor 'via push' — o instrumento morreu",
    ).toBe(6);
  });

  it("⭐ with the notification BLOCKED in the browser, it is already disabled", async () => {
    withPermissionBrowser("denied");
    expect(
      (await pushDisabledInFirstRender()).every(Boolean),
      "o interruptor nasce habilitado e só desabilita depois do efeito — " +
        "é a janela em que a tela oferece o que já está negado",
    ).toBe(true);
  });

  it("⭐ with the GRANTED notification, he is already born enabled", async () => {
    withPermissionBrowser("granted");
    expect(
      (await pushDisabledInFirstRender()).some(Boolean),
      "a permissão está concedida e o interruptor nasce desabilitado",
    ).toBe(false);
  });

  it("⭐ Missing VAPID DOES NOT disable Push — the overkill, barred fix", async () => {
    expect(
      process.env.VAPID_PUBLIC_KEY ?? "",
      "controle: este caso só significa algo sem VAPID no ambiente",
    ).toBe("");

    withPermissionBrowser("granted");
    expect(
      (await pushDisabledInFirstRender()).some(Boolean),
      "sem VAPID o Push nasceu desabilitado — é o conserto exagerado, que tira " +
        "o aviso com a aba aberta junto",
    ).toBe(false);
  });
});
