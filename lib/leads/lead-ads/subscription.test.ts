import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  COUNTED_DELAY_SECONDS,
  META_SIGNATURE_HEADER,
  isMetaSignatureValid,
  signalAge,
} from "./subscription";

const SECRET = "segredo-do-app-de-teste";

function subscribe(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

describe("assinaturaDaMetaConfere", () => {
  it("valid signature matches", () => {
    const body = '{"object":"page"}';
    expect(isMetaSignatureValid(body, subscribe(body), SECRET)).toBeNull();
  });

  it("missing header, unprefixed value, wrong HEX length and missing secret have distinct names", () => {
    const body = '{"object":"page"}';
    expect(isMetaSignatureValid(body, null, SECRET)).toBe("assinatura_ausente");
    expect(isMetaSignatureValid(body, "", SECRET)).toBe("assinatura_ausente");

    expect(isMetaSignatureValid(body, subscribe(body), null)).toBe("segredo_ausente");
    expect(isMetaSignatureValid(body, "sha256=abc", SECRET)).toBe("assinatura_invalida");
    expect(isMetaSignatureValid(body, "sha1=deadbeef", SECRET)).toBe("assinatura_invalida");
  });

  it("body changed after signing fails: HMAC covers RAW body", () => {
    const original = '{"object":"page","n":1}';
    expect(isMetaSignatureValid('{"object":"page","n":2}', subscribe(original), SECRET)).toBe(
      "assinatura_invalida",
    );
  });

  it("signature using another secret fails", () => {
    const body = '{"object":"page"}';
    expect(isMetaSignatureValid(body, subscribe(body, "outro"), SECRET)).toBe("assinatura_invalida");
  });

  it("accepts uppercase header name as HTTP provides", () => {
    expect(META_SIGNATURE_HEADER).toBe("x-hub-signature-256");
  });
});

describe("idadeDoSinal — timestamp, not gatekeeper", () => {
  const now = new Date("2026-11-01T12:00:00.000Z");
  const nowInSeconds = Math.floor(now.getTime() / 1000);

  it("current signal: zero age, not delayed", () => {
    expect(signalAge(nowInSeconds, now)).toEqual({ segundos: 0, atrasada: false });
  });

  it("slightly old signal (queue, immediate retry) is not delayed", () => {
    expect(signalAge(nowInSeconds - 120, now)).toEqual({ segundos: 120, atrasada: false });
  });

  it("two-hour-old signal is MARKED, not rejected", () => {


    const age = signalAge(nowInSeconds - 7_200, now);
    expect(age).toEqual({ segundos: 7_200, atrasada: true });
  });

  it("FUTURE-dated signal is anomalous and marked", () => {
    const age = signalAge(nowInSeconds + 600, now);
    expect(age.segundos).toBe(-600);
    expect(age.atrasada).toBe(true);
  });

  it("missing body timestamp: unknown age is NOT rejection", () => {
    for (const instant of [null, 0, -1, Number.NaN]) {
      expect(signalAge(instant, now)).toEqual({ segundos: null, atrasada: false });
    }
  });

  it("timestamp threshold is five minutes and constant, not source configuration", () => {
    expect(COUNTED_DELAY_SECONDS).toBe(300);
    expect(signalAge(nowInSeconds - 300, now).atrasada).toBe(false);
    expect(signalAge(nowInSeconds - 301, now).atrasada).toBe(true);
  });
});
