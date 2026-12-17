import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { zernioBaseUrl } from "@/lib/channels/zernio/credentials";

const KEY = "ZERNIO_API_BASE_URL";
const PRODUCTION = "https://zernio.com/api";

let original: string | undefined;
beforeEach(() => {
  original = process.env[KEY];
});
afterEach(() => {
  if (original === undefined) delete process.env[KEY];
  else process.env[KEY] = original;
});

describe("zernioBaseUrl honors what .env.example promises", () => {
  it("EMPTY drops in provider production — the promise written in .env.example", () => {
    process.env[KEY] = "";
    expect(zernioBaseUrl()).toBe(PRODUCTION);
  });

  it("ABSENT falls in the provider's production", () => {
    delete process.env[KEY];
    expect(zernioBaseUrl()).toBe(PRODUCTION);
  });

  it("only white space also falls in production", () => {


    process.env[KEY] = "   ";
    expect(zernioBaseUrl()).toBe(PRODUCTION);
  });

  it("real value continues to expire — the approval override continues to exist", () => {


    process.env[KEY] = "https://homologacao.zernio.com/api";
    expect(zernioBaseUrl()).toBe("https://homologacao.zernio.com/api");
  });

  it("space around a real value is trimmed, not inherited", () => {
    process.env[KEY] = "  https://homologacao.zernio.com/api  ";
    expect(zernioBaseUrl()).toBe("https://homologacao.zernio.com/api");
  });

  it("what the function returns creates an ABSOLUTE URL — this was the fault", () => {
    process.env[KEY] = "";
    const url = `${zernioBaseUrl()}/v1/inbox/conversations`;
    expect(() => new URL(url)).not.toThrow();
    expect(new URL(url).host).toBe("zernio.com");
  });
});
