import { describe, expect, it } from "vitest";

import {
  FORMATO_DO_ESTADO,
  VALIDADE_DO_ESTADO_MS,
  emitirEstadoDaVolta,
  verificarEstadoDaVolta,
} from "./estado-da-volta";

const SECRET = "segredo-de-teste-com-mais-de-16";
const NOW = new Date("2026-10-20T20:00:00Z");
const DATA = {
  organizationId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  profileId: "a".repeat(24),
};

describe("Return state", () => {
  it("The signed outbound state returns unchanged and fits a URL segment", () => {
    const token = emitirEstadoDaVolta(DATA, { segredo: SECRET, agora: NOW });
    expect(FORMATO_DO_ESTADO.test(token)).toBe(true);
    expect(verificarEstadoDaVolta(token, { segredo: SECRET, agora: NOW })).toEqual({
      ...DATA,
      expiraEmMs: NOW.getTime() + VALIDADE_DO_ESTADO_MS,
    });
  });

  it("Expired state is invalid", () => {
    const token = emitirEstadoDaVolta(DATA, { segredo: SECRET, agora: NOW });
    const after = new Date(NOW.getTime() + VALIDADE_DO_ESTADO_MS + 1);
    expect(verificarEstadoDaVolta(token, { segredo: SECRET, agora: after })).toBeNull();
  });

  it("State signed with another secret is invalid", () => {
    const token = emitirEstadoDaVolta(DATA, {
      segredo: "outro-segredo-qualquer-123",
      agora: NOW,
    });
    expect(verificarEstadoDaVolta(token, { segredo: SECRET, agora: NOW })).toBeNull();
  });

  it("A changed payload for another profile with the old signature is invalid", () => {
    const token = emitirEstadoDaVolta(DATA, { segredo: SECRET, agora: NOW });
    const [load = "", subscription = ""] = token.split(".");
    const other = Buffer.from(
      Buffer.from(load, "base64url").toString("utf8").replace("a".repeat(24), "b".repeat(24)),
    ).toString("base64url");
    expect(
      verificarEstadoDaVolta(`${other}.${subscription}`, { segredo: SECRET, agora: NOW }),
    ).toBeNull();
  });

  it.each([null, "", "lixo", "a.b", `${"x".repeat(30)}.${"0".repeat(64)}`])(
    "Invalid input (%s) returns null without throwing",
    (token) => {
      expect(verificarEstadoDaVolta(token, { segredo: SECRET, agora: NOW })).toBeNull();
    },
  );

  it("Refuses issuance without a strong secret or with a payload-breaking field", () => {
    expect(() => emitirEstadoDaVolta(DATA, { segredo: "curto", agora: NOW })).toThrow();
    expect(() =>
      emitirEstadoDaVolta({ ...DATA, profileId: "a.b" }, { segredo: SECRET, agora: NOW }),
    ).toThrow();
  });
});
