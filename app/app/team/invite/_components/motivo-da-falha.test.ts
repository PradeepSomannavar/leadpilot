import { describe, expect, it } from "vitest";
import { describeFailureReason } from "./motivo-da-falha";

describe("descreverMotivoDaFalha", () => {
  it("already_member vira frase, não código cru", () => {
    expect(describeFailureReason("already_member")).toBe("Already a member of this organization.");
  });

  it("código desconhecido não some: devolve o próprio código", () => {
    expect(describeFailureReason("um_codigo_futuro")).toBe("um_codigo_futuro");
  });
});
