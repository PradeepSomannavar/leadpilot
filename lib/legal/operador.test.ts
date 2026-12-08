import { describe, expect, it } from "vitest";

import { safePolicyUrl } from "@/lib/legal/operador";

describe("urlDePoliticaSegura", () => {
  it("accepts both schemes browsers recognize as pages", () => {
    expect(safePolicyUrl("https://empresa.com.br/privacidade")).toBe(
      "https://empresa.com.br/privacidade",
    );


    expect(safePolicyUrl("http://intranet.local/privacidade")).toBe(
      "http://intranet.local/privacidade",
    );
  });

  it("REJECTS javascript: allowed by form validator", () => {

    expect(safePolicyUrl("javascript:alert(1)")).toBeNull();
    expect(safePolicyUrl("JavaScript:alert(1)")).toBeNull();
  });

  it("REJECTS data: and other non-page schemes", () => {
    expect(safePolicyUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safePolicyUrl("file:///etc/passwd")).toBeNull();
    expect(safePolicyUrl("vbscript:msgbox(1)")).toBeNull();
  });

  it("missing, empty or non-text means no custom policy, not error", () => {
    expect(safePolicyUrl(null)).toBeNull();
    expect(safePolicyUrl(undefined)).toBeNull();
    expect(safePolicyUrl("   ")).toBeNull();
    expect(safePolicyUrl(42)).toBeNull();
    expect(safePolicyUrl("nem-parece-url")).toBeNull();
  });
});
