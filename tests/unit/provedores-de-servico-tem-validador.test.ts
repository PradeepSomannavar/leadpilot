import { afterEach, describe, expect, it, vi } from "vitest";

import { IDS_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { validateProviderKey } from "@/lib/ai/provider-validators";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every service provider offered on the screen has a validator", () => {
  it("no service providers fall into the validator's 'unknown' branch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as unknown as Response),
    );

    expect(IDS_DE_SERVICO.length).toBeGreaterThan(0);

    for (const id of IDS_DE_SERVICO) {
      const r = await validateProviderKey(id, "chave-de-teste-qualquer");
      expect(
        r.ok === false ? r.error : "ok_inesperado",
        `"${id}" está na tela de serviços e precisa de um caso em validateProviderKey`,
      ).not.toMatch(/^unknown_provider:/);
    }
  });
});
