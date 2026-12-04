import { describe, expect, it } from "vitest";

import { urlDePoliticaSegura } from "@/lib/legal/operador";

describe("urlDePoliticaSegura", () => {
  it("accepts both schemes browsers recognize as pages", () => {
    expect(urlDePoliticaSegura("https://empresa.com.br/privacidade")).toBe(
      "https://empresa.com.br/privacidade",
    );


    expect(urlDePoliticaSegura("http://intranet.local/privacidade")).toBe(
      "http://intranet.local/privacidade",
    );
  });

  it("REJECTS javascript: allowed by form validator", () => {

    expect(urlDePoliticaSegura("javascript:alert(1)")).toBeNull();
    expect(urlDePoliticaSegura("JavaScript:alert(1)")).toBeNull();
  });

  it("REJECTS data: and other non-page schemes", () => {
    expect(urlDePoliticaSegura("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(urlDePoliticaSegura("file:///etc/passwd")).toBeNull();
    expect(urlDePoliticaSegura("vbscript:msgbox(1)")).toBeNull();
  });

  it("missing, empty or non-text means no custom policy, not error", () => {
    expect(urlDePoliticaSegura(null)).toBeNull();
    expect(urlDePoliticaSegura(undefined)).toBeNull();
    expect(urlDePoliticaSegura("   ")).toBeNull();
    expect(urlDePoliticaSegura(42)).toBeNull();
    expect(urlDePoliticaSegura("nem-parece-url")).toBeNull();
  });
});
