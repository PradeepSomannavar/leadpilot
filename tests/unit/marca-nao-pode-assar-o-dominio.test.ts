// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { baseDoStorage } from "@/lib/branding/logo";

const SOURCE = readFileSync("lib/branding/logo.ts", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");

describe("the basis of Storage comes from the runtime, never from the build", () => {
  it("there is no STATIC access to process.env.NEXT_PUBLIC_*", () => {

    const estaticos = [...SOURCE.matchAll(/process\.env\.NEXT_PUBLIC_[A-Z_]+/g)].map((m) => m[0]);
    expect(estaticos, "o Next vai assar isto com o valor do build").toEqual([]);
  });

  it("on the server, returns the value that process.env has NOW", () => {
    const before = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://o-supabase-do-cliente.supabase.co";
    try {
      expect(baseDoStorage()).toBe("https://o-supabase-do-cliente.supabase.co");
    } finally {
      if (before === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = before;
    }
  });

  it("the browser continues reading the env injected per request", () => {


    expect(SOURCE).toMatch(/window\.__PUBLIC_ENV__/);
  });

  it("the public URL is assembled from the received base, not from a constant", () => {


    expect(SOURCE, "domínio literal no código").not.toMatch(/https:\/\/[a-z0-9-]+\.supabase\.co/);
  });
});
