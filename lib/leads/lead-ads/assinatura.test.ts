import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  ATRASO_QUE_CONTA_SEGUNDOS,
  CABECALHO_DA_ASSINATURA_DA_META,
  assinaturaDaMetaConfere,
  idadeDoSinal,
} from "./assinatura";

const SECRET = "segredo-do-app-de-teste";

function subscribe(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

describe("assinaturaDaMetaConfere", () => {
  it("valid signature matches", () => {
    const body = '{"object":"page"}';
    expect(assinaturaDaMetaConfere(body, subscribe(body), SECRET)).toBeNull();
  });

  it("missing header, unprefixed value, wrong HEX length and missing secret have distinct names", () => {
    const body = '{"object":"page"}';
    expect(assinaturaDaMetaConfere(body, null, SECRET)).toBe("assinatura_ausente");
    expect(assinaturaDaMetaConfere(body, "", SECRET)).toBe("assinatura_ausente");

    expect(assinaturaDaMetaConfere(body, subscribe(body), null)).toBe("segredo_ausente");
    expect(assinaturaDaMetaConfere(body, "sha256=abc", SECRET)).toBe("assinatura_invalida");
    expect(assinaturaDaMetaConfere(body, "sha1=deadbeef", SECRET)).toBe("assinatura_invalida");
  });

  it("body changed after signing fails: HMAC covers RAW body", () => {
    const original = '{"object":"page","n":1}';
    expect(assinaturaDaMetaConfere('{"object":"page","n":2}', subscribe(original), SECRET)).toBe(
      "assinatura_invalida",
    );
  });

  it("signature using another secret fails", () => {
    const body = '{"object":"page"}';
    expect(assinaturaDaMetaConfere(body, subscribe(body, "outro"), SECRET)).toBe("assinatura_invalida");
  });

  it("accepts uppercase header name as HTTP provides", () => {
    expect(CABECALHO_DA_ASSINATURA_DA_META).toBe("x-hub-signature-256");
  });
});

describe("idadeDoSinal — timestamp, not gatekeeper", () => {
  const now = new Date("2026-11-01T12:00:00.000Z");
  const nowInSeconds = Math.floor(now.getTime() / 1000);

  it("current signal: zero age, not delayed", () => {
    expect(idadeDoSinal(nowInSeconds, now)).toEqual({ segundos: 0, atrasada: false });
  });

  it("slightly old signal (queue, immediate retry) is not delayed", () => {
    expect(idadeDoSinal(nowInSeconds - 120, now)).toEqual({ segundos: 120, atrasada: false });
  });

  it("two-hour-old signal is MARKED, not rejected", () => {


    const age = idadeDoSinal(nowInSeconds - 7_200, now);
    expect(age).toEqual({ segundos: 7_200, atrasada: true });
  });

  it("FUTURE-dated signal is anomalous and marked", () => {
    const age = idadeDoSinal(nowInSeconds + 600, now);
    expect(age.segundos).toBe(-600);
    expect(age.atrasada).toBe(true);
  });

  it("missing body timestamp: unknown age is NOT rejection", () => {
    for (const instant of [null, 0, -1, Number.NaN]) {
      expect(idadeDoSinal(instant, now)).toEqual({ segundos: null, atrasada: false });
    }
  });

  it("timestamp threshold is five minutes and constant, not source configuration", () => {
    expect(ATRASO_QUE_CONTA_SEGUNDOS).toBe(300);
    expect(idadeDoSinal(nowInSeconds - 300, now).atrasada).toBe(false);
    expect(idadeDoSinal(nowInSeconds - 301, now).atrasada).toBe(true);
  });
});
