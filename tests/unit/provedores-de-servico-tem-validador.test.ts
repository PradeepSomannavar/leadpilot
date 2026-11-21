import { afterEach, describe, expect, it, vi } from "vitest";

import { IDS_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { validateProviderKey } from "@/lib/ai/provider-validators";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("todo provedor de serviço oferecido na tela tem validador", () => {
  it("nenhum provedor de serviço cai no branch 'desconhecido' do validador", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as unknown as Response),
    );

    expect(IDS_DE_SERVICO.length).toBeGreaterThan(0); // controle positivo

    for (const id of IDS_DE_SERVICO) {
      const r = await validateProviderKey(id, "chave-de-teste-qualquer");
      expect(
        r.ok === false ? r.error : "ok_inesperado",
        `"${id}" está na tela de serviços e precisa de um caso em validateProviderKey`,
      ).not.toMatch(/^unknown_provider:/);
    }
  });
});
