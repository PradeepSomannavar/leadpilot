import { describe, expect, it } from "vitest";

import { shouldRejectCall, END_REASON_CONTACT_BLOCKED } from "./blocked-rejection";

describe("deveRecusarChamada", () => {
  it("caso 1 — bloqueado (true) recusa", () => {
    expect(shouldRejectCall(true)).toBe(true);
  });

  it("caso 2 — não bloqueado (false) segue igual a hoje", () => {
    expect(shouldRejectCall(false)).toBe(false);
  });

  it("caso 3 — falha de leitura (null/undefined) segue + fail-open", () => {
    expect(shouldRejectCall(null)).toBe(false);
    expect(shouldRejectCall(undefined)).toBe(false);
  });

  it("o motivo gravado é contact_blocked (campo sem CHECK, sem migration)", () => {
    expect(END_REASON_CONTACT_BLOCKED).toBe("contact_blocked");
  });
});
