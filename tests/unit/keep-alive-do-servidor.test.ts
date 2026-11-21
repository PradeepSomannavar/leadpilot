import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const raiz = path.resolve(__dirname, "../..");
const ler = (arquivo: string) => fs.readFileSync(path.join(raiz, arquivo), "utf8");

describe("keep-alive do servidor", () => {
  const naImagem = Number(/KEEP_ALIVE_TIMEOUT=(\d+)/.exec(ler("Dockerfile"))?.[1]);
  const noE2e = Number(/--keepAliveTimeout (\d+)/.exec(ler("playwright.config.ts"))?.[1]);

  it("o e2e sobe o servidor com o mesmo prazo da imagem", () => {
    expect(naImagem).toBeGreaterThan(0);
    expect(noE2e).toBe(naImagem);
  });

  it("o prazo passa do reaproveitamento do proxy (Caddy: 2 min; Traefik: 90 s)", () => {
    // Quem fecha primeiro tem de ser o proxy; senão ele manda a requisição num
    // socket morto e o usuário vê 502.
    expect(naImagem).toBeGreaterThan(120_000);
  });
});
