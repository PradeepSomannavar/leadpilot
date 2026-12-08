import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { outputBranding } from "@/lib/branding/saida";

vi.mock("@/lib/branding/saida", async () => {
  const real = await vi.importActual<typeof import("@/lib/branding/saida")>(
    "@/lib/branding/saida",
  );
  return { ...real, outputBranding: vi.fn() };
});

const MARCA = {
  nome: "Acme",
  logoUrl: null,
  accent: "#506d48",
  accentFg: "#ffffff",
  origens: { nome: "instalacao", cor: "instalacao" },
};

const chamar = (modelo: string) =>
  import("./route").then(({ GET }) =>
    GET(new NextRequest(`https://exemplo.test/email-templates/${modelo}`), {
      params: Promise.resolve({ modelo }),
    }),
  );

describe("GET /email-templates/[modelo]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(outputBranding).mockResolvedValue(MARCA);
  });

  it("serves the confirmation template with the link that completes the session", async () => {
    const res = await chamar("confirmation");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const corpo = await res.text();
    expect(corpo).toContain("{{ .RedirectTo }}&token_hash={{ .TokenHash }}");
    expect(corpo).toContain("Acme");
  });

  it("serves the recovery template", async () => {
    const res = await chamar("recovery");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("{{ .TokenHash }}");
  });

  it("an unknown template returns 404, not arbitrary HTML", async () => {
    // Sem isto, um typo na variável do GoTrue devolveria 200 com corpo errado —
    // e o cliente receberia isso por e-mail em vez de nada.
    const res = await chamar("../../etc/passwd");
    expect(res.status).toBe(404);
    expect(vi.mocked(outputBranding)).not.toHaveBeenCalled();
  });

  it("resolves INSTALLATION branding — there is no organization at this point", async () => {
    await chamar("confirmation");
    expect(vi.mocked(outputBranding)).toHaveBeenCalledWith(null);
  });

  it("requests a short cache — branding changes must arrive", async () => {
    const res = await chamar("confirmation");
    expect(res.headers.get("cache-control")).toMatch(/max-age=\d+/);
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
  });
});
