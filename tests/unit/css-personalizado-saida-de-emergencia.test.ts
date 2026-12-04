// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { CABECALHO_SEM_CSS } from "@/lib/branding/sem-css-personalizado";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.exemplo",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
  },
}));

async function headerRepassado(url: string, headers?: Record<string, string>) {
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  const answer = await proxy(new NextRequest(url, { headers: headers }));
  return answer.headers.get(`x-middleware-request-${CABECALHO_SEM_CSS}`);
}

describe("custom CSS emergency exit", () => {
  it("?sem_css=1 turns off the sheet for those who requested", async () => {
    expect(await headerRepassado("https://crm.exemplo/login?sem_css=1")).toBe("1");
  });

  it("without the parameter, the sheet is worth", async () => {
    expect(await headerRepassado("https://crm.exemplo/login")).toBe("0");
  });

  it("the header sent by the browser is not valid: only the parameter decides", async () => {
    expect(
      await headerRepassado("https://crm.exemplo/login", { [CABECALHO_SEM_CSS]: "1" }),
    ).toBe("0");
  });
});
