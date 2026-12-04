import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { respostaDePonte } from "@/lib/auth/ponte-de-volta";

function scriptOf(html: string): string {
  return html.match(/<script>(.*?)<\/script>/)![1]!;
}

describe("a ponte de volta", () => {
  it("delivers 200 same-origin, without `Location`, with the destination in the script and fallback", async () => {
    const response = respostaDePonte("/app/inbox?aba=1", "Central de Teste", "Voltando para o sistema…");
    const html = await response.text();
    const script = scriptOf(html);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(script).toBe('window.location.replace("/app/inbox?aba=1");');


    expect(response.headers.get("content-security-policy")).toContain(
      createHash("sha256").update(script).digest("base64"),
    );

    expect(html).toContain('href="/app/inbox?aba=1"');
    expect(html).toContain("Voltando para o sistema…");
    expect(html).toContain("Central de Teste");
  });

  it("escapes tag, message and destination — nothing from outside gets in like HTML", async () => {
    const response = respostaDePonte(
      '/app/a"><img src=x onerror=1>',
      "Marca <b>& Cia</b>",
      "Voltando & voltando",
    );
    const html = await response.text();

    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("Marca &lt;b&gt;&amp; Cia&lt;/b&gt;");
    expect(html).toContain("Voltando &amp; voltando");
    expect(scriptOf(html)).toBe(
      'window.location.replace("/app/a\\">\\u003cimg src=x onerror=1>");',
    );
  });

  it("destination with `</script>` does not close the script: just one, and the hash remains valid", async () => {
    const sujo = "/app/</script><script>alert(1)</script>";
    const response = respostaDePonte(sujo, "Central de Teste", "Voltando para o sistema…");
    const html = await response.text();
    const script = scriptOf(html);

    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).not.toContain("</script><script>");
    expect(script).toBe(
      'window.location.replace("/app/\\u003c/script>\\u003cscript>alert(1)\\u003c/script>");',
    );
    expect(response.headers.get("content-security-policy")).toContain(
      createHash("sha256").update(script).digest("base64"),
    );
  });
});
