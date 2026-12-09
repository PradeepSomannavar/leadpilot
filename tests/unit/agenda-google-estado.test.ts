import { describe, expect, it } from "vitest";

import { STATE_TTL_MS, issueState, verifyState } from "@/lib/calendar/google/estado";

const SECRET = "um-segredo-de-instalacao-bem-comprido";
const OTHER_SECRET = "outro-segredo-de-instalacao-bem-comprido";
const NOW = new Date("2026-08-26T12:00:00.000Z");
const DATE = {
  organizationId: "11111111-1111-4111-8111-111111111111",
  userId: "99999999-9999-4999-8999-999999999999",
};

describe("emitirEstado / verificarEstado", () => {
  it("takes the organization AND the person back", () => {
    const state = issueState(DATE, { segredo: SECRET, agora: NOW });
    const read = verifyState(state, { segredo: SECRET, agora: NOW });
    expect(read).toMatchObject(DATE);
  });

  it("refuses signature of another key", () => {
    const state = issueState(DATE, { segredo: SECRET, agora: NOW });
    expect(verifyState(state, { segredo: OTHER_SECRET, agora: NOW })).toBeNull();
  });

  it("refuses tampered cargo — changing the person breaks the signature", () => {
    const state = issueState(DATE, { segredo: SECRET, agora: NOW });
    const [load, signature] = state.split(".");
    if (!load || !signature) throw new Error("state emitido fora do formato esperado");
    const loadOpen = Buffer.from(load, "base64url").toString("utf8");
    const forjada = Buffer.from(
      loadOpen.replace(DATE.userId, "88888888-8888-4888-8888-888888888888"),
      "utf8",
    ).toString("base64url");
    expect(verifyState(`${forjada}.${signature}`, { segredo: SECRET, agora: NOW })).toBeNull();
  });

  it("expires: ten minutes is the time to go through the consent screen", () => {
    const state = issueState(DATE, { segredo: SECRET, agora: NOW });
    const almostThere = new Date(NOW.getTime() + STATE_TTL_MS);
    expect(verifyState(state, { segredo: SECRET, agora: almostThere })).not.toBeNull();
    expect(verifyState(state, { segredo: SECRET, agora: new Date(almostThere.getTime() + 1) })).toBeNull();
  });

  it("returns the nonce, which is what allows you to burn it", () => {
    const state = issueState(DATE, { segredo: SECRET, agora: NOW, nonce: "nonce-de-teste" });
    expect(verifyState(state, { segredo: SECRET, agora: NOW })?.nonce).toBe("nonce-de-teste");
  });

  it("two states of the same pair of ids are different", () => {
    const a = issueState(DATE, { segredo: SECRET, agora: NOW });
    const b = issueState(DATE, { segredo: SECRET, agora: NOW });
    expect(a).not.toBe(b);
  });

  it("refuses garbage without throwing", () => {
    const options = { segredo: SECRET, agora: NOW };
    for (const lixo of [null, undefined, "", "sem-ponto", "a.b.c", "!!!.zzz"]) {
      expect(() => verifyState(lixo, options)).not.toThrow();
      expect(verifyState(lixo, options)).toBeNull();
    }
  });

  it("no real secret, REFUSES to issue instead of pretending protection", () => {
    expect(() => issueState(DATE, { segredo: "", agora: NOW })).toThrow(/INTERNAL_SECRET/);
    expect(() => issueState(DATE, { segredo: "curto", agora: NOW })).toThrow(/INTERNAL_SECRET/);
  });

  it("refuses to issue without the person, or with an id that would break the separator", () => {
    expect(() => issueState({ ...DATE, userId: "" }, { segredo: SECRET, agora: NOW })).toThrow(
      /organizationId and userId/,
    );
    expect(() =>
      issueState({ ...DATE, organizationId: "org.com.ponto" }, { segredo: SECRET, agora: NOW }),
    ).toThrow(/with a dot/);
  });
});
