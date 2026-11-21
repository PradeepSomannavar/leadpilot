// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { cabecalhosQueOProxyEntrega } from "./helpers/cabecalhos-do-proxy";

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } }, error: null }) },
  }),
}));

describe("proxy: x-pathname chega aos Server Components", () => {
  it("rota autenticada: o caminho atual é encaminhado", async () => {
    const h = await cabecalhosQueOProxyEntrega("https://crm.exemplo/app/contacts?aba=2");
    expect(h.get("x-pathname")).toBe("/app/contacts");
  });

  it("rota pública: também", async () => {
    const h = await cabecalhosQueOProxyEntrega("https://crm.exemplo/login");
    expect(h.get("x-pathname")).toBe("/login");
  });

  it("o valor mandado pelo navegador não vale: o proxy sobrescreve", async () => {
    const h = await cabecalhosQueOProxyEntrega("https://crm.exemplo/app/inbox", {
      "x-pathname": "/outro-lugar",
    });
    expect(h.get("x-pathname")).toBe("/app/inbox");
  });
});
