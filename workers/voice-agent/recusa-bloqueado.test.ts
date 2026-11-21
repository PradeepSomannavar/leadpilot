import { describe, expect, it } from "vitest";

import { deveRecusarChamada, END_REASON_CONTACT_BLOCKED } from "./recusa-bloqueado";

describe("deveRecusarChamada", () => {
  it("caso 1 — bloqueado (true) recusa", () => {
    expect(deveRecusarChamada(true)).toBe(true);
  });

  it("caso 2 — não bloqueado (false) segue igual a hoje", () => {
    expect(deveRecusarChamada(false)).toBe(false);
  });

  it("caso 3 — falha de leitura (null/undefined) segue + fail-open", () => {
    expect(deveRecusarChamada(null)).toBe(false);
    expect(deveRecusarChamada(undefined)).toBe(false);
  });

  it("o motivo gravado é contact_blocked (campo sem CHECK, sem migration)", () => {
    expect(END_REASON_CONTACT_BLOCKED).toBe("contact_blocked");
  });
});
