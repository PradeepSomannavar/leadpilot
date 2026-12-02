import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listConversationsQuerySchema } from "@/lib/schemas";

const ROOT = join(__dirname, "..", "..");
const ROUTE = "app/api/v1/conversations/route.ts";


function sourceOfRoute(): string {
  return readFileSync(join(ROOT, ROUTE), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}


function keysSchema(): string[] {
  return Object.keys(listConversationsQuerySchema.shape).sort();
}

describe("the route reads every filter that the schema accepts", () => {
  it("the schema has keys — if this list is empty, the test below passes everything", () => {


    const keys = keysSchema();
    expect(keys.length).toBeGreaterThanOrEqual(6);
    expect(keys).toContain("status");
    expect(keys).toContain("comando");
  });

  it.each(keysSchema())("route reads `%s` from searchParams", (key) => {
    const src = sourceOfRoute();
    expect(
      new RegExp(
        `${key}:\\s*url\\.searchParams\\.get(All)?\\(\\s*["']${key}["']`,
      ).test(src) ||
        new RegExp(`${key}:\\s*url\\.searchParams\\.get\\(["']${key}["']\\)\\s*===`).test(src),
      `${ROUTE} não lê "${key}" da URL — o schema aceita, o browser manda, e a rota descarta em silêncio`,
    ).toBe(true);
  });

  it("control: the fence fails when a key disappears from the route", () => {


    const sabotado = sourceOfRoute().replace(
      /comando:\s*url\.searchParams\.get\(\s*["']comando["']\s*\)\s*\?\?\s*undefined,/,
      "",
    );
    expect(
      new RegExp(`comando:\\s*url\\.searchParams\\.get(All)?\\(\\s*["']comando["']`).test(sabotado),
      "a sabotagem não removeu a linha — o regex do teste não casa com o código real",
    ).toBe(false);
  });

  it("tag filter is read with `getAll` — `get` would miss the second tag", () => {
    const src = sourceOfRoute();
    expect(
      new RegExp(`tag:\\s*url\\.searchParams\\.getAll\\(\\s*["']tag["']`).test(src),
      `${ROUTE} lê "tag" com get — com ?tag=vip&tag=orçamento a segunda etiqueta é descartada em silêncio`,
    ).toBe(true);
  });
});
