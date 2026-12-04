import { describe, expect, it } from "vitest";

import { estadoDoApp, type AmbienteDoAparelho } from "./estado-da-instalacao";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36";
const ANDROID_WEBVIEW = "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPHONE_INSTAGRAM = `${IPHONE} Instagram 340.0.0`;
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/128.0 Mobile/15E148 Safari/604.1";
const IPHONE_FIREFOX = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/128.0 Mobile/15E148 Safari/605.1.15";
const IPHONE_EDGE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/128.0 Mobile/15E148 Safari/605.1.15";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";

const base: AmbienteDoAparelho = {
  seguro: true,
  standalone: false,
  swOk: true,
  ua: DESKTOP,
  plataforma: "MacIntel",
  toques: 0,
  celularPelaDica: false,
  dedo: false,
  temPedido: false,
};
const withLocal = (extra: Partial<AmbienteDoAparelho>) => estadoDoApp({ ...base, ...extra });

describe("Installation screen content", () => {
  it("Without a secure connection, there is no app even with a browser prompt", () => {
    expect(withLocal({ seguro: false, ua: ANDROID, temPedido: true })).toBe("sem-https");
    expect(withLocal({ seguro: false, ua: IPHONE })).toBe("sem-https");
  });

  it("Opening from the icon means already installed", () => {
    expect(withLocal({ standalone: true, ua: IPHONE })).toBe("instalado");
  });

  it("iPhone uses Share instructions; iPad identifying as Mac also qualifies", () => {
    expect(withLocal({ ua: IPHONE, plataforma: "iPhone", toques: 5 })).toBe("iphone");
    expect(withLocal({ ua: DESKTOP, plataforma: "MacIntel", toques: 5 })).toBe("iphone");
  });

  it("Chrome, Firefox and Edge on iPhone also add to home screen without mentioning Safari", () => {
    for (const ua of [IPHONE_CHROME, IPHONE_FIREFOX, IPHONE_EDGE]) {
      expect(withLocal({ ua, plataforma: "iPhone", toques: 5 })).toBe("iphone-outro-navegador");
    }
  });

  it("An embedded browser cannot install and asks to open in a browser", () => {
    expect(withLocal({ ua: IPHONE_INSTAGRAM, plataforma: "iPhone", toques: 5, swOk: false })).toBe("iphone-embutido");
    expect(withLocal({ ua: ANDROID_WEBVIEW, dedo: true })).toBe("android-embutido");
  });

  it("HTTPS with rejected service worker due to an untrusted certificate also cannot install", () => {
    expect(withLocal({ ua: ANDROID, swOk: false, temPedido: true })).toBe("sem-sw");
  });

  it("A captured browser installation prompt enables the button", () => {
    expect(withLocal({ ua: ANDROID, temPedido: true })).toBe("android-botao");
    expect(withLocal({ ua: DESKTOP, temPedido: true })).toBe("android-botao");
  });

  it("Android without a prompt uses the menu; desktop-mode Chrome also counts as mobile", () => {
    expect(withLocal({ ua: ANDROID })).toBe("android-menu");
    expect(withLocal({ ua: DESKTOP, plataforma: "Linux armv8l", dedo: true, toques: 5 })).toBe("android-menu");
    expect(withLocal({ ua: DESKTOP, celularPelaDica: true })).toBe("android-menu");
  });

  it("A desktop without a prompt asks to open on mobile", () => {
    expect(withLocal({})).toBe("outro");
  });
});
