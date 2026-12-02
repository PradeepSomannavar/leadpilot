import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const record = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notifications/service_worker", () => ({ ensureNotifyServiceWorker: record }));

import { AplicativoNoCelular } from "@/app/app/settings/aplicativo/_client";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/128.0 Mobile/15E148 Safari/604.1";

function device(ua: string, platform: string, toques: number) {
  record.mockResolvedValue({});
  vi.stubGlobal("isSecureContext", true);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);

  Object.defineProperty(navigator, "maxTouchPoints", { value: toques, configurable: true });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(pointer: coarse)" && toques > 0 }));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Installation screen: step by step for each device", () => {
  it("Android via the menu: open it in Chrome if the option does not appear", async () => {
    device(ANDROID, "Linux armv8l", 5);
    render(<AplicativoNoCelular />);
    expect(await screen.findByTestId("app-android-menu")).toHaveTextContent(/If the link was opened by another app \(like WhatsApp\), tap the menu \(⋮\), choose Open in Chrome and repeat\./);
  });

  it("iPhone in Safari: open in Safari if the option does not appear", async () => {
    device(IPHONE, "iPhone", 5);
    render(<AplicativoNoCelular />);
    const box = await screen.findByTestId("app-iphone");
    expect(box).toHaveTextContent(/If the link was opened by another app \(like WhatsApp\), tap Open in Safari and repeat\./);
    expect(box).toHaveTextContent("Tap Share, in Safari's bar.");
  });

  it("Chrome on iPhone: Share step doesn't mention Safari", async () => {
    device(IPHONE_CHROME, "iPhone", 5);
    render(<AplicativoNoCelular />);
    const box = await screen.findByTestId("app-iphone-outro-navegador");
    expect(box).toHaveTextContent("Tap Share, in the menu or the browser's address bar.");
    expect(box).toHaveTextContent("Choose Add to Home Screen.");
    expect(box).not.toHaveTextContent("Safari");
  });
  it("SW that did not register: in addition to private mode and certificate, admits temporary failure", async () => {
    device(ANDROID, "Linux armv8l", 5);
    record.mockResolvedValue(null);
    render(<AplicativoNoCelular />);
    expect(await screen.findByTestId("app-sem-sw")).toHaveTextContent(/If the system was just updated, wait a moment and reload the page\./);
  });
});
