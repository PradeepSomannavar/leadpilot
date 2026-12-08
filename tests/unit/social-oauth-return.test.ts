import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/branding/saida", () => ({
  outputBranding: vi.fn(async () => ({ nome: "Marca <b>& Cia</b>" })),
}));
import { createHash } from "node:crypto";
import { GET } from "@/app/auth/social-return/route";
import { isPublicPath } from "@/lib/auth/public-paths";
import { readFileSync } from "node:fs";

describe("social OAuth return", () => {
  it("only exposes the inert landing, never the protected route of connections", () => {
    expect(isPublicPath("/auth/social-return")).toBe(true);
    expect(isPublicPath("/auth/social-return/admin")).toBe(false);
    expect(isPublicPath("/app/connections")).toBe(false);
    expect(isPublicPath("/api/v1/channels/social")).toBe(false);
  });

  it("delivers a same-origin document with a fixed destination without reflecting tokens", async () => {
    const response = await GET(new Request("http://localhost/auth/social-return"));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const script = html.match(/<script>(.*?)<\/script>/)![1]!;
    expect(script).toBe('window.location.replace("/app/connections?aba=sociais");');
    expect(response.headers.get("content-security-policy")).toContain(
      createHash("sha256").update(script).digest("base64"),
    );
    expect(html).not.toContain("connect_token");
    expect(html).toContain("Going back to your connections…");
    expect(html).toContain("Marca &lt;b&gt;&amp; Cia&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });

  it.each([
    ["?connected=facebook&connect_token=SEGREDO", "/app/connections?aba=sociais&connected=1"],
    ["?error=access_denied", "/app/connections?aba=sociais&error=1"],
    ["?error=x&connected=facebook", "/app/connections?aba=sociais&error=1"],
    ["", "/app/connections?aba=sociais"],
  ])("returns %j with the outcome to %s without reflecting the query", async (query, expected) => {
    const response = await GET(new Request(`http://localhost/auth/social-return${query}`));
    const html = await response.text();
    const script = html.match(/<script>(.*?)<\/script>/)![1]!;
    expect(script).toBe(`window.location.replace(${JSON.stringify(expected)});`);
    expect(response.headers.get("content-security-policy")).toContain(
      createHash("sha256").update(script).digest("base64"),
    );
    for (const vazado of ["SEGREDO", "connect_token", "facebook", "access_denied"]) {
      expect(html).not.toContain(vazado);
    }
  });

  it("points out new authorization flows issued for the landing", () => {
    expect(readFileSync("app/api/v1/channels/social/route.ts", "utf8")).toContain(
      "redirect_url: `${publicBase()}/auth/social-return`",
    );
  });
});
