import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { telegramApiBase } from "@/lib/channels/bot/webhook";
import { telegramApiUrl } from "@/lib/channels/bot/credentials";

const KEY = "TELEGRAM_API_BASE_URL";
const PRODUCTION = "https://api.telegram.org";



let original: string | undefined;
beforeEach(() => {
  original = process.env[KEY];
});
afterEach(() => {
  if (original === undefined) delete process.env[KEY];
  else process.env[KEY] = original;
});

describe("telegramApiBase", () => {
  it("AWAY falls in real Bot API", () => {
    delete process.env[KEY];
    expect(telegramApiBase()).toBe(PRODUCTION);
  });

  it("EMPTY and only-spaces fall into the real Bot API — the promise of `.env.example`", () => {
    process.env[KEY] = "";
    expect(telegramApiBase()).toBe(PRODUCTION);
    process.env[KEY] = "   ";
    expect(telegramApiBase()).toBe(PRODUCTION);
  });

  it("points to the test receiver and trims the end bar", () => {
    process.env[KEY] = "http://127.0.0.1:9/tg";
    expect(telegramApiBase()).toBe("http://127.0.0.1:9/tg");
    process.env[KEY] = "http://127.0.0.1:9/tg/";
    expect(telegramApiBase()).toBe("http://127.0.0.1:9/tg");
  });

  it("refuses what is not absolute base http(s) instead of mounting URL without host", () => {
    for (const bad of ["api.telegram.org", "ftp://x.invalid", "file:///tmp/x", "/v1"]) {
      process.env[KEY] = bad;
      expect(telegramApiBase(), `valor: ${bad}`).toBe(PRODUCTION);
    }
  });

  it("the method URL comes out of the resolved base", () => {
    process.env[KEY] = "http://127.0.0.1:9/tg/";
    expect(telegramApiUrl("123:abc", "sendMessage")).toBe(
      "http://127.0.0.1:9/tg/bot123:abc/sendMessage",
    );
    delete process.env[KEY];
    expect(telegramApiUrl("123:abc", "getMe")).toBe("https://api.telegram.org/bot123:abc/getMe");
  });
});
