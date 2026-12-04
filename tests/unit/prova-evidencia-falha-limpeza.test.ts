// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { finalizarProvaComEvidencia } from "../e2e/helpers/finalizar-prova-com-evidencia";

describe("evidence failure does not prevent cleanup or turn green", () => {
  it("attach rejected saves the error and performs cleanup and final receipt", async () => {
    const error = new Error("attach_recusado");
    const info = { attach: vi.fn().mockRejectedValue(error) };
    const order: string[] = [];
    const clean = vi.fn(async () => { order.push("limpeza"); });
    const after = vi.fn(async () => { order.push("recibo_final"); });
    await expect(finalizarProvaComEvidencia(
      async () => { order.push("anexo"); await info.attach("recibo-sintetico.json"); }, clean, after,
    )).rejects.toBe(error);
    expect(order).toEqual(["anexo", "limpeza", "recibo_final"]);
    expect(clean).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("failure to write the receipt also does not prevent cleaning", async () => {
    const error = new Error("escrita_recusada");
    const clean = vi.fn(async () => {});
    await expect(finalizarProvaComEvidencia(async () => { throw error; }, clean, async () => {})).rejects.toBe(error);
    expect(clean).toHaveBeenCalledTimes(1);
  });

  it("final receipt is attempted after cleanup rejected; first failure is preserved", async () => {
    const error = new Error("limpeza_recusada");
    const after = vi.fn(async () => { throw new Error("anexo_final_recusado"); });
    await expect(finalizarProvaComEvidencia(async () => {}, async () => { throw error; }, after)).rejects.toBe(error);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("all confirmed steps finish without error", async () => {
    const order: string[] = [];
    await expect(finalizarProvaComEvidencia(
      async () => { order.push("antes"); }, async () => { order.push("limpeza"); }, async () => { order.push("depois"); },
    )).resolves.toBeUndefined();
    expect(order).toEqual(["antes", "limpeza", "depois"]);
  });
});
