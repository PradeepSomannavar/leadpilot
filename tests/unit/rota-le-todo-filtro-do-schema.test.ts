import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listConversationsQuerySchema } from "@/lib/schemas";

const RAIZ = join(__dirname, "..", "..");
const ROTA = "app/api/v1/conversations/route.ts";

/** O texto da rota SEM comentários — eles citam nomes de filtro e falseariam a busca. */
function fonteDaRota(): string {
  return readFileSync(join(RAIZ, ROTA), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

/** As chaves que o schema aceita, tiradas dele mesmo. */
function chavesDoSchema(): string[] {
  return Object.keys(listConversationsQuerySchema.shape).sort();
}

describe("a rota lê todo filtro que o schema aceita", () => {
  it("o schema tem chaves — se esta lista vier vazia, o teste abaixo aprova tudo", () => {
    // Controle: `.shape` mudou de forma entre versões do Zod, e um `{}` aqui
    // deixaria o caso principal verde por não ter o que cobrar.
    const chaves = chavesDoSchema();
    expect(chaves.length).toBeGreaterThanOrEqual(6);
    expect(chaves).toContain("status");
    expect(chaves).toContain("comando");
  });

  it.each(chavesDoSchema())("a rota lê `%s` de searchParams", (chave) => {
    const src = fonteDaRota();
    expect(
      new RegExp(
        `${chave}:\\s*url\\.searchParams\\.get(All)?\\(\\s*["']${chave}["']`,
      ).test(src) ||
        new RegExp(`${chave}:\\s*url\\.searchParams\\.get\\(["']${chave}["']\\)\\s*===`).test(src),
      `${ROTA} não lê "${chave}" da URL — o schema aceita, o browser manda, e a rota descarta em silêncio`,
    ).toBe(true);
  });

  it("o controle: a cerca reprova quando uma chave some da rota", () => {
    // Uma varredura que nasce verde pode estar certa ou cega. Aqui a sabotagem é
    // simulada no texto, sem tocar no arquivo.
    const sabotado = fonteDaRota().replace(
      /comando:\s*url\.searchParams\.get\(\s*["']comando["']\s*\)\s*\?\?\s*undefined,/,
      "",
    );
    expect(
      new RegExp(`comando:\\s*url\\.searchParams\\.get(All)?\\(\\s*["']comando["']`).test(sabotado),
      "a sabotagem não removeu a linha — o regex do teste não casa com o código real",
    ).toBe(false);
  });

  it("o filtro de etiqueta é lido com `getAll` — `get` perderia a segunda etiqueta", () => {
    const src = fonteDaRota();
    expect(
      new RegExp(`tag:\\s*url\\.searchParams\\.getAll\\(\\s*["']tag["']`).test(src),
      `${ROTA} lê "tag" com get — com ?tag=vip&tag=orçamento a segunda etiqueta é descartada em silêncio`,
    ).toBe(true);
  });
});
